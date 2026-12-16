/**
 * 桌面端 **IPC / preload 暴露面** 的清单契约（R7 Task 1）。
 *
 * ## 为什么需要（现状：靠人工约定）
 * `apps/desktop` 原有 96 条测试里，preload 只锁了「浮窗 / 歌词」那一小撮方法名；
 * `contextBridge.exposeInMainWorld` 的**完整键表**、主进程 `ipcMain.handle/on` 与
 * 渲染侧 `ipcRenderer.invoke/send` 的**双向差集**都没有清单 —— 少一个键、拼错一个通道名，
 * 单测仍全绿，用户侧只得到 `xxx is not a function` / 请求永远不返回。
 *
 * 本文件把三件事做成**可核对的数据**：
 *  1. 三份 preload（`preload.js` / `lyrics-preload.js` / `server-settings-preload.js`）
 *     暴露的世界名、每个键的类型、函数的形参个数、以及**每个方法实际发到的通道**；
 *  2. 主进程 `main.js` 的 `ipcMain.handle` / `ipcMain.on` / `webContents.send` 通道表；
 *  3. 双向差集：渲染侧 invoke ⊆ 主进程 handle、渲染侧 send ⊆ 主进程 on、
 *     主进程 send ⊆ 渲染侧订阅。三组差集必须为空（没有白名单，差一个就红）。
 *
 * ⚠️ preload 是**真执行**（vm + 假 electron），拿到的是运行期真实对象，不是读源码猜的；
 *    main.js 阻塞在 `app.whenReady()` 之前的模块体就会注册全部 handler，但本文件不启动
 *    主进程，只用**字面量通道名**做静态清单 —— 两侧交叉验证，任一侧漂移都会红。
 *
 * ⚠️ 证明边界：这里锁的是「名字与通道对得上」，不证明打包产物真的用了这份 preload；
 *    后者只能重新打包桌面端后实机验证（见 `packaging-files.test.mjs` 的注释）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..');

/**
 * 在假 electron 沙盒里**真执行** preload，返回它暴露的世界表与 IPC 调用记录。
 * @param {string} file preload 文件名（相对 apps/desktop）
 */
function loadPreload(file) {
  /** @type {Array<{kind:'invoke'|'send'|'on'|'off', ch:string, payload?:unknown}>} */
  const calls = [];
  const ipcRenderer = {
    on: (ch) => { calls.push({ kind: 'on', ch }); },
    off: (ch) => { calls.push({ kind: 'off', ch }); },
    send: (ch, payload) => { calls.push({ kind: 'send', ch, payload }); },
    invoke: (ch, payload) => {
      calls.push({ kind: 'invoke', ch, payload });
      return Promise.resolve({ ok: true });
    },
  };
  /** @type {Record<string, Record<string, unknown>>} */
  const worlds = {};
  const sandbox = {
    require: (name) => {
      if (name === 'electron') {
        return {
          contextBridge: {
            exposeInMainWorld: (key, value) => { worlds[key] = value; },
          },
          ipcRenderer,
        };
      }
      throw new Error(`unexpected require(${name})`);
    },
    console,
  };
  const src = fs.readFileSync(path.join(DESKTOP, file), 'utf8');
  vm.runInNewContext(src, sandbox, { filename: file });
  return { worlds, calls };
}

/**
 * 每个方法一行：`kind` = 发 IPC 的方式，`ch` = 通道，`arity` = 形参个数。
 * `args` 只在调用时需要长度匹配（`subscribe` 类方法要传一个回调）。
 */
const SAMPLE = [undefined, 'x', 3, { a: 1 }, () => {}];

