/**
 * **网站故障源统计**（`#193`）—— 给用户「清理无效源」用的清单。
 *
 * 用法：
 *   node scripts/faulty-sources.mjs                      读最新基线（data/baseline/*.json 按修改时间）
 *   node scripts/faulty-sources.mjs --file <基线.json>     指定基线
 *   node scripts/faulty-sources.mjs --only-net            只列「网络/站点失效」类（排除规则解析类）
 *   node scripts/faulty-sources.mjs --format md            输出 Markdown（默认同时写 csv + md）
 *
 * 输出（写到 `tmp/`）：
 *   tmp/faulty-sources.csv  —— 源名称, sourceUrl, 故障类别, 故障摘要, 失败段
 *   tmp/faulty-sources.md   —— 按类别分组的 Markdown 表（便于贴到群里/看）
 *
 * ## 口径（重要）
 * ① **只看最早失败的那一段**：后续段（`detail`/`toc`/`content`）在搜索失败时是 `null`，
 *    直接按「任意段失败」统计会把一次 DNS 失败记成 4 段失败（虚高）。
 * ② **分类按错误原文**，不猜：`ENOTFOUND/EAI_AGAIN` = DNS，`ECONNREFUSED/RESET` = 连接，
 *    `CERT_*` = 证书，`TIMEOUT` = 超时，`HTTP 4xx/5xx` = 站点响应，`RULE_PARSE` = 规则/引擎，
 *    没有错误原文但结果为 0 = **站点失效或源过期**（拿到页面却取不到内容）。
 * ③ **只列「真故障」**：搜索 0 条也可能是「关键词确实没有这本书」——基线已优先用源自带的
 *    `checkKeyWord`，所以这里按基线判定为准（与护栏同一口径，避免两套标准）。
 */

