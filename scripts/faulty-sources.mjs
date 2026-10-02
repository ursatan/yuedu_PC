/**
 * **网站故障源统计**（`#193` / `#193-2`）—— 给用户「清理无效源」用的清单。
 *
 * 用法：
 *   node scripts/faulty-sources.mjs                              读最新基线（data/baseline/*.json 按修改时间）
 *   node scripts/faulty-sources.mjs --file <a.json> --file <b.json>  合并多份基线（分段跑的结果）
 *   node scripts/faulty-sources.mjs --out tmp/faulty-sources-2   指定输出前缀（默认 tmp/faulty-sources）
 *   node scripts/faulty-sources.mjs --only-net                   只列「网络/站点失效」类（可安全清理的）
 *
 * 输出：`<out>.csv`（源名称, sourceUrl, 故障类别, 故障摘要, 失败段, 建议）
 *      `<out>.md` （按类别分组的 Markdown 表 + 分类统计）
 *
 * ## 口径（重要，2026-10-02 修正）
 *
 * ① **只看最早失败的那一段**：搜索挂了之后 detail/toc/content 都是 `null`，
 *    按「任意段失败」统计会把一次 DNS 失败记成 4 段失败（虚高）。
 *
 * ② ★ **「搜索 0 条」不等于「站点失效」**（旧版这里判错过，被用户当场质疑）：
 *    0 条更常见的原因是「该站确实没有这个词」或「关键词选得不好」。基线现在会**逐个回退
 *    关键词**（源自带 checkKeyWord → `我的` → `剑`，见 `scripts/baseline.mjs`），
 *    所以能落到这里的 0 条才值得看；但仍然**不自动判死**，一律标「需人工确认」。
 *
 * ③ **「不支持搜索」是源本身的形态，不是故障**：`searchUrl` 为空的源只能走发现页
 *    （Legado 的 `exploreUrl`）。旧版把这些也列进故障清单 —— 错的。
 *
 * ④ 分类**按错误原文**，不猜：`ENOTFOUND/EAI_AGAIN` = DNS 失效、`ECONNREFUSED` = 连接被拒、
 *    `CERT_*` = 证书、`ETIMEDOUT` = 超时、`HTTP 4xx/5xx` = 站点响应、`RULE_PARSE` = 规则/引擎。
 *
 * ⑤ **建议列**：`✅ 可删` = 网络层硬证据（DNS/连接/证书）· `⚠️ 先别删` = 规则可修或需确认。
 */

import { readFileSync, readdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const arg = (k) => {
  const i = args.indexOf(k);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
};
const has = (k) => args.includes(k);
/** ★ 支持**多个 `--file`**（分段基线：结果分散在多个 JSON 里 ⇒ 合并统计） */
const allFiles = () => {
  const out = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--file' && args[i + 1]) out.push(args[i + 1]);
  }
  return out;
};

/** 最新基线文件（按修改时间） */
function latestBaseline() {
  const dir = 'data/baseline';
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  return join(dir, files[0].f);
}

const files = allFiles();
const fileList = files.length ? files : [latestBaseline()];
const onlyNet = has('--only-net');
const outPrefix = arg('--out') ?? 'tmp/faulty-sources';

/** 合并多段：同一源 id 只保留**第一条**（分段不重叠） */
const merged = new Map();
let metaDate = '';
for (const f of fileList) {
  const d = JSON.parse(readFileSync(f, 'utf8'));
  metaDate = metaDate || String(d.date ?? '');
  for (const s of d.sources ?? []) {
    if (!merged.has(s.id)) merged.set(s.id, s);
  }
}
const sources = [...merged.values()];

