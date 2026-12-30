/**
 * R51b（用户截图）**接线锁**：影视详情页三处显示问题。
 *
 *  ① 「▶ 播放」要与左侧封面**下边缘对齐**（R52 起改为「右栏最小高度 = 封面高度」+ `vd-act` `margin-top:auto`，
 *     见 `vd-detail-52.test.ts`；此处只锁「按钮吸附在右栏底部」这一半）；
 *  ② 简介按**行**裁剪（3 行，切在行边界），且不再有覆盖式渐变（原来把第 2/3 行压暗）；
 *  ③ 简介溢出判定要**多处延时重测**（`RichIntro` 异步长高，容器盒子不变 ⇒ 只观察容器收不到）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(HERE, '../src/components/VDetailOverlay.vue'), 'utf8');

test('「▶ 播放」贴封面下边缘：右栏最小高度取封面高度 + act 底部吸附', () => {
  assert.match(SRC, /\.vd-hero \{[^}]*--vd-poster-h: 255px/, '封面高度是共享契约变量');
  assert.match(SRC, /\.vd-info \{[^}]*min-height: var\(--vd-poster-h\)/, '右栏最小高度取封面高度');
  assert.match(SRC, /\.vd-info \{[^}]*display: flex; flex-direction: column/, '右栏是纵向 flex');
  assert.match(SRC, /\.vd-act \{[^}]*margin-top: auto/, '播放按钮吸附到右栏底部');
});

test('简介：3 行裁剪且无覆盖式渐变', () => {
  assert.match(SRC, /\.vd-intro \{[^}]*webkit-line-clamp: 3/, '按行裁剪');
  assert.doesNotMatch(SRC, /\.vd-intro:not\(\.open\)::after/, '去掉压暗文字的渐变层');
});

test('简介溢出：异步内容要延时重测（否则没有「展开」按钮）', () => {
  assert.match(SRC, /\[0, 80, 300, 900\]\.map/, '多处延时测量');
  assert.match(SRC, /firstElementChild/, '观察内容盒子（容器自身盒子不变）');
  assert.match(SRC, /canToggleIntro = computed\(\(\) => introLong\.value \|\| introOverflow\.value\)/);
});

test('影视详情标题栏：按钮统一 32px', () => {
  assert.match(SRC, /\.vd-head \.btn\.mini \{[^}]*height: 32px/, '与书籍详情/阅读界面同高');
});
