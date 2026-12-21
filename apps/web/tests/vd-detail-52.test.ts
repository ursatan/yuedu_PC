/**
 * R52（用户 2026-12-21）**「▶ 播放」定位契约**的接线锁。
 *
 * 用户口径：折叠时按钮下边缘贴封面下边缘；**简介展开撑高右栏时按钮要随内容下移**，
 * 不能还钉在封面底；再折叠要回到原位。
 *
 * R51b 用的是「hero 等高拉伸（`align-items:stretch`）+ right 栏 `margin-top:auto`」，
 * 那个写法能对齐，但把「右栏高度」交给封面顺带撑出来 —— 只要有人给右栏加
 * `max-height`/`overflow`，展开就撑不高，按钮永远停在封面底。
 * 现在改成**显式契约**：`--vd-poster-h`（封面高度）+ 右栏 `min-height` 取同一个值，
 * 展开/回位都发生在右栏自身。用例逐条守住这套关系（几何行为见
 * `docs/rounds/2026-12-21-126-r52.md` 里的无头 Edge 三态实测：269 / 445 / 269 px）。
 *
 * ⚠️ 静态锁的是**机制**，不是像素：jsdom 没有排版，像素级由上面的浏览器实测负责。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(HERE, '../src/components/VDetailOverlay.vue'), 'utf8');

/** 取某个选择器那条规则的声明体（只取第一处，够用且不怕注释里的同名串） */
function ruleBody(selector: string): string {
  const i = SRC.indexOf(selector + ' {');
  assert.ok(i >= 0, `找不到规则 ${selector}`);
  return SRC.slice(i, SRC.indexOf('}', i));
}

test('折叠态：按钮压到封面下边缘 —— 封面高度与右栏最小高度同一个变量', () => {
  const hero = ruleBody('.vd-hero');
  const info = ruleBody('.vd-info');
  const poster = ruleBody('.vd-poster');
  assert.match(hero, /--vd-poster-h: 255px/, 'hero 上声明封面高度契约变量');
  assert.match(hero, /align-items: flex-start/, 'hero 不拉伸子项（封面不被拉长）');
  assert.match(info, /min-height: var\(--vd-poster-h\)/, '右栏最小高度 = 封面高度');
  assert.match(poster, /height: var\(--vd-poster-h\)/, '封面按同一变量定高');
  assert.doesNotMatch(poster, /align-self/, '封面不再靠 align-self 逃脱拉伸');
  assert.match(ruleBody('.vd-act'), /margin-top: auto/, '剩余高度全给按钮上方 ⇒ 下边缘贴封面底');
});

test('展开态：右栏可以长高 —— 右栏/hero 不限高、简介展开不裁剪', () => {
  assert.doesNotMatch(ruleBody('.vd-info'), /max-height|overflow:\s*hidden/, '右栏不得限高/裁切');
  assert.doesNotMatch(ruleBody('.vd-hero'), /max-height|overflow:\s*hidden/, 'hero 不得限高/裁切');
  const open = ruleBody('.vd-intro.open');
  assert.match(open, /overflow: visible/, '展开态不裁剪');
  assert.match(open, /-webkit-line-clamp: unset/, '展开态取消 3 行裁剪');
  assert.doesNotMatch(open, /max-height/, '展开态没有残余限高（否则撑不高，按钮钉在封面底）');
});

test('再折叠回位：收起时恢复滚动锚点并重测溢出', () => {
  assert.match(SRC, /introScrollAnchor = body\?\.scrollTop \?\? 0/, '展开前记住滚动位置');
  assert.match(SRC, /body\.scrollTop = Math\.min\(introScrollAnchor, body\.scrollHeight\)/, '收起后回到原位');
  assert.match(SRC, /introExpanded\.value = false;[\s\S]{0,220}measureIntro\(\)/, '收起后重测（按钮可再出现）');
});

test('窄屏单列：不吃「等高留白」（否则折叠态凭空多一截空）', () => {
  const i = SRC.lastIndexOf('@media (max-width: 760px) {'); // 文件里还有一处 `vd-eps` 的 760 断点，取最后一处
  assert.ok(i >= 0, '需要 760px 断点');
  const block = SRC.slice(i, SRC.indexOf('\n}', i));
  assert.match(block, /--vd-poster-h: 210px/, '单列时封面 140×210');
  assert.match(block, /\.vd-info \{ min-height: 0; \}/, '单列时右栏不再留白');
});
