/**
 * D4 / `#149` 选源：找出「**URL 形状**的 tocUrl + `<js>`/`@js:` 片段」的源。
 *
 * `#149` 要验的形态很窄（`engine.ts` 的 `tocUrlIsRuleText` 守卫唯一能误判的那一类）：
 *   ① tocUrl **以 `http://` / `https://` / `/` 开头**（⇒ 被守卫当成「纯 URL」不跑规则链）
 *   ② 且里面含 `<js>` / `@js:`（⇒ 需要规则链才能求值）
 *   ③ 且**不含 `##`**（含 `##` 的本来就会走规则链，不受该守卫影响）
 * 另外验收还需要该源**搜索正常**（否则走不到目录阶段）。
 *
 * ⚠️ `addedAt` 是**数字时间戳**（epoch ms），不是 ISO 串 —— 别用 startsWith('2026-…') 筛。
 *
 * 用法：node scripts/scan-149-candidates.mjs
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const JS_RE = /<js>|@js:/i;
const URL_SHAPED = /^(https?:\/\/|\/)/;

/** 是否命中 `#149` 的形态 */
function is149(toc) {
  if (!toc) return false;
  if (!URL_SHAPED.test(toc)) return false; // 必须 URL 形状（守卫才会误判）
  if (toc.includes('##')) return false; // 含 ## 本来就走规则链
  return JS_RE.test(toc);
}

const overlay = JSON.parse(readFileSync('data/imported-sources.json', 'utf8'));
const all = overlay.sources ?? [];

/* ① 用户今天新导入的源（按时间戳取最新的一批） */
const sorted = all
  .map((s) => ({ s, at: Number(s.addedAt ?? 0) }))
  .filter((x) => Number.isFinite(x.at) && x.at > 0)
  .sort((a, b) => b.at - a.at);
const newest = sorted[0]?.at ?? 0;
const today = sorted.filter((x) => newest - x.at < 60 * 60 * 1000); // 同一批（1 小时内）
console.log(`覆盖层 ${all.length} 条；最近一批导入 ${today.length} 条（${new Date(newest).toISOString()}）\n`);

let hits = 0;
for (const { s } of today) {
  const r = s.raw ?? {};
  const toc = String(r.ruleBookInfo?.tocUrl ?? '');
  const ok = is149(toc);
  if (ok) hits++;
  console.log(`── ${r.bookSourceName ?? s.name}`);
  console.log(`   命中 #149 形态: ${ok ? '★ 是' : '否'}`);
  console.log(`   tocUrl = ${JSON.stringify(toc).slice(0, 170)}`);
}

/* ② 语料全量里同形态的源 */
console.log('\n=== 语料 data/sources/book-482 里命中 #149 形态的源 ===');
const dir = 'data/sources/book-482';
for (const f of readdirSync(dir)) {
  if (!f.endsWith('.json')) continue;
  let x;
  try { x = JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { continue; }
  const toc = String(x.ruleBookInfo?.tocUrl ?? '');
  if (is149(toc)) {
    hits++;
    console.log(`   ★ ${x.bookSourceName}   （${f}）`);
    console.log(`     tocUrl = ${JSON.stringify(toc).slice(0, 170)}`);
  }
}

console.log(`\n===== 命中「URL 形状 + JS」的合计 ${hits} 个 =====`);
