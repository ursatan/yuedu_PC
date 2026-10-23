/**
 * **全量基线汇总 → 基线文档**（2026-10-24 新增，配合 `scripts/baseline-segmented.sh`）。
 *
 * 为什么单独一个脚本：分段跑完是 8 份 JSON，人工 `node -e` 拼一次就丢一次；
 * 而「这一轮基线到底什么水平、引擎侧欠了什么债」是要**长期查阅**的（下轮跑完要能 diff）。
 * ⇒ 固定产出：`docs/live/baseline-<日期>.md`（**受 `check:docs` 7500 字护栏约束**）
 *            + `tmp/faulty-sources-<tag>.{md,csv}`（明细，tmp 不入库）。
 *
 * 用法：
 *   node scripts/baseline-report.mjs                        # 读 data/baseline/bn*.json
 *   node scripts/baseline-report.mjs --tag fb               # 换前缀
 *   node scripts/baseline-report.mjs --out docs/live/xx.md  # 指定输出
 *
 * ## 归类口径（改之前先读）
 * ① **只看最早失败段**：前段挂了后面是 `null`，按「任意段失败」会把一次 DNS 失败记成 4 段 ⇒ 虚高。
 * ② **按「引擎侧 / 站点侧 / 非故障」三分**，这是「要不要修、谁来修」的分水岭：
 *    - **引擎侧**（可修，进 backlog）：`RULE_PARSE:*` · `SELECTOR_MISS` · `UNSUPPORTED_ACTION`
 *      · `PROBE_THROW` · 超时阈值类（引擎写死的 12s）。
 *    - **站点侧**（源自己死/慢，用户决策删不删）：`NETWORK@request`（DNS/TLS/连接重置/超时）· HTTP 4xx/5xx · `ANTI_BOT`。
 *    - **非故障**（别删、别修）：`SOURCE_DISABLED`（用户自己关的）· 无错误原文的 0 条/空正文
 *      （**「0 条」≠ 站点失效**，可能只是该站没这本书）· 无入口的源。
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const flag = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d;
};
/** 显式文件列表优先（多个 `--file`），否则按 `--tag` 前缀扫 */
const explicit = [];
for (let i = 0; i < args.length; i += 1) if (args[i] === '--file' && args[i + 1]) explicit.push(args[i + 1]);
const TAG = flag('tag', 'bn');
const DIR = 'data/baseline';
const files = explicit.length
  ? explicit
  : readdirSync(DIR)
      .filter((f) => new RegExp(`^${TAG}\\d+\\.json$`).test(f))
      .sort((a, b) => Number(a.match(/\d+/)?.[0] ?? 0) - Number(b.match(/\d+/)?.[0] ?? 0))
      .map((f) => join(DIR, f));
if (!files.length) throw new Error(`没找到 ${DIR}/${TAG}*.json`);

/* ── 合并（同 id 只留第一条；分段不重叠，去重只为防续跑重段） ───────────────── */
const merged = new Map();
let elapsed = 0;
let date = '';
for (const f of files) {
  const d = JSON.parse(readFileSync(f, 'utf8'));
  date ||= String(d.date ?? '');
  elapsed += Number(d.elapsedMs ?? 0);
  for (const s of d.sources ?? []) if (!merged.has(s.id)) merged.set(s.id, s);
}
const srcs = [...merged.values()];
/** ⚠️ 用**本机日期**不是 UTC：段标签是 `bn1` 之类，`toISOString()` 在东八区会退回到前一天 */
const localDate = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : localDate();

