import { JSDOM } from 'jsdom';
const dom = new JSDOM(`<html><body><div class="item"><a href="/1"><img src="x.jpg"></a><p>t</p></div></body></html>`);
const doc = dom.window.document;
const item = doc.querySelector('.item')!;
const cases = ['.item a img', '.item > a > img', 'a img', 'body .item a img', 'html a', 'body > div.item > a', 'html > body > div.item > a'];
for (const c of cases) {
  let n = -1;
  try { n = item.querySelectorAll(c).length; } catch (e) { n = -2; }
  console.log(`${c.padEnd(28)} item.qSA=${n}  doc.qSA=${doc.querySelectorAll(c).length}`);
}
