/**
 * R80（用户点名 2026-12-23）**导入源对话框的高度 / 滚动边界**回归锁。
 *
 * 用户原话：
 * 「源管理 → 导入源界面 → 📺 TVBox 站点源：仓库列表：列表增多时会撑高导入界面，
 *   主窗口出现垂直滚动条；修正：导入界面最大高度和书籍详情页总高度一致，仓库列表项增多时，
 *   只在列表区域出现竖直滚动条以显示仓库；而不是像现在，每多一个仓库，就撑高一点。」
 *
 * 几何只有一套（与书籍详情页 `ReaderOverlay` 的 `.se-mask` + `.se-panel` 对齐）：
 *   `.mask` 上下各 4vh + `.dlg` max-height 92vh = 100vh ⇒ 主窗口永远不出滚动条；
 *   `.dlg-body` 吃掉剩余高度（flex:1 + min-height:0），仓库列表 `.subs` 在内部 `overflow-y:auto`。
 *
 * ⚠️ 两条实测坑（写死在这里，别再踩）：
 *  ① `.dlg` 的高度**由内容撑、只受 max-height 封顶** ⇒ 面板必须 `flex: 1 1 auto`；
 *     写成 `flex: 1 1 0` 时 basis=0 会让面板塌成 0 高（真机：`.tvs`/`.subs` 的 clientHeight 都是 0，
 *     仓库列表整块不可见 —— 这个错已经犯过一次）。
 *  ② 只改 `.dlg` 不改 `.mask` 的 padding 时，6vh + 92vh > 100vh ⇒ 仍然出窗口滚动条。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '..');
const read = (rel: string): string => fs.readFileSync(path.join(WEB, rel), 'utf8');

const DIALOG = read('src/components/ImportSourcesDialog.vue');
const PANEL = read('src/components/TvboxSubscriptionsPanel.vue');
const READER = read('src/components/ReaderOverlay.vue');

test('① 导入对话框与书籍详情页同一套几何（4vh + 92vh = 100vh）', () => {
  // 书籍详情页的基准（改它就要同步改这里）
  assert.match(READER, /\.se-mask \{[\s\S]{0,200}padding: 4vh 16px;/, '书籍详情页的遮罩仍是 4vh');
  assert.match(READER, /\.se-panel \{[\s\S]{0,200}max-height: 92vh;/, '书籍详情页的面板仍是 92vh');

  assert.match(DIALOG, /\.mask \{[\s\S]{0,600}?padding: 4vh 16px;/, '导入对话框遮罩必须 4vh（6vh + 92vh 会超出视口）');
  assert.match(DIALOG, /\.dlg \{[^}]*max-height: 92vh;/, '对话框最大高度必须与书籍详情页一致（92vh）');
});

test('② 正文可收缩、面板不能塌：flex-basis 必须是 auto', () => {
  assert.match(
    DIALOG,
    /\.dlg-body \{[^}]*flex: 1 1 auto; min-height: 0; overflow: auto;/,
    '.dlg-body 必须在 92vh 内分配剩余高度（flex:1 + min-height:0），并兜其它 tab 的超长内容',
  );
  assert.match(
    DIALOG,
    /:deep\(\.tvs\) \{ flex: 1 1 auto; min-height: 0; \}/,
    'TVBox 面板要 flex:1 1 auto（写 0 会让面板高度塌成 0，列表整块不可见）',
  );
  assert.doesNotMatch(DIALOG, /:deep\(\.tvs\) \{ flex: 1 1 0;/, '禁止 flex-basis: 0（实测会塌）');
});

test('③ 仓库列表是唯一的滚动区（列表自身 overflow-y:auto）', () => {
  assert.match(PANEL, /\.tvs \{[^}]*min-height: 0;/, '.tvs 要能收缩（min-height:0）');
  assert.match(
    PANEL,
    /\.subs \{[\s\S]{0,400}?flex: 1 1 auto; min-height: 0; overflow-y: auto;/,
    '仓库列表必须自己滚（flex:1 + min-height:0 + overflow-y:auto），而不是撑高对话框',
  );
});
