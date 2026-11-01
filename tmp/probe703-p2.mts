import { readFileSync } from 'node:fs';
import { parseHtml, stripOrphanPEnd } from '../packages/core/src/dom/index.ts';

const html = readFileSync('tmp/r703-detail.html', 'utf-8');
const cleaned = stripOrphanPEnd(html);
console.log('原文长度', html.length, '→ 归一后', cleaned.length, '（删了', html.length - cleaned.length, '字节）');
const doc = parseHtml(html).document;
const box = doc.querySelector('div.block_txt2')!;
const ps = [...box.querySelectorAll('p')];
console.log('p 数量 =', ps.length);
ps.forEach((p, i) => console.log(` p${i + 1}: ${JSON.stringify((p.textContent ?? '').trim().slice(0, 26))}`));

// 用例集
const cases: Array<[string, string, string]> = [
  ['游离 </p>（h2 关掉 p 之后）', '<div><p><a><h2>x</h2></a></p><p>y</p></div>', '<div><p><a><h2>x</h2></a><p>y</p></div>'],
  ['正常成对 </p> 不动', '<div><p>a</p><p>b</p></div>', '<div><p>a</p><p>b</p></div>'],
  ['双 </p>：第二个多余', '<div><p>a</p></p></div>', '<div><p>a</p></div>'],
  ['根本没有开 p 的 </p>', '<div></p>x</div>', '<div>x</div>'],
  ['div 已关 p ⇒ 之后 </p> 多余', '<p>a<div>b</div></p>', '<p>a<div>b</div>'],
  ['脚本里的 </p> 不动', '<script>var s="</p>"</script><div></p></div>', '<script>var s="</p>"</script><div></div>'],
  ['注释里的 </p> 不动', '<!-- </p> --><div></p></div>', '<!-- </p> --><div></div>'],
  ['无 </p> 的页面零改动', '<div><p>a</div>', '<div><p>a</div>'],
];
let pass = 0, fail = 0;
for (const [name, input, want] of cases) {
  const got = stripOrphanPEnd(input);
  const ok = got === want;
  ok ? pass++ : fail++;
  console.log(ok ? '  OK  ' : '  FAIL', name, ok ? '' : `\n        want=${JSON.stringify(want)}\n        got =${JSON.stringify(got)}`);
}
console.log(`用例：${pass} 通过 / ${fail} 失败`);
