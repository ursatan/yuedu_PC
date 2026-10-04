/**
 * 高亮样式的换算锁（`#256`）。
 *
 * ⚠️ **本文件能锁什么、锁不住什么**（先写清楚，免得后人以为「跑绿了就没事」）：
 *  · 锁得住：「样式对象 → CSS 声明」的语义（哪条通道产出哪个属性、空值/0 的回落、
 *    旧数据兼容、形状 class 的取值）；
 *  · 锁不住：「这条声明有没有被 CSS 真的消费」以及「改样式后**正文里那条高亮**真的变了」
 *    —— 那两件事由真浏览器探针 `scripts/probe-256-highlight.mjs` 读 `computedStyle` 负责
 *    （`#145` 就栽在「变量没人消费」上：单测全绿、界面上毫无变化）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  HIGHLIGHT_PRESETS,
  HIGHLIGHT_STYLE_DEFAULT,
  HIGHLIGHT_STYLE_EMPTY,
  highlightClass,
  highlightStyleVars,
  isHighlightStyleEmpty,
  normalizeHighlightStyle,
  parseHighlightStyle,
  serializeHighlightStyle,
  visibleHighlightStyle,
} from '../src/utils/highlight-style';

/* ---------------- ① 旧数据兼容（最容易造成「静默丢用户数据」的地方） ---------------- */

test('① `#146`~`#255` 落库的旧形态 `underline: "wavy"`（字符串）必须仍能解析出线型', () => {
  const s = parseHighlightStyle('{"fill":"rgba(255,193,7,.28)","underline":"wavy"}');
  assert.equal(s.fill, 'rgba(255,193,7,.28)');
  assert.equal(s.underline?.kind, 'wavy', '旧数据的字符串线型必须被认出来');
  // 旧数据没给 color/width/distance ⇒ 给 null（= 跟随文字色 / 用默认值），不是 0
  assert.equal(s.underline?.color, null);
  assert.equal(s.underline?.width, null);
  assert.equal(s.underline?.distance, null);
});

test('①-防空转：先证明「不兼容会怎样」—— 非法线型字符串不能变成一条实线（那会骗人）', () => {
  // 若实现把「看不懂的字符串」一律当 solid，用户的波浪线会静默变实线
  assert.equal(parseHighlightStyle('{"underline":"squiggly"}').underline, null);
});

test('① 坏 JSON / 非对象 / 数组 一律回落空样式，不抛异常（一条坏数据不能炸掉整章渲染）', () => {
  for (const bad of ['', 'not json', '[]', 'null', '"str"', '{"fill":123}']) {
    const s = parseHighlightStyle(bad as string);
    assert.equal(isHighlightStyleEmpty(s), true, `坏输入 ${JSON.stringify(bad)} 应回落成空样式`);
  }
});

/* ---------------- ② 往返 ---------------- */

test('② 序列化 → 解析 往返保真（二期加字段时这条会红，提醒同步 parse/serialize）', () => {
  const s = normalizeHighlightStyle({
    fill: 'rgba(255,241,118,.5)',
    fillShape: 'pill',
    textColor: '#d32f2f',
    underline: { kind: 'dotted', color: '#1976d2', width: 2.5, distance: 6 },
    strike: true,
    bold: true,
    italic: true,
  });
  assert.deepEqual(parseHighlightStyle(serializeHighlightStyle(s)), s);
});

test('② 归一化：越界值收进上游区间，认不出的形状/线型回落默认', () => {
  const s = normalizeHighlightStyle({
    fillShape: 'hexagon' as never,
    underline: { kind: 'zigzag' as never, width: 99, distance: -5 },
  });
  assert.equal(s.fillShape, 'rectangle');
  assert.equal(s.underline?.kind, 'solid');
  assert.equal(s.underline?.width, 10, '上游 MAX_WIDTH = 10');
  assert.equal(s.underline?.distance, 0, '上游 MIN_DISTANCE = 0');
});

/* ---------------- ③ 「空」的判据 ---------------- */

test('③ 「空样式」是逐通道判的，不是「JSON 是不是空串」（上游 `HighlightStyle.isEmpty`）', () => {
  assert.equal(isHighlightStyleEmpty(parseHighlightStyle('')), true);
  assert.equal(isHighlightStyleEmpty(parseHighlightStyle('{"bold":false,"strike":false}')), true);
  assert.equal(isHighlightStyleEmpty(parseHighlightStyle('{"bold":true}')), false);
  assert.equal(isHighlightStyleEmpty(parseHighlightStyle('{"fillShape":"pill"}')), true, '只改形状不算「有样式」');
});

