/**
 * R60（用户点名 2026-12-22）**详情页按钮 / 关闭控件配色 / 换源控制行 / 目录面板** 的回归锁。
 *
 * 用户原话（要点）：
 *  · 「书籍详情页『继续阅读/开始阅读』『删除书籍』按钮调回之前高度，和影视详情页『播放』按钮同高」；
 *  · 「顶部工具/标题栏的 ✕ 按钮样式和其他按钮不同（hover 才有底色块）⇒ 统一」；
 *  · 「换源面板控制行换行了 ⇒ 调宽下拉，共一行」；
 *  · 「目录面板的 ✕ 被『↻ 更新目录』挤换行 ⇒ 更新目录挪到正倒序那行右侧，高度与筛选框一致」。
 *
 * 以及一处**服务端草稿态**的锁：RSS 新建源（未保存）也要能自动取文章页
 * （根因：`articleCandidates` 只在有 `sourceId` 时注入 ⇒ 存不保存结果不同）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '..');
const ROOT = path.resolve(WEB, '../..');
const read = (rel: string): string => fs.readFileSync(path.join(WEB, rel), 'utf8');

const THEME = read('src/styles/theme.css');
const READER = read('src/components/ReaderOverlay.vue');
const SWITCH = read('src/components/SourceSwitchDialog.vue');
const VDetail = read('src/components/VDetailOverlay.vue');

test('① 书籍详情页三个按钮与影视详情「播放」同档（都是 .btn = 32px，不再 mini）', () => {
  assert.match(READER, /<div class="det-actions">[\s\S]{0,400}class="btn primary"[\s\S]{0,300}class="btn"[\s\S]{0,300}class="btn"/, '详情页动作按钮必须是 .btn 档');
  assert.doesNotMatch(READER, /<div class="det-actions">[\s\S]{0,400}class="btn mini/, '不许再用 mini（22px）');
  // 影视详情「▶ 播放」是 `.btn primary`（同一档）；这条锁防止有人把其中一边改回 mini
  assert.match(VDetail, /<button class="btn primary" :disabled="!lines\.length"/, '影视详情播放按钮仍是 .btn 档');
});

test('② `.dlg-x` 默认就是实底色块 + 描边（hover 变蓝边），与 `.btn` 同一体系', () => {
  assert.match(THEME, /\.dlg-x \{[\s\S]{0,320}background: var\(--bg3\)/, '关闭按钮默认要有底色块');
  assert.match(THEME, /\.dlg-x \{[\s\S]{0,320}border: 1px solid var\(--line2\)/, '关闭按钮默认要有描边');
  assert.match(THEME, /\.dlg-x:hover \{[^}]*background: var\(--bg4\)[^}]*border-color: var\(--acc-dim\)/, 'hover 与 .btn 一致（蓝边）');
});

test('③ 换源控制行必须一行（不换行 + 分组下拉可压缩）', () => {
  assert.match(SWITCH, /\.sw-ctrl \{[^}]*flex-wrap: nowrap/, '控制行不许换行');
  assert.match(SWITCH, /\.sw-ctrl :deep\(\.sg-wrap\) \{[^}]*flex: 1 1/, '分组下拉要可压缩（长分组名走省略号）');
  assert.match(SWITCH, /\.sw-n \{[^}]*max-width:/, '源数下拉限宽，别把整行顶开');
});

test('④ 目录面板：更新目录移到「筛选 + 正倒序」行右侧，标题栏只剩 tab 与 ✕', () => {
  const head = READER.match(/<div class="rd-side-head">[\s\S]*?<\/div>\s*<!-- 目录 tab -->/);
  assert.ok(head, '没找到侧滑目录的标题栏');
  assert.doesNotMatch(head![0], /更新目录/, '标题栏里不该再有「↻ 更新目录」');
  assert.match(head![0], /class="dlg-x"[^>]*@click="sidePanel = false"/, '标题栏关闭统一 dlg-x');
  assert.match(READER, /<div class="rd-side-tools">[\s\S]{0,2000}class="btn sm rd-side-update"[\s\S]{0,600}更新目录/, '更新目录要在这一行');
  assert.match(READER, /\.rd-side-update \{ margin-left: auto;/, '靠右对齐');
  assert.match(READER, /class="btn sm rd-side-update"/, '高度用按钮档 2（26px ≈ 筛选框 26px）');
});

test('⑤ 服务端：草稿 RSS 源也能自动取文章页（临时源用完即删）', () => {
  const src = fs.readFileSync(path.join(ROOT, 'apps/server/src/routes/doctor/materials.ts'), 'utf8');
  assert.match(src, /if \(!b\.sourceId && target === 'article'\)/, '草稿 + 文章页要临时注册源');
  assert.match(src, /hub\.importSource\(raw, \{ id, state: \{ enabled: true \} \}\)/, '临时注册走 importSource（内存）');
  assert.match(src, /const sid = b\.sourceId \?\? tempId/, '后续链路统一用 sid');
  assert.match(src, /finally \{\s*\/\/[^\n]*\n\s*if \(tempId\) hub\.sources\.remove\(tempId\)/, '用完必须删掉，否则会出现在源列表里');
  assert.match(src, /articleCandidates: async[\s\S]{0,200}hub\.category\(sid!/, '候选要真的走引擎 category()');
});
