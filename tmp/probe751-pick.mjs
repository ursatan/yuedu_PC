/**
 * #751 抽样：从 data/yuedu.db 只读挑 ≥50 个真实 legado 源，覆盖 D2 关注的几类形态。
 *
 * 与 #748/#749 的差别：
 *  · 每个特征**独立判定**（不再用 else-if 链，避免 `java.head` 被前面的分支吃掉）；
 *  · 每条记录带 `bucket` 和 `features`，便于报告里说明「这一条为什么被选中」；
 *  · 只读：`readOnly: true`，不写库。
 *
 * 输出 tmp/d2-sample-751.json（不入库）。
 */
import { DatabaseSync } from 'node:sqlite';
import { writeFileSync } from 'node:fs';

const db = new DatabaseSync('data/yuedu.db', { readOnly: true });
const rows = db
  .prepare("select id,name,raw,enabled,explore_enabled from sources where kind='legado' and enabled=1")
  .all();

const textOf = (raw) => JSON.stringify(raw ?? {}).replace(/\\n/g, '\n');
const has = (t, re) => re.test(t);

const all = [];
const buckets = {
  /** 纯 HTTP + java.ajax + JSON.parse，且不含 document/Packages/浏览器/cookie 写/cache 写 */
  pureAjaxJson: [],
  /** 有 jsLib（非空），且不属于上一类 */
  jsLib: [],
  /** 出现 java.head（独立判定；上面两类也算，但这里只收「不在上面两类」的） */
  javaHead: [],
  /** DOM 反例：出现 document. */
  dom: [],
  /** Java 类桥反例：出现 Packages. */
  packages: [],
  /** cookie 写反例 */
  cookieWrite: [],
  /** 浏览器反例：startBrowser / webView */
  browser: [],
  /** cache/source 写反例 */
  cacheWrite: [],
  /** 其余（纯字符串/正则、无 JS 的源） */
  other: [],
};