/* ── 源元信息：sourceUrl / 是否有 searchUrl / 是否有 exploreUrl ─────────── */
const SRC_DIR = 'data/sources/book-482';
const metaCache = new Map();
function sourceMeta(id) {
  if (metaCache.has(id)) return metaCache.get(id);
  let raw = null;
  try {
    const p = join(SRC_DIR, `${id}.json`);
    if (existsSync(p)) raw = JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    raw = null;
  }
  if (!raw) {
    // 导入源（data/imported-sources.json 的 overlay）
    try {
      const ov = JSON.parse(readFileSync('data/imported-sources.json', 'utf8'));
      raw = (ov.sources ?? []).find((s) => s.id === id)?.raw ?? null;
    } catch {
      raw = null;
    }
  }
  const m = {
    url: String(raw?.bookSourceUrl ?? '').trim(),
    hasSearch: !!String(raw?.searchUrl ?? '').trim(),
    hasExplore: !!String(raw?.exploreUrl ?? '').trim(),
  };
  metaCache.set(id, m);
  return m;
}

/** 故障分类：返回 { cat, verdict } */
function classify(errRaw, meta, chain = '搜索链') {
  const e = String(errRaw ?? '').trim();
  if (!e) {
    // 无错误原文 ⇒ 链路走通但列表 0 条。**不是**「站点失效」。
    if (chain === '搜索链' && !meta.hasSearch) return { cat: '不支持搜索（无 searchUrl）', verdict: '⛔ 不是故障' };
    if (chain === '发现链' && !meta.hasExplore) return { cat: '不支持发现（无 exploreUrl）', verdict: '⛔ 不是故障' };
    return { cat: `${chain === '发现链' ? '发现' : '搜索'}无结果（需人工确认）`, verdict: '⚠️ 先别删' };
  }
  const s = e.toUpperCase();
  // ★ 这几类是**引擎能力边界 / 用户开关**，不是源坏了 —— 必须单列，否则清单被虚高
  // （2026-10-02 实测：「其它」57 条里 37 条是 `UNSUPPORTED_ACTION: content`（影视源用 play 动作）、
  //   7 条是 `SOURCE_DISABLED: enabled`（用户自己关的）——它们根本不该出现在清理清单里）
  if (/UNSUPPORTED_ACTION/.test(s)) return { cat: '不支持该动作（引擎能力边界，非故障）', verdict: '⛔ 不是故障' };
  if (/SOURCE_DISABLED/.test(s)) return { cat: '源已被禁用（用户开关，非故障）', verdict: '⛔ 不是故障' };
  if (/SOURCE_INVALID/.test(s)) return { cat: '源配置无效（需手动修）', verdict: '⚠️ 先别删' };
  if (/ANTI_BOT|CHALLENGE|GATEKEEPER/.test(s)) return { cat: '反爬拦截（需浏览器/挑战）', verdict: '⚠️ 先别删' };
  if (/ENOTFOUND|EAI_AGAIN|GETADDRINFO|DNS/.test(s)) return { cat: 'DNS 失效', verdict: '✅ 可删' };
  if (/CERT_|UNABLE_TO_VERIFY|SELF_SIGNED|SSL|TLS/.test(s)) return { cat: '证书/TLS 失败', verdict: '✅ 可删' };
  if (/ECONNREFUSED/.test(s)) return { cat: '连接被拒（站点已关）', verdict: '✅ 可删' };
  if (/ECONNRESET/.test(s)) return { cat: '连接被重置', verdict: '✅ 可删' };
  if (/ETIMEDOUT|TIMEOUT|SOCKET HANG|UND_ERR_CONNECT_TIMEOUT/.test(s)) return { cat: '超时', verdict: '⚠️ 先别删' };
  if (/RULE_PARSE|NULL_DEREF|SYNTAX|UNEXPECTED TOKEN|IS NOT A FUNCTION|IS NOT DEFINED/.test(s))
    return { cat: '规则/引擎（可修）', verdict: '⚠️ 先别删' };
  const http = e.match(/\b([45]\d\d)\b/);
  if (http) {
    const c = Number(http[1]);
    // 404/410 = 资源真没了；403/429 = 反爬，源可能还能用
    return { cat: `站点响应 HTTP ${c}`, verdict: c === 404 || c === 410 ? '✅ 可删' : '⚠️ 先别删' };
  }
  if (/FETCH FAILED|NETWORK/.test(s)) return { cat: '网络失败（未细分）', verdict: '⚠️ 先别删' };
  return { cat: '其它', verdict: '⚠️ 先别删' };
}

