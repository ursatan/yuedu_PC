import { JSDOM } from 'jsdom';
// 造一个「目录页」量级：1000 个 li，每项 2 个字段、各一次文档级查询
const items = Array.from({ length: 1000 }, (_, i) => `<li><a href="/c/${i}.html">第${i}章 ${'x'.repeat(8)}</a><span>2026-10-31</span></li>`).join('');
const html = `<html><body><div class="wrap"><ul class="chapter">${items}</ul></div></body></html>`;
const doc = new JSDOM(html).window.document;
const lis = [...doc.querySelectorAll('li')];
console.log('文档长度', html.length, '· 项数', lis.length);

const sel = 'html > body > div.wrap > ul.chapter > li > a';
let t = performance.now();
let n = 0;
for (const li of lis) n += li.querySelectorAll(sel).length;
console.log('旧路径（子树查询）:', (performance.now() - t).toFixed(0), 'ms, 命中', n);

t = performance.now();
n = 0;
for (const li of lis) {
  const all = doc.querySelectorAll(sel);
  for (const m of all) if (m !== li && li.contains(m)) n++;
}
console.log('新路径（文档级+过滤，每次重查）:', (performance.now() - t).toFixed(0), 'ms, 命中', n);

t = performance.now();
const cached = Array.from(doc.querySelectorAll(sel));
n = 0;
for (const li of lis) for (const m of cached) if (m !== li && li.contains(m)) n++;
console.log('新路径（文档级查一次+过滤）:', (performance.now() - t).toFixed(0), 'ms, 命中', n);
