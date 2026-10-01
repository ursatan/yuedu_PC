// 用途：类BQ 取证 —— jsoup `[k~=regex]`（正则 find）vs CSS `[k~=v]`（空白分词）逐条对照
// 用法：pnpm exec tsx tmp/probe-bq-attr-regex.mts
import { JSDOM } from 'jsdom';
import { selectJsoup } from '../packages/core/src/selector/jsoup-select';

const html = `<html><head>
<meta property="og:novel:category" content="都市">
<meta property="og:title" content="标题">
<meta property="og:novel:book_name" content="书名">
<meta property="og:novel:lastest_chapter_name" content="第1章">
<meta property="og:novel:latest_chapter_name" content="第2章">
</head><body>
<a href="javascript:void(0)">js</a><a href="#top">hash</a><a href="/read/12.html">num</a>
<img src="A.PNG"><img src="b.gif">
<div style="width:100%;color:red">st</div>
<p class="foot-aaa bbb">c1</p><p class="aaa foot-bbb">c2</p>
</body></html>`;
const dom = new JSDOM(html);
const root = dom.window.document.documentElement as unknown as Element;

const cases = [
  '[property~=category|status|update_time]',
  '[property~=las?test_chapter_name]',
  '[property~=title]',
  '[property~=category$]',
  '[href~=\\S]',
  '[href~=^#|javascript:]',
  '[href~=/read/\\d+]',
  '[src~=(?i)\\.png]',
  '[style~=width:100%;]',
  '[class~=^foot]',
];

const label = (e: Element): string =>
  e.tagName +
  (e.getAttribute('property') || e.getAttribute('href') || e.getAttribute('src') || (e.textContent ?? '').trim().slice(0, 8) || '');

let ok = 0;
for (const sel of cases) {
  let ours: string;
  let css: string;
  try {
    ours = selectJsoup(root, sel).map(label).join(',');
  } catch (e) {
    ours = 'THROW ' + (e as Error).message;
  }
  try {
    css = String(root.querySelectorAll(sel).length);
  } catch {
    css = 'THROW';
  }
  const pass = !ours.startsWith('THROW') && ours !== '';
  if (pass) ok++;
  console.log((pass ? 'PASS' : 'FAIL') + '  ' + sel);
  console.log('      selectJsoup(修后) : ' + ours);
  console.log('      原生 CSS ~= 命中数 : ' + css);
}
console.log('\n命中非空 ' + ok + '/' + cases.length);