const DELETABLE = new Set(['DNS 失效', '证书/TLS 失败', '连接被拒（站点已关）', '连接被重置', '站点响应 HTTP 404', '站点响应 HTTP 410']);

const rows = [];
for (const s of sources) {
  const meta = sourceMeta(s.id);
  // ① 搜索链：search → detail → toc → content
  let hit = null;
  for (const seg of ['search', 'detail', 'toc', 'content']) {
    const r = s[seg];
    if (!r) continue; // 前段失败 ⇒ 后面是 null，跳过
    if (r.ok) continue;
    hit = { chain: '搜索链', seg, r };
    break;
  }
  // ② 发现链：发现 → detail → toc → content（`#193-2` 新增：双链都要看，
  //    「发现页能列书、点进去正文空」是搜索链测不到的独立失败面）
  if (!hit && s.explore) {
    for (const seg of ['home', 'detail', 'toc', 'content']) {
      const r = s.explore[seg];
      if (!r) continue;
      if (r.ok) continue;
      hit = { chain: '发现链', seg, r };
      break;
    }
  }
  if (!hit) continue;
  const { cat, verdict } = classify(hit.r.err, meta, hit.chain);
  if (onlyNet && !DELETABLE.has(cat)) continue;
  rows.push({
    id: s.id,
    name: String(s.name ?? s.id ?? '').trim(),
    url: meta.url,
    cat,
    verdict,
    detail: String(hit.r.err ?? '').replace(/\s+/g, ' ').slice(0, 160),
    chain: hit.chain,
    seg: hit.seg,
  });
}

const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
const csv = ['源名称,sourceUrl,故障类别,故障摘要,链路,失败段,建议']
  .concat(rows.map((r) => [r.name, r.url, r.cat, r.detail, r.chain, r.seg, r.verdict].map(q).join(',')))
  .join('\n');
writeFileSync(`${outPrefix}.csv`, csv, 'utf8');

const byCat = new Map();
for (const r of rows) {
  if (!byCat.has(r.cat)) byCat.set(r.cat, []);
  byCat.get(r.cat).push(r);
}
const sorted = [...byCat.entries()].sort((a, b) => b[1].length - a[1].length);
const deletableN = rows.filter((r) => r.verdict === '✅ 可删').length;

let md = `# 网站故障源统计${onlyNet ? '（仅网络/站点失效类）' : ''}\n\n`;
md += `- 基线文件：${fileList.join(' 、 ')}\n`;
md += `- 参与源：${sources.length} · **列入清单：${rows.length}**（其中 ✅ 可删 ${deletableN} · ⚠️ 先别删 ${rows.length - deletableN}）\n\n`;
md += `| 故障类别 | 数量 | 建议 |\n|---|---|---|\n`;
for (const [cat, list] of sorted) {
  md += `| ${cat} | ${list.length} | ${list[0].verdict} |\n`;
}
const byChain = new Map();
for (const r of rows) byChain.set(r.chain, (byChain.get(r.chain) ?? 0) + 1);
md += `\n> 链路分布：${[...byChain.entries()].map(([c, n]) => `${c} ${n}`).join(' · ')}\n`;
md += `> ⚠️ 「无结果」只代表**这个词在该站没搜到**，不等于站点失效 —— 删之前请在 App/浏览器里复核。\n`;
for (const [cat, list] of sorted) {
  md += `\n## ${cat}（${list.length}）\n\n| 源名称 | sourceUrl | 链路/段 | 故障摘要 |\n|---|---|---|---|\n`;
  for (const r of list) md += `| ${r.name} | ${r.url || '—'} | ${r.chain}/${r.seg} | ${r.detail || '（无错误原文）'} |\n`;
}
writeFileSync(`${outPrefix}.md`, md, 'utf8');

console.log(`基线：${fileList.join(' 、 ')}`);
console.log(`参与源 ${sources.length} · 列入清单 ${rows.length}（✅ 可删 ${deletableN}）`);
for (const [cat, list] of sorted) console.log(`  ${cat}: ${list.length}`);
console.log(`→ ${outPrefix}.csv · ${outPrefix}.md`);