/* ── 归类 ─────────────────────────────────────────────────────────── */
const SIDE = {
  ENGINE: '引擎侧（可修）',
  SITE: '站点侧（源自身）',
  NOISE: '非故障（别删）',
};
function bucket(errRaw) {
  const s = String(errRaw ?? '');
  if (/UNSUPPORTED_ACTION/.test(s)) return { cat: 'UNSUPPORTED_ACTION（引擎能力边界）', side: SIDE.ENGINE };
  if (/PROBE_THROW/.test(s)) return { cat: 'PROBE_THROW（基线脚本异常）', side: SIDE.ENGINE };
  if (/RULE_PARSE:NULL_DEREF/.test(s)) return { cat: 'RULE_PARSE:NULL_DEREF（规则空引用）', side: SIDE.ENGINE };
  if (/RULE_PARSE/.test(s)) return { cat: 'RULE_PARSE（其它规则/求值错误）', side: SIDE.ENGINE };
  if (/SELECTOR_MISS/.test(s)) return { cat: 'SELECTOR_MISS（列表/字段规则解析为 0 条）', side: SIDE.ENGINE };
  if (/data URL/.test(s)) return { cat: 'data: URL 取不到（引擎/规则）', side: SIDE.ENGINE };
  if (/TIMEOUT|超时|aborted due to timeout/.test(s)) return { cat: '超时（站点慢 / 阈值偏紧）', side: SIDE.SITE };
  if (/NETWORK@request/.test(s)) return { cat: 'NETWORK（DNS/TLS/连接被重置等）', side: SIDE.SITE };
  // 中文原文的裸错误（没有 NETWORK@request 前缀）：连接被重置 / 连接超时 / DNS 等，同样是站点侧
  if (/连接被重置|连接超时|DNS|TLS|证书|CERT|ECONN|ETIMEDOUT|ENOTFOUND/.test(s))
    return { cat: 'NETWORK（DNS/TLS/连接被重置等）', side: SIDE.SITE };
  if (/ANTI_BOT|CHALLENGE/.test(s)) return { cat: '反爬拦截', side: SIDE.SITE };
  if (/HTTP [45]\d\d|站点响应/.test(s)) return { cat: '站点响应 HTTP 4xx/5xx', side: SIDE.SITE };
  if (/SOURCE_DISABLED/.test(s)) return { cat: 'SOURCE_DISABLED（用户自己关的）', side: SIDE.NOISE };
  if (/SOURCE_INVALID/.test(s)) return { cat: 'SOURCE_INVALID（源配置无效）', side: SIDE.NOISE };
  if (!s) return { cat: '无错误原文（0 条 / 空正文，需人工确认）', side: SIDE.NOISE };
  return { cat: `其它：${s.slice(0, 40)}`, side: SIDE.NOISE };
}

/** 取每个源**最早失败的那一段**（链 + 段名 + 记录） */
function firstFailure(s) {
  for (const k of ['search', 'detail', 'toc', 'content']) {
    const r = s[k];
    if (!r) continue;
    if (!r.ok) return { chain: '搜索链', seg: k, r };
  }
  if (s.explore) {
    for (const k of ['home', 'detail', 'toc', 'content']) {
      const r = s.explore[k];
      if (!r) continue;
      if (!r.ok) return { chain: '发现链', seg: k, r };
    }
  }
  return null;
}

const S_KEYS = ['search', 'detail', 'toc', 'content'];
const E_KEYS = ['home', 'detail', 'toc', 'content'];
const ranS = srcs.filter((s) => s.content);
const ranE = srcs.filter((s) => s.explore?.content);
const fullS = srcs.filter((s) => s.content && S_KEYS.every((k) => s[k]?.ok));
const fullE = srcs.filter((s) => s.explore?.content && E_KEYS.every((k) => s.explore[k]?.ok));
const okAny = srcs.filter(
  (s) => (s.content && S_KEYS.every((k) => s[k]?.ok)) || (s.explore?.content && E_KEYS.every((k) => s.explore[k]?.ok)),
);
const covS = srcs.filter((s) => (s.chain ?? '').includes('S')).length;
const covE = srcs.filter((s) => (s.chain ?? '').includes('E')).length;
const covSE = srcs.filter((s) => s.chain === 'SE').length;
const covNone = srcs.filter((s) => s.chain === '-').length;

