/**
 * 批5 回归锁：`uiMarks` 的分组/取用（从 `ReaderOverlay.vue` 搬到 `utils/reader-ui-marks.ts` 的纯函数）。
 *
 * 锁三件事：
 *  · 分组是**保序**的（同一段内按入参顺序），且不丢段；
 *  · `-1`（章末）与普通段一视同仁地进分组；
 *  · `text` / 非 `text` 的切分口径（行内小图 vs 整宽条）—— 换成 `<span>` 那次就是在这里错的。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fullMarksOf, groupUiMarks, textMarksOf } from '../src/utils/reader-ui-marks';
import type { ContentUiMark } from '@yuedu/core/contract';

const mk = (para: number, style: 'text' | 'full' | undefined, label: string): ContentUiMark => ({
  para,
  img: `data:image/gif;base64,${label}`,
  click: `click-${label}`,
  ...(style ? { style } : {}),
  label,
});

test('分组：按 para 聚合且保序；章末 -1 也进分组', () => {
  const list = [mk(0, 'text', 'a'), mk(2, 'full', 'b'), mk(0, 'full', 'c'), mk(-1, 'full', 'd')];
  const map = groupUiMarks(list);
  assert.deepEqual([...map.keys()], [0, 2, -1], '段下标的插入顺序必须与入参一致');
  assert.deepEqual(map.get(0)!.map((m) => m.label), ['a', 'c'], '同段内必须保序');
  assert.deepEqual(map.get(2)!.map((m) => m.label), ['b']);
  assert.deepEqual(map.get(-1)!.map((m) => m.label), ['d'], '章末（-1）也是一组');
});

test('分组：undefined / 空数组 ⇒ 空 Map（不抛）', () => {
  assert.equal(groupUiMarks(undefined).size, 0);
  assert.equal(groupUiMarks([]).size, 0);
});

test('取用：text 只取行内小图；其余（含未声明 style）算整宽条', () => {
  const map = groupUiMarks([mk(3, 'text', 't'), mk(3, 'full', 'f'), mk(3, undefined, 'u')]);
  assert.deepEqual(textMarksOf(map, 3).map((m) => m.label), ['t']);
  assert.deepEqual(fullMarksOf(map, 3).map((m) => m.label), ['f', 'u'], '未声明 style 的按整宽条渲染');
});

test('取用：不存在的段 ⇒ 空数组（模板里可无条件循环）', () => {
  const map = groupUiMarks([mk(0, 'text', 'a')]);
  assert.deepEqual(textMarksOf(map, 99), []);
  assert.deepEqual(fullMarksOf(map, 99), []);
});
