/**
 * 常驻浏览器会话的**纯逻辑回归锁**（不起浏览器，秒级）。
 *
 * 锁两件事：
 *  ① `sessionKeyOf`：源身份 → 会话键（无源身份必须落到 `anon`，否则登录态与匿名渲染会互相串）；
 *  ② `profileDirForKey`：`'src:<id>'` 必须仍落到 `<id>` 的**同一个 profile 目录** ——
 *     这是磁盘兼容性的硬约束（改了就等于让所有老用户重登一次）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { browserProfileDir, profileDirForKey, sessionKeyOf } from '../browser-session';

const SRC = readFileSync(join(process.cwd(), 'src/browser-session.ts'), 'utf8');

test('会话键：有源身份用 src:<id>，无源身份落 anon', () => {
  assert.equal(sessionKeyOf('abc'), 'src:abc');
  assert.equal(sessionKeyOf(''), 'anon');
  assert.equal(sessionKeyOf(undefined), 'anon');
  assert.equal(sessionKeyOf('   '), 'anon');
  // 空白要 trim 掉（否则 `src: abc` 与 `src:abc` 会被当成两个会话）
  assert.equal(sessionKeyOf(' abc '), 'src:abc');
});

test('会话键 → profile 目录：与既有磁盘 profile 保持同一个目录（不重登）', () => {
  assert.equal(profileDirForKey('src:abc'), browserProfileDir('abc'));
  assert.equal(profileDirForKey('anon'), browserProfileDir('anon'));
  // 以 `src:` 开头的**源号本身**不能被再切一刀（只切一层前缀）
  assert.equal(profileDirForKey('src:src:x'), browserProfileDir('src:x'));
});

test('profile 目录名做了字符白名单（分隔符 / 冒号不会逃出目录层级）', () => {
  assert.equal(browserProfileDir('a/b'), browserProfileDir('a_b'));
  assert.equal(browserProfileDir('a:b'), browserProfileDir('a_b'));
});

/* ---------------------------------- `#459` ----------------------------------
 * 两条硬约束在**源码层**锁住（真起浏览器只能证「能跑」，证不了「不会抢用户的 tab」）。
 * 用户原话（2026-10-14）：「长时间不加载，服务状态卡离线，一段时间后恢复在线」。
 */
test('#459 渲染走自己的 tab，不碰登录窗的 pageTargetId', () => {
  assert.match(SRC, /renderTargetId\?: string/, '必须有渲染专用 target 字段');
  // 渲染入口**不许**出现 `pickPageTarget(` 调用（它会把用户的 tab 认领走）
  const render = SRC.slice(SRC.indexOf('async function renderInSession'));
  assert.doesNotMatch(render, /await pickPageTarget\(/, 'renderInSession 不得复用/认领用户的 tab');
  assert.match(render, /createRenderTarget\(cdp, url\)/, '必须为渲染新建自己的 tab');
  assert.match(render, /await closeRenderTarget\(\);/, '渲染结束（含超时）必须关掉该 tab');
  // 认领已有标签时也要排除渲染 tab（否则登录窗会把渲染 tab 当自己的）
  assert.match(SRC, /t\.targetId !== s\.renderTargetId/, 'pickPageTarget 必须排除 renderTargetId');
  assert.match(SRC, /t\.targetId !== s\.renderTargetId && \/\^about:blank\$\/i/, 'closeBlankTabs 不得收走渲染 tab');
});

test('#459 渲染有调用方预算：到点返回空串并回落（不再挂 25s）', () => {
  assert.match(SRC, /const RENDER_BUDGET_MS = 8_000;/, '预算必须是显式常量（旧值 25s 无上限）');
  assert.doesNotMatch(SRC, /RENDER_TIMEOUT_MS/, '旧的 25s 渲染上限必须消失');
  assert.match(SRC, /timeoutMs\?: number;/, 'SessionRenderOptions 必须让调用方给时限');
  // 整个渲染（连 CDP 命令）都在 race 里 —— 否则卡在读 DOM 那一步照样超预算
  assert.match(SRC, /Promise\.race\(\[run\(\), guard\]\)/, '必须整段 race，而不是只给 waitForLoad 设时限');
  assert.match(SRC, /waitForLoad\(cdp, sid, Math\.max\(1000, deadline - Date\.now\(\)\)\)/, 'waitForLoad 受同一 deadline 约束');
  assert.match(SRC, /Math\.min\(opts\.delayMs, Math\.max\(0, deadline - Date\.now\(\)\)\)/, 'delayMs 也受预算约束');
});

/* ------------------------------ 2026-10-15 开窗失败 ------------------------------
 * 用户实测：「登录界面点【打开登录窗口】提示打开登录窗口失败，多次尝试可打开」。
 * 真因＝同一会话键上的 `acquire` 并发（登录窗与同键渲染会话共用一个 profile）⇒ 双双 spawn
 * 同一个 `--user-data-dir`，被 Chromium 的 profile 单例锁顶掉 ⇒ 调试端口 20s 不就绪。
 * 只能靠源码层锁（真起浏览器的测试只能证「能开」，证不了「并发不会两个进程抢 profile」）。
 */
test('开窗失败：同键 acquire 必须串行，且 spawn 失败要复查一次', () => {
  assert.match(SRC, /const acquireLocks = new Map<string, Promise<unknown>>\(\);/,
    '必须有按会话键的串行锁（否则并发 spawn 抢同一 profile）');
  // 真实实现搬进 acquireLocked，acquire 只剩串行壳
  assert.match(SRC, /async function acquireLocked\(key: string, opts: AcquireOptions = \{\}\)/,
    'acquire 必须只做串行 + 委托');
  const acquireFn = SRC.slice(SRC.indexOf('export async function acquire('), SRC.indexOf('async function acquireLocked('));
  assert.doesNotMatch(acquireFn, /spawnBrowser\(/, 'acquire 本身不得直接 spawn（必须走 acquireLocked）');
  assert.match(SRC, /const again = await getSession\(key\);\s*\n\s*if \(!again\) throw e;/,
    'spawn 失败必须复查一次会话（别人已拉起来就直接复用）');
});