/** `apps/desktop/preload.js` → `world.yuedu` */
const YUEDU_SURFACE = {
  isDesktop: { type: 'boolean', value: true },
  login: { kind: 'invoke', ch: 'yuedu:login', arity: 3 },
  ensureServer: { kind: 'invoke', ch: 'yuedu:ensure-server', arity: 0 },
  rendererReady: { kind: 'send', ch: 'yuedu:renderer-ready', arity: 0 },
  desktopStatus: { kind: 'invoke', ch: 'yuedu:desktop-status', arity: 0 },
  repairShortcuts: { kind: 'invoke', ch: 'yuedu:repair-shortcuts', arity: 0 },
  getDesktopPrefs: { kind: 'invoke', ch: 'yuedu:desktop-prefs-get', arity: 0 },
  setDesktopPrefs: { kind: 'invoke', ch: 'yuedu:desktop-prefs-set', arity: 1 },
  pickDataDir: { kind: 'invoke', ch: 'yuedu:desktop-pick-data-dir', arity: 0 },
  openLocalBook: { kind: 'invoke', ch: 'yuedu:open-local-book', arity: 0 },
  setFileAssoc: { kind: 'invoke', ch: 'yuedu:file-assoc-set', arity: 1 },
  setProtocolAssoc: { kind: 'invoke', ch: 'yuedu:protocol-assoc-set', arity: 1 },
  getProtocolAssoc: { kind: 'invoke', ch: 'yuedu:protocol-assoc-get', arity: 0 },
  setAutoLaunch: { kind: 'invoke', ch: 'yuedu:auto-launch-set', arity: 1 },
  toggleWindow: { kind: 'invoke', ch: 'yuedu:toggle-window', arity: 1 },
  toggleFullscreen: { kind: 'invoke', ch: 'yuedu:fullscreen', arity: 0 },
  getFloatState: { kind: 'invoke', ch: 'yuedu:float-get', arity: 0 },
  toggleFloat: { kind: 'invoke', ch: 'yuedu:float-open', arity: 1 },
  setFloatMode: { kind: 'invoke', ch: 'yuedu:float-mode', arity: 1 },
  closeFloat: { kind: 'invoke', ch: 'yuedu:float-close', arity: 0 },
  onFloatState: { kind: 'on', ch: 'yuedu:float-state', arity: 1 },
  floatReading: { kind: 'send', ch: 'yuedu:float-reading', arity: 1 },
  onFloatCommand: { kind: 'on', ch: 'yuedu:float-command', arity: 1 },
  lyricsState: { kind: 'send', ch: 'yuedu:lyrics-state', arity: 1 },
  onLyricsCommand: { kind: 'on', ch: 'yuedu:lyrics-command', arity: 1 },
  onLyricsEnabled: { kind: 'on', ch: 'yuedu:lyrics-enabled', arity: 1 },
  onOpenFiles: { kind: 'on', ch: 'yuedu:open-files', arity: 1 },
  onSchemeUrl: { kind: 'on', ch: 'yuedu:scheme-url', arity: 1 },
  onNavigate: { kind: 'on', ch: 'yuedu:navigate', arity: 1 },
  webviewOpen: { kind: 'invoke', ch: 'yuedu:webview-open', arity: 1 },
  webviewAttach: { kind: 'invoke', ch: 'yuedu:webview-attach', arity: 1 },
  webviewDetach: { kind: 'invoke', ch: 'yuedu:webview-detach', arity: 1 },
  webviewNav: { kind: 'invoke', ch: 'yuedu:webview-nav', arity: 1 },
  webviewExec: { kind: 'invoke', ch: 'yuedu:webview-exec', arity: 1 },
  webviewInject: { kind: 'invoke', ch: 'yuedu:webview-inject', arity: 1 },
  webviewStatus: { kind: 'invoke', ch: 'yuedu:webview-status', arity: 1 },
  webviewClose: { kind: 'invoke', ch: 'yuedu:webview-close', arity: 1 },
  webviewCookies: { kind: 'invoke', ch: 'yuedu:webview-cookies', arity: 1 },
  onWebviewEvent: { kind: 'on', ch: 'yuedu:webview-ev', arity: 1 },
  setInAppScope: { kind: 'invoke', ch: 'yuedu:inapp-scope', arity: 1 },
  onInAppOpen: { kind: 'on', ch: 'yuedu:inapp-open', arity: 1 },
};

/** `apps/desktop/lyrics-preload.js` → `world.yueduLyrics` */
const LYRICS_SURFACE = {
  onUpdate: { kind: 'on', ch: 'yuedu:float-update', arity: 1 },
  command: { kind: 'send', ch: 'yuedu:lyrics-command', arity: 1 },
  close: { kind: 'send', ch: 'yuedu:lyrics-close', arity: 0 },
  floatCommand: { kind: 'send', ch: 'yuedu:float-command', arity: 1 },
  hover: { kind: 'send', ch: 'yuedu:float-hover', arity: 1 },
  moveBy: { kind: 'send', ch: 'yuedu:float-move', arity: 2 },
  resizeBy: { kind: 'send', ch: 'yuedu:float-resize', arity: 3 },
  setPrefs: { kind: 'send', ch: 'yuedu:float-patch', arity: 1 },
  panel: { kind: 'send', ch: 'yuedu:float-panel', arity: 2 },
  focusable: { kind: 'send', ch: 'yuedu:float-focusable', arity: 1 },
  fitHeight: { kind: 'send', ch: 'yuedu:float-height', arity: 1 },
};