const failRows = [];
for (const s of srcs) {
  const hit = firstFailure(s);
  if (!hit) continue;
  const { cat, side } = bucket(hit.r.err);
  failRows.push({ id: s.id, name: String(s.name ?? s.id).replace(/\s+/g, ' ').trim(), cat, side, chain: hit.chain, seg: hit.seg, err: String(hit.r.err ?? '').slice(0, 160) });
}
const byCat = new Map();
for (const r of failRows) {
  if (!byCat.has(r.cat)) byCat.set(r.cat, { n: 0, side: r.side, samples: [] });
  const b = byCat.get(r.cat);
  b.n += 1;
  if (b.samples.length < 3) b.samples.push(r);
}
const cats = [...byCat.entries()].sort((a, b) => b[1].n - a[1].n);
const sideCount = { [SIDE.ENGINE]: 0, [SIDE.SITE]: 0, [SIDE.NOISE]: 0 };
for (const [, b] of cats) sideCount[b.side] += b.n;

/** 分段通过率（跑过该段的源为分母） */
const rate = (pool, get) => {
  if (!pool.length) return '—';
  const ok = pool.filter(get).length;
  return `${ok}/${pool.length}（${Math.round((ok / pool.length) * 100)}%）`;
};

/* ── 出文档 ───────────────────────────────────────────────────────── */
const pct = (n) => `${Math.round((n / srcs.length) * 100)}%`;
let md = `# 全量基线 ${dateStr}\n\n`;
md += `> 源 = 内置语料 + 用户导入，**共 ${srcs.length} 个**。跑法与纪律见 ` +
  `[\`skills/yuedu-batch-baseline/SKILL.md\`](../skills/yuedu-batch-baseline/SKILL.md)。\n\n`;
md += `## 1. 这一轮怎么跑的\n\n`;
md += `| 项 | 值 |\n|---|---|\n`;
md += `| 命令 | \`PROFILE=night TAGPREFIX=${TAG} SEG_START=n MAX_SEG=1 bash scripts/baseline-segmented.sh\` |\n`;
md += `| 分档 | **闲时档**（带宽 60% = 7.5MB/s · 服务端并发 16 · 单主机 3 · 客户端并发 12） |\n`;
md += `| 分批 | 每批 100 源，**每段全新实例**（躲 #194 事件循环同步阻塞累积） |\n`;
md += `| 链 | **auto**：无 searchUrl 只跑发现链、无 exploreUrl 只跑搜索链、都有则双链 |\n`;
md += `| 发现链 | 首分类无卡片 ⇒ **依次再试**最多 6 个分类，取到带 payload 的卡片才下探 |\n`;
md += `| 关键词 | 源自带 \`checkKeyWord\`（按上游语义过滤）→ 回退 \`我的\`，**不用其它词** |\n`;
md += `| 段文件 | ${files.map((f) => `\`${f}\``).join(' · ')} |\n`;
md += `| 净耗时 | ${Math.round(elapsed / 60000)} 分钟（8 段合计；不含段间人工间隔） |\n\n`;

md += `## 2. 总览\n\n`;
md += `| 指标 | 值 |\n|---|---|\n`;
md += `| 参与源 | ${srcs.length} |\n`;
md += `| 跑搜索链 / 跑发现链 / 双链 / 无入口 | ${covS} / ${covE} / ${covSE} / ${covNone}（无入口⛔非故障） |\n`;
md += `| **至少一条链通到正文** | **${okAny.length}（${pct(okAny.length)}）** |\n`;
md += `| 搜索链四段全通 | ${fullS.length}/${ranS.length}（${ranS.length ? Math.round((fullS.length / ranS.length) * 100) : 0}%） |\n`;
md += `| 发现链四段全通 | ${fullE.length}/${ranE.length}（${ranE.length ? Math.round((fullE.length / ranE.length) * 100) : 0}%） |\n\n`;

md += `## 3. 分段通过率\n\n`;
md += `| 段 | 搜索链 | 发现链 |\n|---|---|---|\n`;
for (let i = 0; i < 4; i += 1) {
  const sk = S_KEYS[i];
  const ek = E_KEYS[i];
  const sp = srcs.filter((s) => s[sk]);
  const ep = srcs.filter((s) => s.explore?.[ek]);
  md += `| ${sk === 'search' ? 'search/home' : sk} | ${rate(sp, (s) => s[sk]?.ok)} | ${rate(ep, (s) => s.explore[ek]?.ok)} |\n`;
}
md += `\n> 分母是**跑过该段的源**（前段失败 ⇒ 后面不跑），所以越往后分母越小。\n\n`;

