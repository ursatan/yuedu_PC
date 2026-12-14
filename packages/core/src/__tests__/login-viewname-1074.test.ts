/**
 * `RowUi.viewName` → 行显示文案（`#1074`）。
 *
 * 用户实测：某自绘登录面板的源，登录对话框整版只剩内部键名（`aq_who` / `tog_head`），
 * 被报成「登录界面加载错误」。真因是 `viewName` 被当成「Android 视图类名」丢弃 ——
 * 它其实是**行上显示的文字**（Legado `RowUi.viewName`，字面量或 JS 表达式）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLoginField, parseLoginUiText } from '../login-model';

test('normalizeLoginField: viewName 的字面量写法去一层引号', () => {
  const a = normalizeLoginField({ name: 'aq_upd', type: 'button', action: 'upd()', viewName: '"⟳ 检查书源更新"' });
  assert.equal(a?.label, '⟳ 检查书源更新');
  const b = normalizeLoginField({ name: 'lu_login', type: 'button', action: 'go()', viewName: "'📖 起点网页登录'" });
  assert.equal(b?.label, '📖 起点网页登录');
});

test('normalizeLoginField: viewName 是 JS 表达式时不当文案（回退 name）', () => {
  const f = normalizeLoginField({ name: 'line0', type: 'button', action: 'sw(0)', viewName: 'LINE_label(0)' });
  assert.equal(f?.label, undefined, '表达式要源环境求值，归一阶段不猜');
});

test('normalizeLoginField: 普通文本 viewName 直接可用', () => {
  const f = normalizeLoginField({ name: 'aq_tip', type: 'label', viewName: '↓ 账号登录 ↓' });
  assert.equal(f?.label, '↓ 账号登录 ↓');
});

test('parseLoginUiText: 面板行带 label（名字只作存储键）', () => {
  const rows = parseLoginUiText(
    JSON.stringify([
      { name: 'aq_logout', type: 'button', action: 'aqLogout()', viewName: '"退出登录"' },
      { name: '注册码', type: 'text' },
    ]),
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0]?.label, '退出登录');
  assert.equal(rows[0]?.name, 'aq_logout', 'name 仍是存储/动作键');
  assert.equal(rows[1]?.label, undefined, '没给 viewName 的行走 name 兜底');
});