import { readFileSync, readdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const arg = (k) => {
  const i = args.indexOf(k);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
};
const has = (k) => args.includes(k);
/** ★ 支持**多个 `--file`**（分段基线：`#150` 按 150 源分段跑，结果分散在多个 JSON 里 ⇒ 合并统计） */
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

/** 合并多段：同一源 id 只保留**第一条**（分段不重叠；重复时以先出现者为准并提示） */
const merged = new Map();
let metaDate = '';
let metaTotal = 0;
for (const f of fileList) {
  const d = JSON.parse(readFileSync(f, 'utf8'));
  metaDate = metaDate || String(d.date ?? '');
  metaTotal += Number(d.total ?? 0);
  for (const s of d.sources ?? []) {
    if (!merged.has(s.id)) merged.set(s.id, s);
  }
}
const sources = [...merged.values()];
const d = { date: metaDate, total: metaTotal };

/** 源目录 → id 就是文件名（去 .json），从中读 bookSourceUrl */
const SRC_DIR = 'data/sources/book-482';
const urlCache = new Map();
function sourceUrlOf(id) {
  if (urlCache.has(id)) return urlCache.get(id);
  let u = '';
  try {
    const p = join(SRC_DIR, `${id}.json`);
    if (existsSync(p)) {
      const raw = JSON.parse(readFileSync(p, 'utf8'));
      u = String(raw.bookSourceUrl ?? '').trim();
    }
  } catch {
    u = '';
  }
  urlCache.set(id, u);
  return u;
}

/** 故障分类：返回 { cat, detail } */
function classify(errRaw) {
  const e = String(errRaw ?? '').trim();
  if (!e) return { cat: '站点失效/源过期', detail: '拿到响应但取不到内容（0 结果）' };
  const s = e.toUpperCase();
  if (/ENOTFOUND|EAI_AGAIN|GETADDRINFO|DNS/.test(s)) return { cat: 'DNS 失效', detail: e };
  if (/CERT_|UNABLE_TO_VERIFY|SELF_SIGNED|SSL|TLS/.test(s)) return { cat: '证书/TLS 失败', detail: e };
  if (/ECONNREFUSED/.test(s)) return { cat: '连接被拒（站点已关）', detail: e };
  if (/ECONNRESET/.test(s)) return { cat: '连接被重置', detail: e };
  if (/ETIMEDOUT|TIMEOUT|SOCKET HANG|UND_ERR_CONNECT_TIMEOUT/.test(s)) return { cat: '超时', detail: e };
  if (/RULE_PARSE|NULL_DEREF|SYNTAX|UNEXPECTED TOKEN|IS NOT A FUNCTION|IS NOT DEFINED/.test(s))
    return { cat: '规则/引擎（可修）', detail: e };
  const http = e.match(/\b([45]\d\d)\b/);
  if (http) return { cat: `站点响应 HTTP ${http[1]}`, detail: e };
  if (/FETCH FAILED|NETWORK/.test(s)) return { cat: '网络失败（未细分）', detail: e };
  return { cat: '其它', detail: e };
}

const NET_CATS = new Set([
  'DNS 失效', '连接被拒（站点已关）', '连接被重置', '证书/TLS 失败', '超时',
  '站点响应 HTTP 404', '站点响应 HTTP 403', '站点响应 HTTP 500', '站点响应 HTTP 502',
  '站点响应 HTTP 503', '网络失败（未细分）',
]);

const rows = [];
for (const s of sources) {
  const segs = ['search', 'detail', 'toc', 'content'];
  // ① 找最早失败的那一段
  let hit = null;
  for (const seg of segs) {
    const r = s[seg];
    if (!r) continue; // 前段失败 ⇒ 后面是 null，跳过
    if (r.ok) continue;
    hit = { seg, r };
    break;
  }
  if (!hit) continue;
  const { cat, detail } = classify(hit.r.err);
  if (onlyNet && !NET_CATS.has(cat) && !/^站点响应 HTTP/.test(cat)) continue;
  rows.push({
    name: String(s.name ?? s.id ?? '').trim(),
    url: sourceUrlOf(s.id),
    cat,
    detail: detail.replace(/\s+/g, ' ').slice(0, 120),
    seg: hit.seg,
  });
}

const csv = ['源名称,sourceUrl,故障类别,故障摘要,失败段']
  .concat(rows.map((r) => [r.name, r.url, r.cat, r.detail, r.seg].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')))
  .join('\n');
writeFileSync('tmp/faulty-sources.csv', csv, 'utf8');

const byCat = new Map();
for (const r of rows) {
  if (!byCat.has(r.cat)) byCat.set(r.cat, []);
  byCat.get(r.cat).push(r);
}
const total = d.total ?? sources.length;
let md = `# 网站故障源统计（${d.date ?? ''}）\n\n`;
md += `- 基线文件：${fileList.join(' 、 ')}\n- 参与源：${total} · **故障源：${rows.length}**\n\n`;
md += `| 故障类别 | 数量 |\n|---|---|\n`;
for (const [cat, list] of [...byCat.entries()].sort((a, b) => b[1].length - a[1].length)) {
  md += `| ${cat} | ${list.length} |\n`;
}
for (const [cat, list] of [...byCat.entries()].sort((a, b) => b[1].length - a[1].length)) {
  md += `\n## ${cat}（${list.length}）\n\n| 源名称 | sourceUrl | 故障摘要 |\n|---|---|---|\n`;
  for (const r of list) {
    md += `| ${r.name} | ${r.url || '—'} | ${r.detail} |\n`;
  }
}
writeFileSync('tmp/faulty-sources.md', md, 'utf8');

console.log(`基线：${fileList.join(' 、 ')}`);
console.log(`参与源 ${total} · 故障源 ${rows.length}`);
for (const [cat, list] of [...byCat.entries()].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`  ${cat}: ${list.length}`);
}
console.log('→ tmp/faulty-sources.csv · tmp/faulty-sources.md');
