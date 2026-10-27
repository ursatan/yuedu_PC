/** #646 探针：直击 select(坏节点) → remove() → outerHtml 三段，判定哪一步没生效 */
import fs from 'node:fs';
import { JsoupDom } from '../packages/core/src/selector/jsoup-dom';

const html = fs.readFileSync('tmp/bsr-page.html', 'utf8');
const dom = new JsoupDom();
const root = dom.parse(html, 'https://www.banshanren.com/');
const docNid = root;
const ps = dom.select(docNid, '.chapter_content_box > p');
console.log('段落数', ps.length, '| 首段 nid', ps[0]?.nid);
const SEL = 'span[onclick^=togglePostComment],span[class*=count_]';
const first = ps[0]!;
console.log('首段 outerHTML 前 120:', JSON.stringify(String(first.outerHTML).slice(0, 120)));
const bad0 = dom.select(first.nid!, SEL);
console.log('① 首段内坏节点命中', bad0.length);
// 全部段落里的坏节点
let total = 0;
for (const p of ps) total += dom.select(p.nid!, SEL).length;
console.log('② 全部段落坏节点合计', total, '（应为 135）');
// 删掉再序列化
for (const p of ps) {
  const bad = dom.select(p.nid!, SEL);
  dom.remove(bad.map((x) => x.nid!));
}
console.log('③ 删除后首段 outerHTML 前 120:', JSON.stringify(String(dom.html(ps[0]!.nid!, 'outer')).slice(0, 120)));
console.log('④ 删除后仍然命中', dom.select(ps[0]!.nid!, SEL).length);

// —— 复刻 worker 的顺序：clone() → select(坏) → remove() → html(outer) ——
const dom2 = new JsoupDom();
const root2 = dom2.parse(html, 'https://www.banshanren.com/');
const ps2 = dom2.select(root2, '.chapter_content_box > p');
const clones = ps2.map((p) => dom2.descById(dom2.clone(p.nid!))!);
console.log('[clone] 数', clones.length, '| 首 nid', clones[0]?.nid, '| 带 span?', String(clones[0]?.outerHTML).includes('count_'));
let hit = 0;
for (const c of clones) hit += dom2.select(c.nid!, SEL).length;
console.log('[clone-select] 坏节点合计', hit);
for (const c of clones) {
  const bad = dom2.select(c.nid!, SEL);
  dom2.remove(bad.map((x) => x.nid!));
}
console.log('[clone 删后] 首段是否还有 span:', String(dom2.html(clones[0]!.nid!, 'outer')).includes('count_'));
console.log('[clone 删后] 首个 outerHTML 前 160:', JSON.stringify(String(dom2.html(clones[0]!.nid!, 'outer')).slice(0, 160)));
