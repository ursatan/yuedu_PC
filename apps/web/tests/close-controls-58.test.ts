/**
 * R58（用户点名）**关闭体系 + 按钮档位**的回归锁。
 *
 * 用户原话（要点）：
 *  · 「阅读界面→换源面板：底部『关闭』与顶部『X』功能重复 ⇒ 移除底部『关闭』按钮和横条，顶部 X 收敛到按钮 3 档」；
 *  · 「分组下拉 / 前 N 源下拉 / 重新搜索按钮：高度、字号也没有收敛；该行组件未垂直居中，有高有低」；
 *  · 「各界面/浮层的关闭功能，有的是『关闭』、有的是『✕/X』⇒ 全部统一成 ✕」。
 *
 * 五条（都可复算，不依赖浏览器）：
 *  ① 源码里**不再有**「关闭」文字按钮（唯一例外是注释/文档口径，不是按钮文案）；
 *  ② `.dlg-x` 是唯一的关闭控件样式，尺寸 = 按钮档 3（`--btn-h-3`）；
 *  ③ `.btn` 三档高度显式走 `--btn-h-3/2/1`（32 / 26 / 22），不再靠 padding 撑；
 *  ④ 换源面板没有底部关闭横条（`dlg-foot`），控制行的下拉与「重新搜索」都是 32 档（无 `.sm`）；
 *  ⑤ `.sg-wrap` 的默认 `margin-bottom` 在换源控制行里被归零（「有高有低」的直接原因）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '../src');
const THEME = fs.readFileSync(path.join(SRC, 'styles/theme.css'), 'utf8');
const SWITCH = fs.readFileSync(path.join(SRC, 'components/SourceSwitchDialog.vue'), 'utf8');

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : e.name.endsWith('.vue') ? [p] : [];
  });
}

test('① 全站契约：不再有「关闭」文字按钮（统一 ✕）', () => {
  const bad = walk(SRC)
    .map((f) => ({ f, t: fs.readFileSync(f, 'utf8') }))
    .filter(({ t }) => />关闭<\/button>/.test(t))
    .map(({ f }) => path.relative(SRC, f).replace(/\\/g, '/'));
  assert.deepEqual(bad, [], '这些文件还留着「关闭」文字按钮，必须换成 ✕（class="dlg-x"）');
});

test('② `.dlg-x` 在册且是按钮档 3（32px）', () => {
  assert.match(THEME, /\.dlg-x \{[\s\S]{0,200}width: var\(--btn-h-3\)[\s\S]{0,120}height: var\(--btn-h-3\)/, '.dlg-x 必须是 32×32（触控下限）');
  assert.match(THEME, /\.dlg-x:hover/, '.dlg-x 要有 hover 态');
});

test('③ `.btn` 三档高度显式收敛（32 / 26 / 22）', () => {
  assert.match(THEME, /\.btn \{[\s\S]{0,160}height: var\(--btn-h-3\)/, '.btn 必须是 32px 档');
  assert.match(THEME, /\.btn\.sm \{[^}]*height: var\(--btn-h-2\)/, '.btn.sm 必须是 26px 档');
  assert.match(THEME, /\.btn\.mini \{[^}]*height: var\(--btn-h-1\)/, '.btn.mini 必须是 22px 档');
  // 不许再靠竖向 padding 撑高度（那正是「有高有低」的来源）
  assert.doesNotMatch(THEME, /\.btn \{[^}]*padding: \d+px \d+px/, '.btn 不许再用「上下 padding」算高度');
});

test('④ 换源面板：无底部关闭横条；控制行控件都是 32 档', () => {
  assert.doesNotMatch(SWITCH, /dlg-foot/, '底部「关闭」横条与顶部 ✕ 重复，必须删掉');
  assert.match(SWITCH, /class="btn sw-n"/, '源数下拉走 32 档（不许 .sm）');
  assert.match(SWITCH, /class="btn"[\s\S]{0,120}⟳ 重新搜索/, '「重新搜索」走 32 档（不许 .sm）');
  assert.match(SWITCH, /class="dlg-x" type="button" aria-label="关闭"/, '顶部关闭统一 dlg-x');
});

test('⑤ 换源控制行里 `.sg-wrap` 的 margin 必须归零（行内有高有低的根因）', () => {
  assert.match(SWITCH, /\.sw-ctrl :deep\(\.sg-wrap\) \{ margin-bottom: 0;/, '分组下拉的外边距必须在控制行内被归零');
});
