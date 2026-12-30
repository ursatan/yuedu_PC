/**
 * 窗口/应用生命周期的**事件顺序契约**（R7 Task 1，事件桩）。
 *
 * ## 为什么需要
 * 桌面端有两个「顺序错了就出事」的时序，过去只靠人肉约定：
 *  ① **首次显示**：`ready-to-show` 之前不能 `show()`（否则用户看到一闪而过的白屏）；
 *     主窗以 `show:false` 创建，只有收到 `ready-to-show` 才显示；
 *  ② **退出**：`before-quit` 必须**先于** `will-quit` 置位 `quitting`。
 *     只在 `will-quit` 置位的话，中间「逐个关窗口」那一步看到的仍是 `quitting=false`
 *     ⇒ 被 `closeToTray` 拦下 ⇒ **点了退出却退不掉**（`main.js` 注释里的真实故障）。
 *
 * ## 做法（不启动真 Electron）
 * 用 `Module._load` 把 `electron` 换成**记录事件顺序的桩**，并让 `app.whenReady()`
 * **永不 resolve** —— 这样 `bootstrap()`（探测服务 / 拉服务进程 / 建托盘）根本不会跑，
 * 测试只驱动「建窗 + 显示 + 退出」这一小段确定性代码，全程离线、无子进程。
 * 建窗入口用主进程自己的 IPC handler（`yuedu:toggle-window`），与用户点托盘同一条路径。
 *
 * ⚠️ 证明边界：桩证明的是「我们的调用顺序与参数对」；`ready-to-show` 在真 Chromium 里
 *    何时发出、窗口有没有真的画出来，只有实机验证（与 `main-smoke.test.mjs` 同一口径）。
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/* =========================================================================
 * 事件桩：只实现 main.js 建窗/退出真正用到的面，并**记录顺序**
 * ========================================================================= */

/** @type {Array<{ev:string, detail?:string}>} */
const trace = [];
const pushes = [];

const makeEmitter = () => {
  const map = new Map();
  const api = {
    on(ev, fn) {
      if (!map.has(ev)) map.set(ev, []);
      map.get(ev).push(fn);
      return api;
    },
    once(ev, fn) {
      const wrapped = (...a) => {
        api.off(ev, wrapped);
        fn(...a);
      };
      return api.on(ev, wrapped);
    },
    off(ev, fn) {
      const arr = map.get(ev) || [];
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
      return api;
    },
    emit(ev, ...a) {
      for (const fn of [...(map.get(ev) || [])]) fn(...a);
    },
    listenerCount(ev) {
      return (map.get(ev) || []).length;
    },
  };
  return api;
};

class FakeWebContents {
  constructor(win) {
    this.win = win;
    this.em = makeEmitter();
  }
  on(...a) { this.em.on(...a); return this; }
  once(...a) { this.em.once(...a); return this; }
  off(...a) { this.em.off(...a); return this; }
  emit(...a) { this.em.emit(...a); }
  send(channel) { pushes.push(channel); }
  setWindowOpenHandler() {}
  setUserAgent() {}
  executeJavaScript() { return Promise.resolve('<html></html>'); }
  getURL() { return this.win.url || 'about:blank'; }
  isDestroyed() { return false; }
  reload() {}
  close() {}
  get session() { return {}; }
  get navigationHistory() { return null; }
}