md += `## 4. 失败归类（只看最早失败段）\n\n`;
md += `有失败段的源 **${failRows.length}/${srcs.length}**：**引擎侧 ${sideCount[SIDE.ENGINE]}** · ` +
  `站点侧 ${sideCount[SIDE.SITE]} · 非故障 ${sideCount[SIDE.NOISE]}。\n\n`;
md += `| 类别 | 数量 | 归属 | 样例 |\n|---|---|---|---|\n`;
for (const [cat, b] of cats) {
  md += `| ${cat} | ${b.n} | ${b.side} | ${b.samples.map((x) => x.name.slice(0, 12)).join('、')} |\n`;
}
md += `\n> 「无错误原文」= 链路走通但列表 0 条 / 正文为空：**不等于站点失效**，删源前必须人工复核。\n\n`;

md += `## 5. 引擎侧欠账（下轮要 diff 的就是这张表）\n\n`;
const engineCats = cats.filter(([, b]) => b.side === SIDE.ENGINE);
if (!engineCats.length) md += `（本轮无引擎侧失败）\n`;
else {
  md += `| # | 问题 | 数量 | 典型报错 |\n|---|---|---|---|\n`;
  engineCats.forEach(([cat, b], i) => {
    md += `| ${i + 1} | ${cat} | ${b.n} | \`${(b.samples[0]?.err ?? '').slice(0, 60)}\` |\n`;
  });
}
md += `\n## 6. 复现与复核\n\n`;
md += `\`\`\`bash\n`;
md += `# 重跑（同一档位）\nPROFILE=night TAGPREFIX=${TAG} SEG_START=1 MAX_SEG=1 bash scripts/baseline-segmented.sh\n`;
md += `# 汇总（生成本文档）\nnode scripts/baseline-report.mjs --tag ${TAG}\n`;
md += `# 故障清单（明细，tmp 不入库）\nFB=$(for f in ${DIR}/${TAG}*.json; do echo -n " --file $f"; done)\n`;
md += `node scripts/faulty-sources.mjs $FB --out tmp/faulty-sources-${TAG}\n`;
md += `\`\`\`\n`;

const out = flag('out', `docs/live/baseline-${dateStr}.md`);
mkdirSync('docs/live', { recursive: true });
writeFileSync(out, md, 'utf8');

/* ── 明细（tmp，不入库） ─────────────────────────────────────────── */
const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
writeFileSync(
  `tmp/faulty-sources-${TAG}.csv`,
  ['源名称,归属,类别,链路,失败段,错误摘要'].concat(failRows.map((r) => [r.name, r.side, r.cat, r.chain, r.seg, r.err].map(q).join(','))).join('\n'),
  'utf8',
);
const ids = [...new Set(failRows.filter((r) => r.side === SIDE.ENGINE).map((r) => r.id))];
writeFileSync(`tmp/engine-fail-ids-${TAG}.txt`, ids.join('\n'), 'utf8');

/* ── 控制台摘要 ──────────────────────────────────────────────────── */
console.log(`基线文档 → ${out}`);
console.log(`参与 ${srcs.length} · 搜索链 ${covS} · 发现链 ${covE}（双链 ${covSE}）· 无入口 ${covNone}`);
console.log(`至少一条链通到正文：${okAny.length}/${srcs.length}（${pct(okAny.length)}）`);
console.log(`搜索链全通 ${fullS.length}/${ranS.length} · 发现链全通 ${fullE.length}/${ranE.length}`);
console.log(`失败 ${failRows.length}：引擎侧 ${sideCount[SIDE.ENGINE]} · 站点侧 ${sideCount[SIDE.SITE]} · 非故障 ${sideCount[SIDE.NOISE]}`);
for (const [cat, b] of cats) console.log(`  ${String(b.n).padStart(3)}  [${b.side}] ${cat}`);
console.log(`明细 → tmp/faulty-sources-${TAG}.csv · 引擎侧源 id → tmp/engine-fail-ids-${TAG}.txt（${ids.length} 个）`);