/** `apps/desktop/server-settings-preload.js` → `world.yueduShell` */
const SHELL_SURFACE = {
  get: { kind: 'invoke', ch: 'yuedu:shell-get', arity: 0 },
  restart: { kind: 'invoke', ch: 'yuedu:shell-restart', arity: 0 },
  setPort: { kind: 'invoke', ch: 'yuedu:shell-set-port', arity: 1 },
  pickDataDir: { kind: 'invoke', ch: 'yuedu:desktop-pick-data-dir', arity: 0 },
  setDataDir: { kind: 'invoke', ch: 'yuedu:shell-set-data-dir', arity: 1 },
  setAutoLaunch: { kind: 'invoke', ch: 'yuedu:shell-set-auto-launch', arity: 1 },
  setLogs: { kind: 'invoke', ch: 'yuedu:shell-set-logs', arity: 1 },
  openDataDir: { kind: 'invoke', ch: 'yuedu:shell-open-data-dir', arity: 0 },
  openLog: { kind: 'invoke', ch: 'yuedu:shell-open-log', arity: 0 },
  close: { kind: 'invoke', ch: 'yuedu:shell-settings-close', arity: 0 },
  audioStats: { kind: 'invoke', ch: 'yuedu:audio-stats', arity: 0 },
  audioPrune: { kind: 'invoke', ch: 'yuedu:audio-prune', arity: 0 },
  audioOrphans: { kind: 'invoke', ch: 'yuedu:audio-orphans', arity: 0 },
  audioPurgeOrphans: { kind: 'invoke', ch: 'yuedu:audio-purge-orphans', arity: 1 },
  audioSetQuota: { kind: 'invoke', ch: 'yuedu:audio-config', arity: 1 },
  audioClear: { kind: 'invoke', ch: 'yuedu:audio-clear', arity: 0 },
};

const PRELOADS = [
  { file: 'preload.js', world: 'yuedu', surface: YUEDU_SURFACE },
  { file: 'lyrics-preload.js', world: 'yueduLyrics', surface: LYRICS_SURFACE },
  { file: 'server-settings-preload.js', world: 'yueduShell', surface: SHELL_SURFACE },
];

/** 从 main.js 抽取字面量通道名（三组：handle / on / webContents.send） */
function mainChannels() {
  const src = fs.readFileSync(path.join(DESKTOP, 'main.js'), 'utf8');
  const pick = (re) => {
    const out = new Set();
    for (const m of src.matchAll(re)) out.add(m[1]);
    return [...out].sort();
  };
  return {
    handle: pick(/ipcMain\.handle\(\s*'([^']+)'/g),
    on: pick(/ipcMain\.on\(\s*'([^']+)'/g),
    send: pick(/webContents\.send\(\s*'([^']+)'/g),
  };
}

/** 某份 preload 里，渲染侧用到的通道 → 方式 */
function rendererChannels(surface) {
  const invoke = new Set();
  const send = new Set();
  const subscribe = new Set();
  for (const spec of Object.values(surface)) {
    if (spec.kind === 'invoke') invoke.add(spec.ch);
    else if (spec.kind === 'send') send.add(spec.ch);
    else if (spec.kind === 'on') subscribe.add(spec.ch);
  }
  return { invoke, send, subscribe };
}

const ALL = (() => {
  const invoke = new Set();
  const send = new Set();
  const subscribe = new Set();
  for (const p of PRELOADS) {
    const r = rendererChannels(p.surface);
    for (const ch of r.invoke) invoke.add(ch);
    for (const ch of r.send) send.add(ch);
    for (const ch of r.subscribe) subscribe.add(ch);
  }
  return { invoke, send, subscribe };
})();

const sorted = (set) => [...set].sort();

/* =========================================================================
 * ① preload 暴露面：键、类型、形参个数、实际通道
 * ========================================================================= */

