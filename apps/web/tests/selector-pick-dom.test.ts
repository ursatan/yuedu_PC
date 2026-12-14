/**
 * `#1027` 拾取器 DOM 适配层的回归锁。
 *
 * 为什么锁这几条：拾取器生成的字符串会**直接进源库**，而且它跑在「同源 iframe 里重放站点页面」
 * 这个有安全含义的位置上。两个问题必须各有一条测试：
 *  · `stripActiveContent` 漏掉一种可执行/可导航写法 ⇒ 站点脚本在本应用上下文里跑；
 *  · `elementSig` 把父级/类名拼错 ⇒ 生成一条永远 0 命中的选择器，而人以为是站点改版。
 *
 * 用普通对象当元素（不引 DOM 实现）：适配层只读 `tagName/id/className/parentElement`。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  elementPreview,
  elementSig,
  nodeSelector,
  parentSelectorOf,
  selectorOfNode,
  stripActiveContent,
  type PickableNode,
} from '../src/utils/selector-pick-dom';

/** 造一棵最小元素树：`el(tag, cls, children…)` */
function el(tag: string, cls = '', children: PickableNode[] = [], id = ''): PickableNode {
  const node: PickableNode = { tagName: tag, id, className: cls, parentElement: null, outerHTML: `<${tag} class="${cls}">…</${tag}>` };
  for (const c of children) c.parentElement = node;
  return node;
}

test('#1027 stripActiveContent：脚本 / 事件属性 / javascript: 地址 / 自动跳转全被剥掉', () => {
  const html = [
    '<html><head><base href="https://evil/">',
    '<meta http-equiv="refresh" content="0;url=https://evil/">',
    '<script>alert(1)</script><script src="//x/a.js"></script></head>',
    '<body onload="steal()"><a href="javascript:steal()" onclick="steal()">x</a>',
    '<img src="javascript:steal()" onerror="steal()"><p>正文</p></body></html>',
  ].join('');
  const out = stripActiveContent(html);
  assert.equal(/<script/i.test(out), false, 'script 标签必须消失');
  assert.equal(/onload|onclick|onerror/i.test(out), false, '事件属性必须消失');
  assert.equal(/javascript:/i.test(out), false, 'javascript: 地址必须消失');
  assert.equal(/http-equiv/i.test(out), false, 'meta refresh 必须消失');
  assert.equal(/<base/i.test(out), false, '<base> 必须消失');
  assert.ok(out.includes('正文'), '正文不能被误删');
  assert.ok(out.includes('<p>正文</p>'));
});

test('#1027 stripActiveContent：正文里的字符串 "onerror" 不会误伤（只删属性位置）', () => {
  const out = stripActiveContent('<p>报错字段名 onerror 是属性</p>');
  assert.ok(out.includes('onerror'), '不在属性位置的同名文字要保留');
});

test('#1027 nodeSelector / parentSelectorOf：语义类优先，父级只取 1 个类，body/html 当不了容器', () => {
  const item = el('LI', 'flex vod-item css-1a2b3c');
  el('UL', 'vod-list module', [item]);
  el('BODY', 'page', [item.parentElement as PickableNode]);

  assert.equal(nodeSelector(item), 'li.vod-item.flex', '动态类被丢、语义类在前、工具类排后');
  assert.equal(parentSelectorOf(item), 'ul.vod-list', '父级只取 1 个稳定类');
  assert.equal(selectorOfNode(item), 'ul.vod-list > li.vod-item.flex');

  const orphan = el('DIV', 'content');
  el('BODY', '', [orphan]);
  assert.equal(parentSelectorOf(orphan), '', '`body` 不当容器 ⇒ 不给父级');
  assert.equal(selectorOfNode(orphan), 'div.content');
});

test('#1027 depth：往上取两层父级（列表项 → ul → div.module）', () => {
  const item = el('LI', 'item');
  const ul = el('UL', 'list', [item]);
  el('DIV', 'module', [ul]);
  assert.equal(parentSelectorOf(item, 1), 'ul.list');
  assert.equal(parentSelectorOf(item, 2), 'div.module > ul.list');
});

test('#1027 elementSig：产出可直接喂给纯算法层的签名（id 为空时不给 id 字段）', () => {
  const a = el('A', 'post-title flex', [], 'p1');
  el('DIV', 'module-items', [a]);
  assert.deepEqual(elementSig(a), {
    tag: 'a',
    id: 'p1',
    classes: 'post-title flex',
    parentSelector: 'div.module-items',
  });
  const noId = el('A', 'post-title');
  assert.equal(elementSig(noId).id, undefined);
});

test('#1027 elementPreview：空白压平 + 超长截断（UI 里要能一眼看出点的是哪块）', () => {
  const node: PickableNode = { tagName: 'LI', className: 'x', outerHTML: '<li class="x">\n  <b>1</b>\n</li>' };
  assert.equal(elementPreview(node), '<li class="x"> <b>1</b> </li>');
  assert.equal(elementPreview(node, 5), '<li c…');
  assert.equal(elementPreview({ tagName: 'LI' }), '');
});
