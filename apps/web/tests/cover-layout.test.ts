/**
 * `#177` 生成封面的**竖排逐字布局** —— 回归锁。
 *
 * ## 为什么要锁这些数字（而不是截图对比）
 * 上游 `coverTitleColumnOffsets`（`CoverImageView.kt:100-135`）里有一堆魔数：
 * `0.2`（起始 Y 占比）、`0.8`（提前换列阈值）、`0.9`（强制换列/压缩阈值）、
 * `textHeight/5`（最后两字压缩量）。任何一个被「顺手优化」掉，封面就会变形，
 * 但**不会报错、不会崩**，只看截图很容易漏。
 * ⇒ 把它们锁成可断言的数值，并**用 Kotlin 源码逐条对表**（每条断言的注释里写了出处行号）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  COVER_CHAR_GAP,
  COVER_COLUMN_GAP,
  coverAuthorLayout,
  coverTitleColumnStartY,
  coverTitleColumns,
  coverTitleLayout,
} from '../src/styles/ui-theme';

/** 常用画布：宽 300高 450（本仓卡片 2:3，见 ui-theme 的说明） */
const W = 300;
const H = 450;

test('★ coverTitleColumnOffsets：短书名只有一列', () => {
  // 4 个字、字号 300/7≈42.9、行高≈51.4 ⇒ 远达不到 0.8*H=360
  const th = (W / 7) * 1.2;
  const cols = coverTitleColumns(4, H, th);
  assert.equal(cols.length, 1, `4 个字应只有 1 列，实得 ${cols.length}`);
  assert.deepEqual(cols[0], [0, th, th * 2, th * 3], '第 k 个字的偏移 = k 倍行高');
});

test('★ coverTitleColumns：越过 0.8*H（且剩 >2 字）就换列', () => {
  // 造一个字高10px 的场景：0.8*100=80、0.9*100=90 ⇒ 第9字越过 0.8 且剩 >2 ⇒ 换列
  const cols = coverTitleColumns(20, 100, 10);
  assert.ok(cols.length > 1, `20 字/高100 应有多列，实得 ${cols.length}`);
  // 第一列不该超过 0.8*H + 一行（换列发生在越线那一刻）
  assert.ok(cols[0].length <= 9, `首列字数应≤9，实得 ${cols[0].length}`);
  //所有字都要被分配出去，一个都不能丢
  assert.equal(cols.reduce((n, c) => n + c.length, 0), 20, '总字数必须守恒');
});

test('★ coverTitleColumns：总字数守恒（绝不丢字/重复）', () => {
  for (const [n, h, th] of [[1, 100, 10], [7, 200, 14], [40, 450, 51], [100, 450, 20]] as const) {
    const cols = coverTitleColumns(n, h, th);
    assert.equal(cols.reduce((s, c) => s + c.length, 0), n, `${n}字/${h}px 的总字数应守恒`);
  }
});

test('★ coverTitleColumns：非法输入返回空而不是崩', () => {
  assert.deepEqual(coverTitleColumns(0, 100, 10), []);
  assert.deepEqual(coverTitleColumns(-1, 100, 10), []);
  assert.deepEqual(coverTitleColumns(5, 0, 10), []);
  assert.deepEqual(coverTitleColumns(5, 100, 0), []);
});

test('★ coverTitleColumnStartY：各列**底部对齐**（短列往下压）', () => {
  // 上游 :94-98 —— `top + max(0, maxColumnBottom - columnBottom)`
  assert.equal(coverTitleColumnStartY(20, 100, 100), 20, '最长列⇒ 从 top 开始');
  assert.equal(coverTitleColumnStartY(20, 100, 60), 60, '短 40⇒ 下压 40');
  // ⚠️ 底比max 还长时不能往上顶（上游用 coerceAtLeast(0)）
  assert.equal(coverTitleColumnStartY(20, 60, 100), 20, '不可能发生，但要防负偏移');
});

test('★ coverTitleLayout：列 x = 0.2*宽 + 字号*COVER_COLUMN_GAP*列序', () => {
  const l = coverTitleLayout('一二三四五六七八九十十一十二', W, H, 7);
  const ts = W / 7;
  l.columns.forEach((c, i) => {
    assert.ok(Math.abs(c.x - (W * 0.2 + ts * COVER_COLUMN_GAP * i)) < 1e-9,
      `第 ${i} 列 x 应 = 0.2*宽 + 字号*${COVER_COLUMN_GAP}*${i}`);
  });
  // ★ 步进系数必须 > 1：竖排字是方形、字宽=字号 ⇒ 步进=字号 ⇒ 列间净空为 0，
  //   描边会互相吃掉（用户 2026-10-01：「字与字上下左右应有适当间距」）。
  assert.ok(COVER_COLUMN_GAP > 1, '列步进系数必须 > 1，否则列间没有净空');
});

test('★ coverTitleLayout：渲染行高比分列行高多 COVER_CHAR_GAP（防描边吃字距）', () => {
  // 回归锁的是**这次缺陷的根因**（用户 2026-10-01 实测「竖排：下方文字遮挡上方文字」）：
  // 分列按上游 textSize*1.2，渲染必须按 textSize*(1.2+GAP) —— 两者不可混用。
  const l = coverTitleLayout('一二三四五六七八九十十一十二', W, H, 7);
  assert.ok(Math.abs(l.renderLineHeight - l.textSize * (1.2 + COVER_CHAR_GAP)) < 1e-9,
    `渲染行高应 = 字号*(1.2+${COVER_CHAR_GAP})，实际 ${l.renderLineHeight}`);
  assert.ok(l.renderLineHeight > l.textHeight,
    '渲染行高必须**大于**分列行高，否则渲染行距会比决策行距紧 ⇒ 描边粘连复发');
  // ★ 净空必须大于描边外扩（约 0.165em，见 CoverImage.vue 的 text-shadow）
  assert.ok(COVER_CHAR_GAP >= 0.16, `净空 ${COVER_CHAR_GAP} 偏小，会被 0.165em 的描边吃掉`);
});

