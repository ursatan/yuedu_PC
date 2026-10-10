/**
 * `#354` 「登录页选线路 → 返回刷新分类」前端接线的回归锁。
 *
 * ## 为什么值得锁
 * 后端（引擎 `login` + `hub.login` 源变量回写 + `exploreUrl` 用新线路）链路已由
 * `engine-legado/login.test.ts` ⑭ 与 `facade/hub.test.ts` 的 `#354` 条覆盖。
 * 前端这最后一环是**接线**：`SourceLoginDialog` 动作成功后 `emit('changed')`，
 * 宿主（`DiscoverView`）必须**重算分类**（`disc.reloadCategories`）。
 *
 * 风险：`@changed` 曾经只绑 `refreshLoginPlan`（仅刷新登录标记）—— 用户按提示
 * 「返回刷新分类」时看到的还是旧线路的分类，而**界面不报错**，静默失效。
 * 本锁把这个接线钉住，防止有人改回去或新加视图时漏接。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

test('#354 DiscoverView：登录对话框 @changed 必须触发「重算分类」（不能只刷登录标记）', () => {
  const src = read('src/views/DiscoverView.vue');

  // ① @changed 绑定到专用处理器（而不是裸 refreshLoginPlan）
  assert.match(
    src,
    /<SourceLoginDialog[\s\S]*?@changed="onLoginChanged"/,
    '登录对话框的 @changed 必须绑 onLoginChanged（只绑 refreshLoginPlan ⇒ 选完线路分类不变）',
  );

  // ② onLoginChanged 体内同时做两件事：刷登录标记 + 重算分类
  const fn = src.match(/async function onLoginChanged[\s\S]*?\n\}/);
  assert.ok(fn, 'onLoginChanged 必须存在');
  assert.match(fn![0], /refreshLoginPlan\(\)/, '仍要刷新登录标记（原行为）');
  assert.match(
    fn![0],
    /reloadCategories\(kind\.value\)/,
    '必须调 disc.reloadCategories(kind) 重跑 exploreUrl 脚本 —— 这是「返回刷新分类」的实现',
  );
});

test('#354 SourceLoginDialog：按钮动作成功不得显示成「✅ 登录成功」', () => {
  const src = read('src/components/SourceLoginDialog.vue');
  // 只改源变量的按钮动作（无 cookie / 无登录头 / 无登录信息 + 本次带 action）
  // ⇒ 用源作者 toast 原话，而不是「✅ 登录成功」
  assert.match(src, /onlySourceVars/, '需要有「只改源变量」的判据');
  assert.match(
    src,
    /onlySourceVars[\s\S]*?said\.at\(-1\)[\s\S]*?✅ 登录成功/,
    '只改源变量时优先用 toast 原话，否则才显示「✅ 登录成功」',
  );
});
