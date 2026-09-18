/** jsdom 选择器支持面探针（决定 jsoup 伪类要补哪些） */
import { JSDOM } from 'jsdom';

const html = `<div id="a"><ul><li>苹果 Apple</li><li>香蕉 Banana</li><li>橙子</li></ul>
<p class="x">副标题</p><dl><a>1</a><a>2</a><a>3</a></dl></div>`;
const doc = new JSDOM(html).window.document;
const root = doc.documentElement as unknown as Element;
const sels = [
  '#a li:eq(1)',
  '#a li:first-child',
  'dl>a:gt(1)',
  'li:contains(apple)',
  'li:has(b)',
  'p:not(.y)',
  'li:nth-child(2)',
  'li:matchesOwn(苹果)',
  'li:containsOwn(苹果)',
  'li:contains(Apple)',
  'li:contains(苹果)',
  'li:contains(香蕉)',
];
for (const s of sels) {
  let out = '';
  try {
    const els = Array.from(root.querySelectorAll(s));
    const texts = els.map((e) => (e.textContent ?? '').trim().slice(0, 8)).join('|');
    out = 'OK n=' + els.length + ' ' + texts;
  } catch (e) {
    out = 'THROW ' + (e as Error).name + ': ' + (e as Error).message.slice(0, 70);
  }
  console.log('  ' + s.padEnd(26) + ' -> ' + out);
}