test('③ ★ 空样式**渲染时**回落到默认样式（老数据里 style 为空串时，才不会变成「什么都没有」）', () => {
  const v = visibleHighlightStyle(parseHighlightStyle(''));
  assert.equal(v.fill, HIGHLIGHT_STYLE_DEFAULT.fill);
  assert.ok(v.underline, '默认样式带一条下划线 —— 墨水屏白底上纯底色看不出，这是 #146 的老理由');
  // 防空转：不空的样式**不能被默认样式覆盖**
  const mine = parseHighlightStyle('{"textColor":"#388e3c"}');
  assert.equal(visibleHighlightStyle(mine).textColor, '#388e3c');
  assert.equal(visibleHighlightStyle(mine).fill, null, '用户只要文字色时，不该被塞一个默认底色');
});

/* ---------------- ④ 样式 → CSS ---------------- */

test('④ 各通道产出对应的 CSS 声明', () => {
  const v = highlightStyleVars(parseHighlightStyle(JSON.stringify({
    fill: 'rgba(79,195,247,.5)',
    textColor: '#d32f2f',
    bold: true,
    italic: true,
    strike: true,
    underline: { kind: 'wavy', color: '#e53935', width: 2, distance: 5 },
  })));
  assert.equal(v['background'], 'rgba(79,195,247,.5)');
  assert.equal(v['color'], '#d32f2f');
  assert.equal(v['font-weight'], '700');
  assert.equal(v['font-style'], 'italic');
  assert.equal(v['text-decoration-line'], 'underline line-through');
  assert.equal(v['text-decoration-style'], 'wavy');
  assert.equal(v['text-decoration-color'], '#e53935');
  assert.equal(v['text-decoration-thickness'], '2px');
  // ★ `text-underline-offset` 必须**单独**一条：CSS 的 `text-decoration` 简写不接受它
  //   （本仓 `#164` 在全局下划线上踩过同一个坑，见 apps/web/tests/read-style.test.ts）
  assert.equal(v['text-underline-offset'], '5px');
  assert.ok(!('text-decoration' in v), '不能产出 text-decoration 简写（会把 offset 吃掉）');
});

test('④ ★ `width <= 0` ⇒ 不画下划线（上游 `TextLine.kt:288` 的判据），不是画 0px 的线', () => {
  const v = highlightStyleVars(parseHighlightStyle('{"underline":{"kind":"solid","width":0}}'));
  assert.equal(v['text-decoration-line'], undefined);
  // 防空转：width > 0 时必须真的画（证明上一条不是「怎么都不画」）
  const v2 = highlightStyleVars(parseHighlightStyle('{"underline":{"kind":"solid","width":1}}'));
  assert.equal(v2['text-decoration-line'], 'underline');
});

test('④ ★★ 高亮的下划线**只由这条高亮自己的样式决定** —— 不与「阅读样式的全局下划线」混用', () => {
  // 只有底色、没有任何下划线通道 ⇒ 一条 text-decoration 都不该产出。
  // 若哪天有人把 `GlobalReaderPrefs.underlineMode/underlineColor/underlineWidth/underlineDistance`
  // 接进来当默认值，这条会红（那正是用户 `#256` 点名不许的「混用」）。
  const v = highlightStyleVars(parseHighlightStyle('{"fill":"rgba(255,241,118,.5)"}'));
  assert.equal(v['background'], 'rgba(255,241,118,.5)');
  for (const k of Object.keys(v)) {
    assert.ok(!k.startsWith('text-decoration'), `不该产出 ${k}：下划线开关只在「这条高亮」自己的样式里`);
  }
});

/* ---------------- ⑤ 形状 ---------------- */

test('⑤ 形状 class：默认矩形、4 种各有其 class，缺省/非法都落在 rectangle', () => {
  assert.deepEqual(highlightClass({ fillShape: undefined }), ['rd-hl-shape-rectangle']);
  for (const shape of ['rectangle', 'rounded', 'pill', 'marker'] as const) {
    assert.ok(highlightClass({ fillShape: shape }).includes(`rd-hl-shape-${shape}`), shape);
  }
});

/* ---------------- ⑥ 预设 ---------------- */

test('⑥ 预设 6 条（上游 7 条减去 `emphasis` 着重号 —— 归 `#258`），且没有空预设', () => {
  assert.equal(HIGHLIGHT_PRESETS.length, 6, '上游 HighlightStyles.presets 是 7 条，一期取 6');
  for (const p of HIGHLIGHT_PRESETS) {
    assert.ok(p.label, '每条预设都要有名字（模板用它做 title）');
    assert.equal(isHighlightStyleEmpty(p.style), false, `预设「${p.label}」是空的 ⇒ 点了没反应`);
  }
  // 防空转：上游第 7 条（着重号）**不在**一期里，别误加进去
  assert.ok(!HIGHLIGHT_PRESETS.some((p) => p.label.includes('着重')), '着重号归 #258，一期不该有');
});

test('⑥ 默认样式本身是「非空」的（否则新建的高亮会看不见）', () => {
  assert.equal(isHighlightStyleEmpty(HIGHLIGHT_STYLE_EMPTY), true);
  assert.equal(isHighlightStyleEmpty(HIGHLIGHT_STYLE_DEFAULT), false);
});