for (const { file, world, surface } of PRELOADS) {
  test(`${file}：暴露世界只有 ${world}，键表与类型逐项锁定`, () => {
    const { worlds } = loadPreload(file);
    assert.deepEqual(Object.keys(worlds), [world], `${file} 只应 exposeInMainWorld('${world}')`);
    assert.deepEqual(
      Object.keys(worlds[world]).sort(),
      Object.keys(surface).sort(),
      `${file} 的 ${world} 键表漂移（少一个 = 前端 is not a function；多一个 = 暴露面失控）`,
    );
    for (const [key, spec] of Object.entries(surface)) {
      const value = worlds[world][key];
      if (spec.type === 'boolean') {
        assert.equal(value, spec.value, `${file}: ${key} 必须是 ${spec.value}`);
        continue;
      }
      assert.equal(typeof value, 'function', `${file}: ${key} 必须是函数`);
      assert.equal(value.length, spec.arity, `${file}: ${key} 的形参个数变了（调用方按 ${spec.arity} 个传参）`);
    }
  });

  test(`${file}：每个方法都发到清单里的那个通道（订阅类还要能退订）`, () => {
    const { worlds, calls } = loadPreload(file);
    const api = worlds[world];
    for (const [key, spec] of Object.entries(surface)) {
      if (spec.type === 'boolean') continue;
      const args = SAMPLE.slice(0, spec.arity);
      calls.length = 0;
      const ret = api[key](...args);
      const first = calls[0];
      assert.ok(first, `${file}: ${key} 没有发出任何 IPC`);
      assert.equal(first.kind, spec.kind === 'on' ? 'on' : spec.kind, `${file}: ${key} 的发送方式变了`);
      assert.equal(first.ch, spec.ch, `${file}: ${key} 的通道名漂移（实际 ${first.ch}）`);
      if (spec.kind === 'on') {
        assert.equal(typeof ret, 'function', `${file}: ${key} 必须返回退订函数（组件卸载要能干净退订）`);
        calls.length = 0;
        ret();
        assert.equal(calls[0]?.kind, 'off', `${file}: ${key} 的退订没有走 ipcRenderer.off`);
        assert.equal(calls[0]?.ch, spec.ch, `${file}: ${key} 的退订通道与订阅不一致`);
      }
    }
  });
}

/* =========================================================================
 * ② 主进程通道表（字面量清单；解析不到就红，防止「题面变了断言还绿」）
 * ========================================================================= */

test('main.js 的 IPC 通道清单可解析，且数量不发生静默漂移', () => {
  const { handle, on, send } = mainChannels();
  // 数量锁：改名/新增通道要同步改本文件（避免「解析规则失效 ⇒ 差集恒空 ⇒ 假绿」）
  assert.equal(handle.length, 43, `ipcMain.handle 通道数变了（实际 ${handle.length}）`);
  assert.equal(on.length, 13, `ipcMain.on 通道数变了（实际 ${on.length}）`);
  assert.equal(send.length, 10, `webContents.send 通道数变了（实际 ${send.length}）`);
  for (const ch of [...handle, ...on, ...send]) {
    assert.match(ch, /^yuedu:/, `通道名必须是 yuedu: 前缀（实际 ${ch}）`);
  }
});

/* =========================================================================
 * ③ 双向差集：必须为空
 * ========================================================================= */

test('渲染侧 invoke ⊆ 主进程 handle（发出去没人接 = Promise 永远不落地）', () => {
  const { handle } = mainChannels();
  const diff = sorted(ALL.invoke).filter((ch) => !handle.includes(ch));
  assert.deepEqual(diff, [], `这些 invoke 通道在 main.js 没有 handle：${diff.join(', ')}`);
});

test('渲染侧 send ⊆ 主进程 on（发出去没人收 = 用户操作静默无效）', () => {
  const { on } = mainChannels();
  const diff = sorted(ALL.send).filter((ch) => !on.includes(ch));
  assert.deepEqual(diff, [], `这些 send 通道在 main.js 没有 on：${diff.join(', ')}`);
});

test('主进程 send ⊆ 渲染侧订阅（推了没人听 = 界面永远不更新）', () => {
  const { send } = mainChannels();
  const diff = sorted(new Set(send)).filter((ch) => !ALL.subscribe.has(ch));
  assert.deepEqual(diff, [], `这些 send 通道没有渲染侧订阅：${diff.join(', ')}`);
});

test('主进程 handle/on 的每个通道都有渲染侧入口（反向差集，防止死通道）', () => {
  const { handle, on } = mainChannels();
  const deadHandle = handle.filter((ch) => !ALL.invoke.has(ch));
  const deadOn = on.filter((ch) => !ALL.send.has(ch));
  assert.deepEqual(deadHandle, [], `没有人 invoke 的 handle：${deadHandle.join(', ')}`);
  assert.deepEqual(deadOn, [], `没有人 send 的 on：${deadOn.join(', ')}`);
});