for (const r of rows) {
  let raw = {};
  try {
    raw = JSON.parse(String(r.raw ?? '{}'));
  } catch {
    continue;
  }
  if (Number(raw.bookSourceType ?? 0) !== 0) continue; // 只取小说源
  const t = textOf(raw);
  const jsLib = String(raw.jsLib ?? '').trim();
  const exploreUrl = String(raw.exploreUrl ?? '');
  const ruleExplore = raw.ruleExplore == null ? '' : JSON.stringify(raw.ruleExplore);
  const f = {
    ajax: has(t, /java\.ajax\s*\(/),
    head: has(t, /java\.head\s*\(/),
    jsonParse: has(t, /JSON\.parse\s*\(/),
    jsLib: jsLib.length,
    document: has(t, /document\./),
    packages: has(t, /Packages\./),
    browser: has(t, /startBrowser|webView|java\.startBrowser/),
    cookieWrite: has(t, /java\.cookie|setWebCookie|\.setCookie|cookie\.put/),
    cacheWrite: has(t, /cache\.(put|set)|source\.(put|set)/),
    importScript: has(t, /importScript\s*\(/),
    jsRule: has(t, /@js:|<js>|java\.(ajax|head)\s*\(/),
  };
  const item = {
    id: String(r.id),
    name: String(r.name ?? ''),
    bucket: '',
    explore: Number(r.explore_enabled ?? 0),
    exploreUrl: exploreUrl.replace(/\s+/g, ' ').slice(0, 120),
    ruleExplore: ruleExplore.replace(/\s+/g, ' ').slice(0, 120),
    features: f,
  };
  all.push(item);
  const pureHttp =
    f.ajax &&
    !f.document &&
    !f.packages &&
    !f.browser &&
    !f.cookieWrite &&
    !f.cacheWrite;
  if (pureHttp && f.jsonParse) {
    item.bucket = 'pureAjaxJson';
    buckets.pureAjaxJson.push(item);
  } else if (jsLib) {
    item.bucket = 'jsLib';
    buckets.jsLib.push(item);
  } else if (f.head) {
    item.bucket = 'javaHead';
    buckets.javaHead.push(item);
  } else if (f.document) {
    item.bucket = 'dom';
    buckets.dom.push(item);
  } else if (f.packages) {
    item.bucket = 'packages';
    buckets.packages.push(item);
  } else if (f.cookieWrite) {
    item.bucket = 'cookieWrite';
    buckets.cookieWrite.push(item);
  } else if (f.browser) {
    item.bucket = 'browser';
    buckets.browser.push(item);
  } else if (f.cacheWrite) {
    item.bucket = 'cacheWrite';
    buckets.cacheWrite.push(item);
  } else {
    item.bucket = 'other';
    buckets.other.push(item);
  }
}
db.close();

const take = (arr, n) => arr.slice(0, n);
const chosen = [];
const pushAll = (arr) => {
  for (const it of arr) if (!chosen.some((c) => c.id === it.id)) chosen.push(it);
};

/**
 * 配额：纯 HTTP+JSON 是 D1 判据的**主命中面**，给最多；
 * jsLib / java.head 是「有 JS 但仍可能纯 HTTP」的灰度面；
 * dom/packages/cookie/browser/cache 是**必须回落**的反例（用来验证判据不会误放）。
 */
pushAll(take(buckets.pureAjaxJson, 16));
pushAll(take(buckets.jsLib, 12));
pushAll(take(buckets.javaHead, 8));
pushAll(take(buckets.dom, 6));
pushAll(take(buckets.packages, 4));
pushAll(take(buckets.cookieWrite, 5));
pushAll(take(buckets.browser, 4));
pushAll(take(buckets.cacheWrite, 3));
pushAll(take(buckets.other, 3));

/**
 * `java.head` 不是互斥桶（大多数含 `java.head` 的源同时有 jsLib 或纯 ajax+JSON，
 * 会被前面的桶收走）⇒ 这里按**特征**补足：确保名单里至少 8 个 `features.head === true`
 * 的样本，并给它们打 `javaHead` 标签（原分类仍在 features 里可见）。
 */
if (chosen.filter((c) => c.features.head).length < 8) {
  for (const it of all) {
    if (chosen.some((c) => c.id === it.id) || !it.features.head) continue;
    it.bucket = 'javaHead';
    chosen.push(it);
    if (chosen.filter((c) => c.features.head).length >= 8) break;
  }
}

// 优选的「已知可跑」源（D1/D2 验证过）——保证窗口里至少有可成功的样本
const known = ['159txt__', 'APP____-1fzaqcv10qlw41', '_____', '_____2', '______-1en24rzesibkp'];
for (const id of known) {
  const r = rows.find((x) => x.id === id);
  if (r) {
    let raw = {};
    try {
      raw = JSON.parse(String(r.raw ?? '{}'));
    } catch { /* ignore */ }
    const t = textOf(raw);
    const item = {
      id: r.id,
      name: r.name,
      bucket: 'known',
      explore: Number(r.explore_enabled ?? 0),
      exploreUrl: String(raw.exploreUrl ?? '').replace(/\s+/g, ' ').slice(0, 120),
      ruleExplore: JSON.stringify(raw.ruleExplore ?? '').replace(/\s+/g, ' ').slice(0, 120),
      features: {
        ajax: has(t, /java\.ajax\s*\(/), head: has(t, /java\.head\s*\(/),
        jsonParse: has(t, /JSON\.parse\s*\(/), jsLib: String(raw.jsLib ?? '').trim().length,
        document: has(t, /document\./), packages: has(t, /Packages\./),
        browser: has(t, /startBrowser|webView/), cookieWrite: has(t, /java\.cookie|setWebCookie|\.setCookie/),
        cacheWrite: has(t, /cache\.(put|set)|source\.(put|set)/), importScript: has(t, /importScript\s*\(/),
        jsRule: has(t, /@js:|<js>|java\.(ajax|head)\s*\(/),
      },
    };
    if (!chosen.some((c) => c.id === id)) chosen.push(item);
  }
}

const counts = Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, v.length]));
const chosenCounts = {};
for (const it of chosen) chosenCounts[it.bucket] = (chosenCounts[it.bucket] ?? 0) + 1;
console.error('bucket counts:', JSON.stringify(counts), 'enabled legado:', rows.length);
console.error('chosen:', chosen.length, JSON.stringify(chosenCounts));
writeFileSync('tmp/d2-sample-751.json', JSON.stringify(chosen, null, 2), 'utf-8');
console.log(`chosen ${chosen.length} → tmp/d2-sample-751.json`);
