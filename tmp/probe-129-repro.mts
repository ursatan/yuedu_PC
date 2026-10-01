// 用途：复现 #129 —— 属性选择器的未加引号值含冒号（og:novel:book_name）在 jsoup 与 nwsapi 下的差异
// 用法：pnpm exec tsx tmp/probe-129-repro.mts
import { JSDOM } from 'jsdom';
import { selectJsoup } from '../packages/core/src/selector/jsoup-select';

const html = `<html><head>
<meta property="og:novel:book_name" content="测试书名">
<meta property="og:image" content="http://x/y.jpg">
</head><body><div class="a" data-x="p:q">hi</div></body></html>`;
const dom = new JSDOM(html);
const doc = dom.window.document;

const sels = [
  'meta[property=og:novel:book_name]',
  'meta[property="og:novel:book_name"]',
  'meta[property=og:image]',
  'div[data-x=p:q]',
  'div[data-x^=p:]',
  '[href^="http:"]',
];
for (const s of sels) {
  let native = '?';
  try { native = String(doc.querySelectorAll(s).length); } catch (e) { native = 'THROW ' + (e as Error).message; }
  let ours = '?';
  try {
    const els = selectJsoup(doc.documentElement as unknown as Element, s);
    ours = String(els.length) + (els[0] ? ' -> ' + ((els[0] as any).getAttribute('content') ?? '') : '');
  } catch (e) { ours = 'THROW ' + (e as Error).message; }
  console.log(`\nSEL ${s}`);
  console.log('  nwsapi  :', native);
  console.log('  selectJsoup:', ours);
}
