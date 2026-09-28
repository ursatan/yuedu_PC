/**
 * 类BS 量级扫描器 —— URL 形状的规则里含 `@get:{…}` / `{{…}}` 但**没有 `##`**。
 *
 * 这类被 `engine-legado/src/engine.ts:2748` 的 `tocUrlIsRuleText` 守卫误判为「纯 URL」
 * ⇒ 原样下发、不求值（而 `fetchRuleUrl` 的插值只认 `{{}}`、不认 `@get:`）。上游 `BookInfo.kt:157`
 * 是无条件 `analyzeRule.getString(tocUrl, isUrl = true)`。
 *
 * ## 为什么它受 git 跟踪（而不是留在 tmp/）
 * 因为它编码了一条**非显然的口径纪律**：**必须先把范围收窄到「守卫真正作用的那一处」再数**。
 * 实测教训 —— 不做收窄时把影响面算成 **684 处 / 426 源**（高估 35 倍），
 * 因为同形状的 `searchUrl = https://…?q={{key}}`（**399 源**）走的是**另一条路径**、本来就会求值；
 * 收窄到 `ruleBookInfo.tocUrl`（全仓唯一使用该守卫的字段）后才是 **35 源，其中含 `@get:` 的 2 源**。
 *
 * 用法：node scripts/scan-bs-url-placeholder.mjs [源目录]  （环境变量 SCOPE 可换目标字段路径）
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const DIR = process.argv[2] ?? 'data/sources/book-482';
const GUARD = /^(https?:\/\/|\/|\{\{)/;          // engine.ts:2748 的同一个正则
const HAS_PLACEHOLDER = /@get:\{|@put:\{|@js:|<js>|\{\{/;

function walk(v, path, out) {
  if (typeof v === 'string') out.push([path, v]);
  else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`, out));
  else if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], path ? `${path}.${k}` : k, out);
  return out;
}

const byField = {};
const hits = [];
let files = 0;

for (const f of readdirSync(DIR)) {
  if (!f.endsWith('.json')) continue;
  files++;
  let src;
  try { src = JSON.parse(readFileSync(join(DIR, f), 'utf8')); } catch { continue; }
  for (const [path, val] of walk(src, '', [])) {
    const v = val.trim();
    if (!GUARD.test(v)) continue;            // 不以 http/https///{{ 开头 ⇒ 本来就会走规则链
    if (v.includes('##')) continue;          // 含 ## ⇒ 已被判定为规则文本，会求值
    if (!HAS_PLACEHOLDER.test(v)) continue;  // 没有占位符 ⇒ 纯 URL，跳过本来就对
    const field = path.split('.').slice(-1)[0];
    (byField[field] ??= new Set()).add(f.replace('.json', ''));
    hits.push({ f: f.replace('.json', ''), path, v });
  }
}

console.log(`语料：${DIR}  文件 ${files}\n`);
// ⚠️ 口径：engine.ts:2748 的守卫**只作用于 `ruleBookInfo.tocUrl` 一处**（已 grep 全仓确认）。
//    所以其它字段（尤其 `searchUrl` 的 `?q={{key}}`）虽然形状相同，但**走的是另一条路径、本来就会求值**，
//    计入会严重高估（实测 426 源 vs 真实 30 源级）。
const SCOPED = process.env.SCOPE ?? 'ruleBookInfo.tocUrl';
const scoped = hits.filter((h) => h.path === SCOPED);
console.log(`【收窄到 ${SCOPED}】${scoped.length} 处 / ${new Set(scoped.map((h) => h.f)).size} 源`);
const others = hits.filter((h) => h.path !== SCOPED);
console.log(`（同形状但不受该守卫影响、不计入：${others.length} 处，涉及字段 ${[...new Set(others.map((h) => h.path))].slice(0, 8).join(' / ')} …）\n`);
console.log('--- 明细 ---');
const seen = new Set();
for (const h of scoped) {
  const key = `${h.path}|${h.v}`;
  if (seen.has(key)) continue;
  seen.add(key);
  const kind = /@get:\{/.test(h.v) ? '@get' : /@js:|<js>/.test(h.v) ? 'js' : '{{}}';
  console.log(`[${kind}] ${h.f}\n        ${h.v.slice(0, 190)}`);
}
