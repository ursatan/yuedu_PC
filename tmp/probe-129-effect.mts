// 用途：#129(类BP) 前后对照 —— 逐个选择器看「原生 nwsapi（≈修前 Elements 桥行为）」vs「selectJsoupFrom（修后）」
// 用法：pnpm exec tsx tmp/probe-129-effect.mts
import { JSDOM } from 'jsdom';
import { selectJsoupFrom } from '../packages/core/src/selector/jsoup-select';

const html = `<html><head>
<meta property="og:novel:book_name" content="书名">
<meta property="og:image" content="http://x/c.jpg">
</head><body><a href="javascript:void(0)">a</a><a href="#top">b</a></body></html>`;
const dom = new JSDOM(html);
const root = dom.window.document.documentElement as unknown as Element;

const cases: Array<[string, string]> = [
  ['📘哔哩轻小说', 'meta[property=og:novel:book_name]'],
  ['📘哔哩轻小说', 'meta[property=og:image]'],
  ['📂就去看网', '[href~=\\S]'],
  ['📂就去看网', '[href~=^#|javascript:]'],
];

for (const [src, sel] of cases) {
  let before: string;
  try { before = String(root.querySelectorAll(sel).length); } catch (e) { before = 'THROW ' + (e as Error).message; }
  let after: string;
  try { after = String(selectJsoupFrom([root], sel).length); } catch (e) { after = 'THROW ' + (e as Error).message; }
  console.log(`${src}  ${sel}`);
  console.log(`   原生 nwsapi(≈修前): ${before}`);
  console.log(`   selectJsoupFrom(修后): ${after}`);
}