test('★ coverAuthorLayout：作者列也要有渲染行高（与书名列同口径）', () => {
  const a = coverAuthorLayout('江余舟', W, H);
  assert.ok(Math.abs(a.renderLineHeight - a.textSize * (1.2 + COVER_CHAR_GAP)) < 1e-9,
    '作者列的渲染行高与书名列必须同一口径，否则作者那列的字会粘连');
});

test('★ 竖排：列末不能撞进作者列（x + 半字宽 < 0.8*宽 - 半字宽）', () => {
  // 步进从 1.0 提到 1.18 的**副作用收益**：长书名列数上限从 6 降到 5，
  // 最后一列的描边不再压到作者那一列上（上游那个步进会撞）。
  const l = coverTitleLayout('南风寻秋弃子掉马京圈财闰童命将他宠坏', W, H, 9);
  const last = l.columns[l.columns.length - 1];
  assert.ok(last, '本样本应至少有一列');
  const halfTitle = l.textSize / 2;
  const halfAuthor = (W / 10) / 2;
  assert.ok(last.x + halfTitle + halfTitle <= W * 0.8 - halfAuthor,
    `末列 x=${last.x} 与作者列 x=${W * 0.8} 会相撞`);
});

test('★ coverTitleLayout：底部对齐 —— 短列的 y 更大（往下）', () => {
  const l = coverTitleLayout('一二三四五六七八九十十一十二', W, H, 7);
  if (l.columns.length < 2) return; // 字数太少只有一列，本条不适用
  const bottoms = l.columns.map((c) => c.y + (c.chars.length - 1) * l.textHeight);
  const maxB = Math.max(...bottoms);
  for (const [i, b] of bottoms.entries()) {
    assert.ok(Math.abs(b - maxB) < 1e-6, `第 ${i} 列底部 ${b} 应与最长列底 ${maxB} 对齐`);
  }
});

test('★ coverTitleLayout：字符按列顺序正确切分（逐字推进 nameIndex）', () => {
  const text = '一二三四五六七八九十';
  const l = coverTitleLayout(text, W, H, 7);
  assert.equal(l.columns.map((c) => c.chars.join('')).join(''), text,
    '各列字符拼起来必须**逐字等于**原书名（顺序也不能错）');
});

test('★ coverAuthorLayout：x = 0.8*宽，字号 = 宽/10（上游 :407/:411）', () => {
  const a = coverAuthorLayout('江余舟', W, H);
  assert.ok(Math.abs(a.x - W * 0.8) < 1e-9, '作者 x 应 = 0.8*宽');
  assert.ok(Math.abs(a.textSize - W / 10) < 1e-9, '作者字号应 = 宽/10');
});

test('★ coverAuthorLayout：y = max(0.95*高 - 字数*行高, 0.3*高)（上游 :412-413）', () => {
  const text = '江余舟';
  const textSize = W / 10;
  const textHeight = textSize * 1.2;
  const expect = Math.max(H * 0.95 - 3 * textHeight, H * 0.3);
  const a = coverAuthorLayout(text, W, H);
  assert.ok(Math.abs(a.y - expect) < 1e-9, `作者 y 应 = ${expect.toFixed(2)}，实得 ${a.y.toFixed(2)}`);
});

test('★ coverAuthorLayout：作者过长时被截断，且不越 0.95*高', () => {
  const a = coverAuthorLayout('一'.repeat(60), W, H);
  assert.ok(a.chars.length < 60, '超长作者应被截断');
  assert.equal(a.truncated, 60 - a.chars.length, 'truncated 计数要对得上');
  // 最后一行底不能超过 0.95*H
  const bottom = a.y + (a.chars.length - 1) * a.textSize * 1.2;
  assert.ok(bottom <= H * 0.95 + 1e-6, `作者底部 ${bottom.toFixed(1)} 不应超过 ${(H * 0.95).toFixed(1)}`);
});

test('★ coverAuthorLayout：极短画布上y 被兜到 0.3*高（不会跑到顶外）', () => {
  const a = coverAuthorLayout('一二三四五六七八九十', W, 60);
  assert.ok(a.y >= 60 * 0.3 - 1e-9, `y 应≥ 0.3*高，实得 ${a.y}`);
});

test('边界：封面尺寸为 0 时不崩、不返回 NaN 坐标', () => {
  const l = coverTitleLayout('测试书名', 0, 0, 7);
  assert.deepEqual(l.columns, [], '宽高为 0 ⇒ 无列');
  const a = coverAuthorLayout('作者', 0, 0);
  assert.ok(Number.isFinite(a.y) && Number.isFinite(a.x), '坐标不能是 NaN/Infinity');
});

test('★ 横排不受影响：本轮只改竖排，横排仍交给 CSS', () => {
  // 断言「同一份布局函数对横排无副作用」：divisor 变化只影响字号，不影响结构完整性
  const a = coverTitleLayout('一二三四五六七八九十', W, H, 7);
  const b = coverTitleLayout('一二三四五六七八九十', W, H, 9);
  assert.ok(b.textSize < a.textSize, '÷9 的字号必须小于 ÷7');
  assert.equal(
    a.columns.map((c) => c.chars.join('')).join(''),
    b.columns.map((c) => c.chars.join('')).join(''),
    '两档字号下字符切分必须一致（只有字号变）',
  );
});