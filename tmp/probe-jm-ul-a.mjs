/**
 * 禁漫天堂「目录只剩一章」**根因实验**：`<ul class="btn-toolbar"><a>…</a></ul>` 这种
 * **不规范 HTML**（`ul` 的直接子元素是 `a` 而不是 `li`）在不同解析器下会不会被重建。
 *
 * 背景：源规则 `chapterList = class.btn-toolbar.0@tag.a||.reading`，多话作品页里
 * `.btn-toolbar` 确实存在、其下正是几十个 `<a href="/photo/…">`；但引擎只出 1 章
 * （走的是 `||` 的 `.reading` 兜底）。怀疑点：jsdom 按 HTML5 规范重排了这棵子树。
 *
 * 对照三方：
 *   ① jsdom（我们引擎用的）  ② 浏览器（CDP 渲染后的真实 DOM）  ③ jsoup（Legado 用的，见下）
 *
 * 用法：node tmp/probe-jm-ul-a.mjs [albumId=1232836]
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const ID = process.argv[2] ?? '1232836';
const raw = JSON.parse(readFileSync('data/sources/book-482/https___jmcomicui.net.json', 'utf8'));
const cookie = JSON.parse(readFileSync('data/cookies.json', 'utf8'))['https___jmcomicui.net'] ?? '';
const headers = { ...JSON.parse(raw.header), ...(cookie ? { Cookie: cookie } : {}) };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let html = '';
for (let i = 1; i <= 6; i++) {
  try {
    const r = await fetch(`https://comic18j-hbd.space/album/${ID}`, { headers, signal: AbortSignal.timeout(40_000) });
    const t = await r.text();
    if (t.length > 100_000) { html = t; break; }
  } catch { /* retry */ }
  await sleep(2500);
}
if (!html) { console.log('未取到真页面'); process.exit(1); }
console.log(`真页面 len=${html.length}\n`);

// ---- ① 原始 HTML：a 是否在 ul 内（字符串层面）----
{
  const idx = html.indexOf('btn-toolbar');
  const seg = html.slice(idx, idx + 1200);
  const aInUl = seg.split('</ul>')[0];
  console.log('--- ① 字符串层面（首个 btn-toolbar 后 1200 字内）---');
  console.log(`  该片段里 <a 出现次数 = ${aInUl.split('<a ').length - 1}`);
  console.log('  片段:', seg.replace(/\s+/g, ' ').slice(0, 300));
}

// ---- ② jsdom 解析后的 DOM ----
const dom = new JSDOM(html);
const doc = dom.window.document;
const bars = [...doc.querySelectorAll('.btn-toolbar')];
console.log('\n--- ② jsdom DOM ---');
console.log(`  .btn-toolbar 元素数 = ${bars.length}`);
bars.slice(0, 3).forEach((b, i) => {
  const kids = [...b.children];
  console.log(`  [${i}] tag=${b.tagName} 直接子元素=${kids.length} 子标签分布=${JSON.stringify(kids.reduce((m, e) => ((m[e.tagName] = (m[e.tagName] ?? 0) + 1), m), {}))} descendants(a)=${b.querySelectorAll('a').length}`);
});
console.log(`  全文 a[href^="/photo/"] = ${doc.querySelectorAll('a[href^="/photo/"]').length}`);
console.log(`  .reading 元素数 = ${doc.querySelectorAll('.reading').length}`);
// 源规则等价的求值
const firstBar = bars[0];
console.log(`  ⇒ class.btn-toolbar.0@tag.a 等价求值 = ${firstBar ? firstBar.querySelectorAll('a').length : 'N/A'} 个 a`);

// ---- ③ 打印首个 btn-toolbar 的 outerHTML（看 jsdom 重建成了什么）----
if (bars[0]) {
  console.log('\n--- ③ jsdom 里首个 .btn-toolbar 的 outerHTML（前 600 字）---');
  console.log(' ', bars[0].outerHTML.replace(/\s+/g, ' ').slice(0, 600));
}

// ---- ④ 关键：a 是否被移出 ul（父节点是谁）----
const someA = doc.querySelector('a[href^="/photo/"]');
if (someA) {
  console.log(`\n--- ④ 首个 /photo/ 链接的父链 ---`);
  let n = someA;
  const chain = [];
  for (let i = 0; i < 5 && n; i++) { chain.push(`${n.tagName}${n.className ? '.' + String(n.className).trim().split(/\s+/).join('.') : ''}`); n = n.parentElement; }
  console.log('  ' + chain.join('  ↑  '));
}
