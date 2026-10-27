/**
 * 一次性调研：盘点 RSS 订阅源语料的规则形态（分类 / 正文 / 图标 / 搜索能力）。
 *
 * 语料来源：`data/imported-sources.json`（用户实际导入的源快照；`sources[].raw` 才是源本体）。
 * 用途：为「RSS 完整链路」批次提供**不猜测**的事实依据 ——
 *  · sortUrl 的形态分布（空 / 单 URL / 多分类 `名称::url` / `@js:` 动态）
 *  · ruleDescription / ruleContent / sourceIcon / searchUrl 的覆盖率
 *  · 用户实测清单里那些源的真实规则原文
 *
 * 跑法：node scripts/_probe-rss-inventory.mjs
 * 输出：$TMPDIR/rss-inventory.txt（UTF-8，用 Read 工具看，别用 shell 文本工具）
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// `#651` 语料只剩一处：`data/seed/rssSource.json`（原 `tests/fixtures/sources/rss/` 已删）
const DIR = 'F:/yuedu_PC/data/seed';
const OUT = join(tmpdir(), 'rss-inventory.txt');

const all = [];
for (const f of ['rssSource.json']) {
  let raw;
  try {
    raw = JSON.parse(readFileSync(join(DIR, f), 'utf8'));
  } catch {
    continue;
  }
  for (const o of Array.isArray(raw) ? raw : [raw]) {
    if (o && typeof o === 'object' && typeof o.sourceUrl === 'string' && o.sourceUrl) {
      all.push({ id: f, kind: 'rss', name: o.sourceName, o });
    }
  }
}
const rss = all;

const L = [];
L.push(`RSS 语料总数 = ${all.length}（目录 ${DIR}）`);

const nonEmpty = (v) => typeof v === 'string' && v.trim() !== '';
const stat = (fn) => rss.filter(({ o }) => fn(o)).length;

const sortEmpty = rss.filter(({ o }) => !nonEmpty(o.sortUrl));
const sortJs = rss.filter(({ o }) => nonEmpty(o.sortUrl) && /^\s*(@js:|<js>)/i.test(o.sortUrl));
const sortMulti = rss.filter(({ o }) => {
  const s = o.sortUrl;
  if (!nonEmpty(s) || /^\s*(@js:|<js>)/i.test(s)) return false;
  return /(?:&&|\r?\n)/.test(s) && s.includes('::');
});
const sortSingle = rss.filter(({ o }) => {
  const s = o.sortUrl;
  if (!nonEmpty(s) || /^\s*(@js:|<js>)/i.test(s)) return false;
  return !(/(?:&&|\r?\n)/.test(s) && s.includes('::'));
});

L.push('');
L.push('## sortUrl 形态');
L.push(`  空            = ${sortEmpty.length}`);
L.push(`  JS 动态       = ${sortJs.length}`);
L.push(`  多分类(:: )   = ${sortMulti.length}`);
L.push(`  单 URL / 其他 = ${sortSingle.length}`);

L.push('');
L.push('## 能力字段覆盖率');
L.push(`  searchUrl 非空    = ${stat((o) => nonEmpty(o.searchUrl))}`);
L.push(`  sourceIcon 非空   = ${stat((o) => nonEmpty(o.sourceIcon))}`);
L.push(`  ruleArticles 非空 = ${stat((o) => nonEmpty(o.ruleArticles))}`);
L.push(`  ruleDescription   = ${stat((o) => nonEmpty(o.ruleDescription))}`);
L.push(`  ruleContent       = ${stat((o) => nonEmpty(o.ruleContent))}`);
L.push(`  ruleContent @js:  = ${stat((o) => nonEmpty(o.ruleContent) && /^\s*(@js:|<js>)/i.test(o.ruleContent))}`);
L.push(`  ruleNextPage      = ${stat((o) => nonEmpty(o.ruleNextPage))}`);
L.push(`  startHtml         = ${stat((o) => nonEmpty(o.startHtml))}`);
L.push(`  shouldOverride    = ${stat((o) => nonEmpty(o.shouldOverrideUrlLoading))}`);
L.push(`  enabled===false   = ${stat((o) => o.enabled === false)}`);

L.push('');
L.push('## 多分类样例（前 15 个）');
for (const { name, o } of sortMulti.slice(0, 15)) {
  L.push(`- ${name}`);
  L.push(`    sortUrl = ${JSON.stringify(o.sortUrl)}`);
}

L.push('');
L.push('## JS 型 sortUrl 样例（前 8 个，截 300 字）');
for (const { name, o } of sortJs.slice(0, 8)) {
  L.push(`- ${name}`);
  L.push(`    sortUrl = ${JSON.stringify(String(o.sortUrl).slice(0, 300))}`);
}

const WANT = [
  '影视聚合', '24凹凸吧', '凹凸吧', '24凹凸', '24MM', '凹凸', 'AI24', '每日大赛',
  '七猫高清', 'Lofter', '影用仓库', '全版本汇总', '源仓库', 'XH发布页',
  '苹果MCS', '厂长资源', 'AGE动漫', '饭团动漫', '听友FM', '次元小镇', '摄影图库',
];
L.push('');
L.push('## 用户实测清单命中（按 name 包含匹配，全 kind）');
for (const w of WANT) {
  const hits = all.filter((e) => String(e.name ?? e.o?.sourceName ?? '').includes(w));
  if (!hits.length) {
    L.push(`- [${w}] ✗ 语料里没有名称含此串的源`);
    continue;
  }
  for (const e of hits) {
    const o = e.o ?? {};
    L.push(`- [${w}] kind=${e.kind} name=${e.name}`);
    L.push(`    sourceUrl=${o.sourceUrl ?? o.bookSourceUrl ?? o.apiUrl ?? null}`);
    L.push(`    sortUrl=${JSON.stringify(o.sortUrl ?? null)}`);
    L.push(`    ruleArticles=${JSON.stringify(o.ruleArticles ?? null)}`);
    L.push(`    ruleNextPage=${JSON.stringify(o.ruleNextPage ?? null)}`);
    L.push(`    ruleTitle=${JSON.stringify(o.ruleTitle ?? null)} ruleLink=${JSON.stringify(o.ruleLink ?? null)}`);
    L.push(`    ruleImage=${JSON.stringify(o.ruleImage ?? null)} rulePubDate=${JSON.stringify(o.rulePubDate ?? null)}`);
    L.push(`    ruleDescription=${JSON.stringify(String(o.ruleDescription ?? '').slice(0, 200))}`);
    L.push(`    ruleContent=${JSON.stringify(String(o.ruleContent ?? '').slice(0, 200))}`);
    L.push(`    searchUrl=${JSON.stringify(String(o.searchUrl ?? '').slice(0, 120))} sourceIcon=${JSON.stringify(o.sourceIcon ?? null)}`);
    L.push(`    type=${o.type ?? 0} singleUrl=${o.singleUrl ?? false} startHtml=${JSON.stringify(String(o.startHtml ?? '').slice(0, 80))} shouldOverride=${JSON.stringify(String(o.shouldOverrideUrlLoading ?? '').slice(0, 80))}`);
  }
}

writeFileSync(OUT, L.join('\n'), 'utf8');
console.log(`OK -> ${OUT}`);