class FakeBrowserWindow {
  constructor(opts = {}) {
    this.opts = opts;
    this.em = makeEmitter();
    this.webContents = new FakeWebContents(this);
    this.url = '';
    this.visible = !!opts.show;
    this.destroyed = false;
    this.title = '';
    ctx.windows.push(this);
  }
  loadURL(url) {
    this.url = url;
    // 真实 Electron 在首帧可绘制后发 ready-to-show（桩里用微任务模拟「异步」）
    queueMicrotask(() => {
      trace.push({ ev: 'ready-to-show', detail: this.url });
      this.em.emit('ready-to-show');
    });
    return Promise.resolve();
  }
  loadFile(p) {
    this.url = p;
    return Promise.resolve();
  }
  show() {
    trace.push({ ev: 'show' });
    this.visible = true;
    this.em.emit('show');
  }
  focus() {
    trace.push({ ev: 'focus' });
    this.em.emit('focus');
  }
  hide() {
    trace.push({ ev: 'hide' });
    this.visible = false;
    this.em.emit('hide');
  }
  isVisible() { return this.visible; }
  isMinimized() { return false; }
  isMaximized() { return false; }
  isDestroyed() { return this.destroyed; }
  isFullScreen() { return false; }
  setFullScreen() {}
  setTitle(t) { this.title = t; }
  setMinimumSize() {}
  setResizable() {}
  setAlwaysOnTop() {}
  setIgnoreMouseEvents() {}
  setBounds() {}
  getBounds() { return { x: 0, y: 0, width: 1280, height: 860 }; }
  getContentBounds() { return { x: 0, y: 0, width: 1280, height: 860 }; }
  maximize() {}
  unmaximize() {}
  restore() {}
  destroy() {
    this.destroyed = true;
    this.em.emit('closed');
  }
  on(...a) { this.em.on(...a); return this; }
  once(...a) { this.em.once(...a); return this; }
  emit(...a) { this.em.emit(...a); }
  static getAllWindows() { return []; }
}

function makeElectronStub(ctx) {
  const handlers = new Map();
  const appListeners = makeEmitter();
  const app = {
    isPackaged: false,
    whenReady: () => ctx.ready, // 永不 resolve：bootstrap 不跑
    on: (...a) => { appListeners.on(...a); return app; },
    once: (...a) => { appListeners.once(...a); return app; },
    emit(ev, ...a) {
      trace.push({ ev });
      appListeners.emit(ev, ...a);
    },
    quit() { this.emit('before-quit'); this.emit('will-quit'); },
    getPath: () => ctx.userData,
    getAppPath: () => ctx.repoRoot,
    getVersion: () => '1.0.0-test',
    requestSingleInstanceLock: () => true,
    getLoginItemSettings: () => ({ openAtLogin: false }),
    setLoginItemSettings() {},
    setAppUserModelId() {},
    // main.js 的退出清理会用到：桩里只记录
    releaseSingleInstanceLock() {},
  };

  const display = { id: 1, bounds: { x: 0, y: 0, width: 1280, height: 800 }, workArea: { x: 0, y: 0, width: 1280, height: 800 } };
  const electron = {
    app,
    BrowserWindow: FakeBrowserWindow,
    WebContentsView: class { constructor() { this.webContents = new FakeWebContents({}); } setBounds() {} },
    screen: {
      getDisplayMatching: () => display,
      getDisplayNearestPoint: () => display,
      getPrimaryDisplay: () => display,
    },
    powerMonitor: makeEmitter(),
    ipcMain: {
      handle: (ch, fn) => handlers.set(ch, fn),
      on: () => {},
    },
    session: { fromPartition: () => ({ cookies: { get: async () => [] } }) },
    shell: { openExternal() {} },
    Tray: class { setToolTip() {} setContextMenu() {} on() {} displayBalloon() {} destroy() {} },
    Menu: { buildFromTemplate: (template) => ({ template }) },
    nativeImage: { createFromPath: (p) => ({ __path: p }) },
    globalShortcut: { register: () => true, isRegistered: () => false, unregisterAll() {} },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showMessageBoxSync: () => 0 },
  };
  return { electron, handlers, app };
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r7-lifecycle-'));
const ctx = {
  ready: new Promise(() => {}),
  userData: path.join(tmp, 'userData'),
  repoRoot: path.resolve(import.meta.dirname, '..', '..', '..'),
  /** @type {any[]} 建出来的窗口（按创建顺序） */
  windows: [],
};

const { electron, handlers, app } = makeElectronStub(ctx);

const savedEnv = { ...process.env };
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return electron;
  // 不能真 spawn（会去拉起服务端）；桩掉并记录，断言里确认「建窗路径不会顺手拉服务」
  if (request === 'node:child_process') {
    return {
      spawn: (...args) => {
        trace.push({ ev: 'spawn', detail: String(args[0]) });
        return { pid: 1, on() {}, kill() {} };
      },
      spawnSync: () => ({ status: 0 }),
    };
  }
  return originalLoad.apply(this, arguments);
};

process.env.PORT = '39999';
process.env.YUEDU_DESKTOP_PREFS = path.join(tmp, 'desktop-prefs.json');
process.env.YUEDU_ALLOW_MULTI_INSTANCE = '1';
process.env.YUEDU_NO_SPLASH = '1';
process.env.YUEDU_SELFCHECK = path.join(tmp, 'selfcheck.json');
delete process.env.ELECTRON_RUN_AS_NODE;

// 只加载模块体（注册 IPC handler / app.on），不触发 bootstrap
require('../main.js');

after(() => {
  Module._load = originalLoad;
  Object.assign(process.env, savedEnv);
  for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 临时目录 */ }
});

const idx = (ev) => trace.findIndex((t) => t.ev === ev);
const countOf = (ev) => trace.filter((t) => t.ev === ev).length;

test('主进程注册了 toggle-window（建窗入口与托盘/快捷键同一条路径）', () => {
  assert.ok(handlers.has('yuedu:toggle-window'), '缺 yuedu:toggle-window：本测试无法驱动建窗');
  assert.ok(handlers.size >= 40, `IPC handler 注册数偏少（实际 ${handlers.size}）⇒ 模块体可能没跑完`);
});

test('首次显示：ready-to-show → show；show 之前不得显示（防白屏）', async () => {
  trace.length = 0;
  const r = await handlers.get('yuedu:toggle-window')(null, true);
  // loadURL 的 ready-to-show 是微任务，等它跑完
  await new Promise((res) => setTimeout(res, 20));

  assert.equal(r.ok, true);
  assert.equal(countOf('ready-to-show'), 1, '主窗创建后必须恰好收到一次 ready-to-show');
  assert.equal(countOf('show'), 1, '收到 ready-to-show 之后必须 show 一次');
  const iReady = idx('ready-to-show');
  const iShow = idx('show');
  assert.ok(iReady >= 0 && iShow > iReady, `顺序必须是 ready-to-show → show，实际 ${JSON.stringify(trace)}`);
  assert.equal(ctx.windows[0]?.opts?.show, false, '主窗必须以 show:false 创建（否则 ready-to-show 之前就露白屏）');
  // 建窗路径不允许顺手拉起服务进程（服务生命周期归 bootstrap）
  assert.equal(trace.some((t) => t.ev === 'spawn'), false, '建窗路径不允许顺手 spawn 服务进程');
});

test('再次唤起：show → focus（顺序固定，焦点不能先于显示）', async () => {
  trace.length = 0;
  const r = await handlers.get('yuedu:toggle-window')(null, true);
  assert.equal(r.ok, true);
  assert.deepEqual(trace.map((t) => t.ev), ['show', 'focus'], `唤起顺序必须是 show → focus，实际 ${JSON.stringify(trace)}`);
});

test('收起：hide 且不再 focus（收进托盘后不许抢焦点）', async () => {
  trace.length = 0;
  await handlers.get('yuedu:toggle-window')(null, false);
  assert.deepEqual(trace.map((t) => t.ev), ['hide'], `收起只应 hide，实际 ${JSON.stringify(trace)}`);
});

test('退出：before-quit → will-quit，且 before-quit 已放行窗口关闭', () => {
  trace.length = 0;
  // 与真实 Electron 一致：before-quit 先发，随后才轮到 will-quit
  app.emit('before-quit', { preventDefault() {} });
  app.emit('will-quit');
  assert.deepEqual(trace.map((t) => t.ev), ['before-quit', 'will-quit'], `退出顺序固定，实际 ${JSON.stringify(trace)}`);
});

test('before-quit 置位 quitting 后，close 不再被 closeToTray 拦下（退出退得掉）', () => {
  const win = ctx.windows[0];
  assert.ok(win, '本文件前面的用例必须已经建过主窗');
  // 上一条已发过 before-quit ⇒ quitting=true；此时关窗口必须放行
  const prevented = { value: false };
  win.emit('close', { preventDefault: () => { prevented.value = true; } });
  assert.equal(prevented.value, false, 'quitting 置位后仍拦截 close ⇒ 用户点「退出」只会收进托盘');
});
