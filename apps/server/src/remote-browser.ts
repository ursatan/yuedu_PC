/**
 * **远程浏览器（方案 A）** —— 用户 2026-12-07 要求：「Web 端根本解决源仓库/月見乃依」。
 *
 * ## 为什么需要它
 * Web 端（浏览器打开 127.0.0.1:3000）没有 Electron，嵌不了系统 WebView；跨域 iframe 又读不到 DOM、
 * 拦不到 `target="_blank"`。唯一能同时满足「点击可见 + SPA 正常 + 无 XSS 风险」的做法是：
 * **页面在服务端真 Chromium 里跑，前端只看画面、只发输入**。
 *
 * ## 实现
 *  · 浏览器：**完整** Chromium/Chrome/Edge（不能用 `chrome-headless-shell`，见 `findRemoteBrowser`）；
 *  · 通道：CDP（`CdpClient`）；**每标签一个 page target**（`Target.createTarget` + `attachToTarget`）；
 *  · 画面：`Page.captureScreenshot(jpeg)` 轮询（后续可换 `Page.startScreencast` 降 CPU）；
 *  · 输入：`dispatchMouseEvent` / `dispatchKeyEvent` / `insertText`
 *    （中文由前端隐藏输入框收 IME 组合结果后整段 `insertText`）。
 *
 * ## 边界
 *  · 一个会话最多 6 个标签；最多 3 个并发会话；5 分钟空闲回收；
 *  · 不做：文件上传下载、剪贴板、右键菜单、IAB 站点定制注入。
 */
import { existsSync } from 'node:fs';
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ChildProcess } from 'node:child_process';

import { findChromium } from '@yuedu/core';
import { CdpClient, profileDirForKey, sessionKeyOf, spawnBrowser } from './browser-session';

const VIEW_W = 1280;
const VIEW_H = 800;
const IDLE_MS = 5 * 60_000;
const MAX_SESSIONS = 3;
const MAX_TABS = 6;

/** 一个标签页（= 一个 CDP page target） */
export interface RemoteTab {
  id: string;
  url: string;
  title: string;
}

interface TabState extends RemoteTab {
  targetId: string;
  sessionId: string;
  /** 鼠标悬停到的链接（页面内 `mouseover` 上报，见 INJECT_JS） */
  hover?: string;
  /** screencast 推来的最新一帧（base64 jpeg）；没有时回落到一次性截图 */
  frame?: string;
  /** 帧序号（前端据此跳过重复绘制，省 CPU） */
  seq?: number;
}

export interface RemoteSessionInfo {
  id: string;
  sourceId: string;
  url: string;
  width: number;
  height: number;
  tabs: Array<RemoteTab & { active: boolean }>;
}

interface Session {
  id: string;
  sourceId: string;
  child: ChildProcess;
  cdp: CdpClient;
  tabs: TabState[];
  active: number;
  at: number;
  /** 画质档：hd = 1280×800 / q80；sd = 960×600 / q62（弱网/弱机用） */
  quality?: 'hd' | 'sd';
  /** 下载目录（`Browser.setDownloadBehavior` 指到这里） */
  downloadDir?: string;
  /** 页面弹出的文件选择框（CDP 拦截后暂存，等前端上传文件再回填） */
  fileChooser?: { backendNodeId: number; mode?: string };
  /** 页面里点击到的**站外/新窗口**链接：前端下一次取帧时据此同页打开（`Page.addScriptToEvaluateOnNewDocument` 上报） */
  pendingOpen?: string;
}

/** 数据目录（由 `setRemoteDataDir` 注入；缺省落到仓库根 `data`） */
let DATA_DIR_FOR_DOWNLOADS = process.env.YUEDU_DATA_DIR || join(process.cwd(), 'data');
export function setRemoteDataDir(dir: string): void {
  if (dir) DATA_DIR_FOR_DOWNLOADS = dir;
}

const sessions = new Map<string, Session>();
let seq = 0;
let tabSeq = 0;
let reaper: ReturnType<typeof setInterval> | undefined;

function ensureReaper(): void {
  if (reaper) return;
  reaper = setInterval(() => {
    const now = Date.now();
    for (const [id, s] of sessions) {
      if (now - s.at > IDLE_MS) void closeSession(id);
    }
    if (!sessions.size && reaper) {
      clearInterval(reaper);
      reaper = undefined;
    }
  }, 30_000);
}

/**
 * 选可执行文件：**必须是完整 Chromium/Chrome/Edge**，不能用 `chrome-headless-shell`。
 * 实测（2026-12-07）：`findChromium()` 优先返回 headless-shell，而 `spawnBrowser` 会追加
 * `--headless=new` —— shell 版不认这个开关，进程直接退出（报「未开启调试端口」）。
 */
function findRemoteBrowser(): string | null {
  const fromEnv = process.env.YUEDU_REMOTE_CHROMIUM;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  const candidates = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  ];
  for (const c of candidates) if (existsSync(c)) return c;
  const generic = findChromium();
  if (generic && !/headless[_-]?shell/i.test(generic)) return generic;
  return null;
}


/**
 * 页面内注入（每个新文档都跑）：
 *  · `mouseover` 上报当前悬停链接 ⇒ 前端状态栏显示（用户 2026-12-07 问「左下角地址能否拿到」）；
 *  · `click` 拦截**站外/新窗口**链接 ⇒ 上报给宿主，由宿主在同一个远程浏览器里打开
 *    （等价于桌面端的 `setWindowOpenHandler` 分流；跨域 iframe 做不到这件事，远程可以）。
 */
const INJECT_JS = `(function(){
  if (window.__yueduInjected) return; window.__yueduInjected = true;
  function report(fn, v){ try { fn && fn(String(v || '')); } catch (e) {} }
  document.addEventListener('mouseover', function(e){
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    report(window.yueduHover, a ? a.href : '');
  }, true);
  document.addEventListener('click', function(e){
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var blank = (a.target || '') === '_blank';
    var cross = false;
    try { cross = a.origin && a.origin !== location.origin; } catch (err) { cross = true; }
    if (blank || cross) { e.preventDefault(); report(window.yueduOpen, a.href); }
  }, true);
})();`;

/** 每个标签装一次 binding + 每次新文档注入脚本 */
async function installHooks(cdp: CdpClient, sid: string, tab: TabState, s: Session): Promise<void> {
  /**
   * 用户 2026-12-07：「screencast 降 CPU」。
   * 原来前端每 260ms 轮询一次 `Page.captureScreenshot`（每次都重新合成整页，CPU 明显）。
   * 改成 `Page.startScreencast`：浏览器**只在画面变化时**推帧，我们缓存最新一帧，
   * `/frame` 直接返回缓存（顺带 ack），CPU 从「定时合成」变成「变化才合成」。
   */
  await cdp
    .send('Page.startScreencast', { format: 'jpeg', quality: qualityOf(s.quality).q, maxWidth: qualityOf(s.quality).w, maxHeight: qualityOf(s.quality).h, everyNthFrame: 1 }, sid)
    .catch(() => undefined);
  cdp.subscribe('Page.screencastFrame', (params, sessionId) => {
    if (sessionId !== sid) return;
    const p = params as { data?: string; sessionId?: number };
    if (typeof p.data === 'string' && p.data) {
      tab.frame = p.data;
      tab.seq = (tab.seq ?? 0) + 1;
    }
    if (typeof p.sessionId === 'number') {
      void cdp.send('Page.screencastFrameAck', { sessionId: p.sessionId }, sid).catch(() => undefined);
    }
  });
  /**
   * 文件上传（用户 2026-12-07）：拦截 `input[type=file]` 的原生选择框，
   * 记录 backendNodeId；等前端把文件传到服务端临时目录后，用 `DOM.setFileInputFiles` 回填。
   */
  await cdp.send('DOM.enable', {}, sid).catch(() => undefined);
  await cdp.send('Page.setInterceptFileChooserDialog', { enabled: true }, sid).catch(() => undefined);
  cdp.subscribe('Page.fileChooserOpened', (params, sessionId) => {
    if (sessionId !== sid) return;
    const p = params as { backendNodeId?: number; mode?: string };
    if (typeof p.backendNodeId === 'number') s.fileChooser = { backendNodeId: p.backendNodeId, mode: p.mode };
  });
  await cdp.send('Runtime.addBinding', { name: 'yueduHover' }, sid).catch(() => undefined);
  await cdp.send('Runtime.addBinding', { name: 'yueduOpen' }, sid).catch(() => undefined);
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: INJECT_JS }, sid).catch(() => undefined);
  cdp.subscribe('Runtime.bindingCalled', (params, sessionId) => {
    if (sessionId !== sid) return;
    const p = params as { name?: string; payload?: string };
    const url = String(p.payload ?? '');
    if (p.name === 'yueduHover') tab.hover = url;
    else if (p.name === 'yueduOpen' && url) s.pendingOpen = url;
  });
}

/** 当前档位的渲染参数（视口 + jpeg 质量） */
function qualityOf(level?: 'hd' | 'sd'): { w: number; h: number; q: number } {
  return level === 'sd' ? { w: 960, h: 600, q: 62 } : { w: VIEW_W, h: VIEW_H, q: 80 };
}

/**
 * 切画质档（用户 2026-12-08「弱网降档」）：改视口 + 重启 screencast。
 * 视口变小时页面按 CSS 重排（不是缩放），文字仍然清晰，带宽降到 ~55%。
 */
export async function setQuality(id: string, level: 'hd' | 'sd'): Promise<void> {
  const s = requireSession(id);
  s.quality = level;
  const { w, h, q } = qualityOf(level);
  for (const t of s.tabs) {
    try {
      await s.cdp.send('Page.stopScreencast', {}, t.sessionId);
      await s.cdp.send(
        'Emulation.setDeviceMetricsOverride',
        { width: w, height: h, deviceScaleFactor: 1, mobile: false },
        t.sessionId,
      );
      await s.cdp.send('Page.startScreencast', { format: 'jpeg', quality: q, maxWidth: w, maxHeight: h, everyNthFrame: 1 }, t.sessionId);
      t.frame = undefined;
      t.seq = (t.seq ?? 0) + 1;
    } catch {
      /* 单标签失败不影响其它 */
    }
  }
  s.at = Date.now();
}

/** 开一个标签并接好域/视口 */
async function attachTab(cdp: CdpClient, url: string, s?: Session): Promise<TabState> {
  const created = await cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
  const attached = await cdp.send<{ sessionId: string }>('Target.attachToTarget', {
    targetId: created.targetId,
    flatten: true,
  });
  const sessionId = attached.sessionId;
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  const q0 = qualityOf(s?.quality);
  await cdp.send(
    'Emulation.setDeviceMetricsOverride',
    { width: q0.w, height: q0.h, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  const tab: TabState = { id: `t${++tabSeq}`, targetId: created.targetId, sessionId, url, title: '' };
  if (s) await installHooks(cdp, sessionId, tab, s);
  if (url && url !== 'about:blank') await cdp.send('Page.navigate', { url }, sessionId);
  return tab;
}

/** 同步某标签的地址与标题（失败保留旧值） */
async function syncTabMeta(s: Session, tab: TabState): Promise<void> {
  try {
    const r = await s.cdp.send<{ result?: { value?: unknown } }>(
      'Runtime.evaluate',
      { expression: '[location.href, document.title]', returnByValue: true },
      tab.sessionId,
    );
    const v = r.result?.value;
    if (Array.isArray(v)) {
      tab.url = String(v[0] ?? tab.url);
      tab.title = String(v[1] ?? tab.title);
    }
  } catch {
    /* 页面还在加载 */
  }
}

async function sessionInfo(s: Session, brief = false): Promise<RemoteSessionInfo> {
  if (!brief) for (const t of s.tabs) await syncTabMeta(s, t);
  return {
    id: s.id,
    sourceId: s.sourceId,
    url: s.tabs[s.active]?.url ?? '',
    width: VIEW_W,
    height: VIEW_H,
    tabs: s.tabs.map((t, i) => ({ id: t.id, url: t.url, title: t.title, active: i === s.active })),
  };
}

/** 起一个远程会话（同源同址复用；超过上限先回收最旧的） */
export async function openSession(sourceId: string, url: string): Promise<RemoteSessionInfo> {
  const exe = findRemoteBrowser();
  if (!exe) throw new Error('本机没有可用的完整 Chromium/Edge（headless-shell 不能用于远程浏览）');
  for (const [, s] of sessions) {
    if (s.sourceId === sourceId && s.tabs[s.active]?.url === url) {
      s.at = Date.now();
      return await sessionInfo(s);
    }
  }
  if (sessions.size >= MAX_SESSIONS) {
    const oldest = [...sessions.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) await closeSession(oldest[0]);
  }
  const profileDir = profileDirForKey(sessionKeyOf(sourceId));
  /**
   * 本机若有 HTTP(S)_PROXY（开发/沙箱环境常见），Chromium **不读环境变量**，必须显式传
   * `--proxy-server`；否则同一条网卡在 Node fetch 里能通、浏览器里却是 `chrome-error`。
   */
  const proxy = process.env.HTTPS_PROXY ?? process.env.HTTP_PROXY ?? '';
  const proxyArg = /^https?:\/\//i.test(proxy) ? [`--proxy-server=${proxy}`] : [];
  /**
   * 用户 2026-12-07：`yckceo` 在远程浏览器里 `chrome-error`。该主机对无头 UA 敏感 ⇒
   * 显式给桌面 Chrome UA（`spawnBrowser` 已带 `--disable-blink-features=AutomationControlled`）。
   */
  const UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const { child, port, wsPath } = await spawnBrowser(exe, profileDir, {
    headless: true,
    extraArgs: [`--window-size=${VIEW_W},${VIEW_H}`, `--user-agent=${UA}`, ...proxyArg],
    startTimeoutMs: 20_000,
  });
  const cdp = await CdpClient.connect(`ws://127.0.0.1:${port}${wsPath}`, 10_000, 3);
  const id = `rb-${++seq}`;
  /**
   * 用户 2026-12-08：「文件下载回传」。
   * 远程页面里点下载，文件落在**服务端**目录；前端通过 `/api/remote-browser/download` 取回。
   * `Browser.setDownloadBehavior` 是**浏览器级**命令（不带 sessionId）。
   */
  const downloadDir = join(DATA_DIR_FOR_DOWNLOADS, 'remote-download', id);
  await mkdir(downloadDir, { recursive: true }).catch(() => undefined);
  await cdp
    .send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDir, eventsEnabled: true })
    .catch(() => undefined);
  const s: Session = { id, sourceId, child, cdp, tabs: [], active: 0, at: Date.now(), downloadDir };
  const tab = await attachTab(cdp, url, s);
  s.tabs.push(tab);
  await new Promise((r) => setTimeout(r, 1500));
  sessions.set(id, s);
  ensureReaper();
  await syncTabMeta(s, tab);
  return await sessionInfo(s, true);
}

/** 标签列表（含每个标签的当前地址与标题） */
export async function listTabs(id: string): Promise<RemoteSessionInfo> {
  const s = requireSession(id);
  s.at = Date.now();
  return await sessionInfo(s);
}

/** 新建标签并切过去（超过上限抛错） */
export async function newTab(id: string, url?: string): Promise<RemoteSessionInfo> {
  const s = requireSession(id);
  s.at = Date.now();
  if (s.tabs.length >= MAX_TABS) throw new Error(`最多 ${MAX_TABS} 个标签`);
  const t = await attachTab(s.cdp, url && /^https?:\/\//i.test(url) ? url : 'about:blank', s);
  s.tabs.push(t);
  s.active = s.tabs.length - 1;
  await new Promise((r) => setTimeout(r, 800));
  await syncTabMeta(s, t);
  return await sessionInfo(s);
}

/** 关闭某标签（只剩一个时不允许；请直接关整个浏览器） */
export async function closeTab(id: string, tabId: string): Promise<RemoteSessionInfo> {
  const s = requireSession(id);
  s.at = Date.now();
  const i = s.tabs.findIndex((t) => t.id === tabId);
  if (i < 0) throw new Error('标签不存在');
  if (s.tabs.length <= 1) throw new Error('最后一个标签不能关（请关闭整个浏览器）');
  const [t] = s.tabs.splice(i, 1);
  try {
    await s.cdp.send('Page.stopScreencast', {}, t!.sessionId).catch(() => undefined);
    await s.cdp.send('Target.closeTarget', { targetId: t!.targetId });
  } catch {
    /* 已经关掉 */
  }
  if (s.active >= s.tabs.length) s.active = s.tabs.length - 1;
  else if (i < s.active) s.active -= 1;
  return await sessionInfo(s);
}

/** 切标签 */
export async function switchTab(id: string, tabId: string): Promise<RemoteSessionInfo> {
  const s = requireSession(id);
  s.at = Date.now();
  const i = s.tabs.findIndex((t) => t.id === tabId);
  if (i < 0) throw new Error('标签不存在');
  s.active = i;
  try {
    await s.cdp.send('Target.activateTarget', { targetId: s.tabs[i]!.targetId });
  } catch {
    /* 无头模式下可能不支持；切 active 已足够 */
  }
  return await sessionInfo(s);
}

/** 常用键 → Windows 虚拟键码（没有映射时退回 0，等价于「未知键」，浏览器自行推断） */
function virtualKeyOf(key: string, code?: string): number {
  const named: Record<string, number> = {
    Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46, ' ': 32,
    ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
    Home: 36, End: 35, PageUp: 33, PageDown: 34, Insert: 45, F5: 116,
  };
  if (named[key] != null) return named[key]!;
  if (/^F\d{1,2}$/.test(key)) return 111 + Number(key.slice(1));
  if (key.length === 1) {
    const upper = key.toUpperCase();
    const code2 = upper.charCodeAt(0);
    if (/[A-Z]/.test(upper)) return code2; // A-Z → 65-90
    if (/[0-9]/.test(upper)) return code2; // 0-9 → 48-57
    return code2; // 符号：与 US 布局一致
  }
  if (code && /^Key[A-Z]$/.test(code)) return code.charCodeAt(3);
  return 0;
}

function activeTab(id: string): { s: Session; tab: TabState } {
  const s = requireSession(id);
  const tab = s.tabs[s.active];
  if (!tab) throw new Error('远程会话没有活动标签');
  return { s, tab };
}

/** 取一帧（JPEG base64）；顺带刷新活跃时间，并把页面里的悬停/点击上报一起带回前端 */
export async function grabFrame(id: string): Promise<{
  jpeg: string;
  seq: number;
  hover: string;
  open: string;
  filePick: boolean;
}> {
  const { s, tab } = activeTab(id);
  s.at = Date.now();
  let jpeg = tab.frame ?? '';
  if (!jpeg) {
    // screencast 还没推过帧（刚建标签/静止页）⇒ 补一次一次性截图
    const r = await s.cdp.send<{ data?: string }>(
      'Page.captureScreenshot',
      { format: 'jpeg', quality: 62, fromSurface: true, captureBeyondViewport: false },
      tab.sessionId,
    );
    jpeg = r.data ?? '';
  }
  const open = s.pendingOpen ?? '';
  s.pendingOpen = undefined;
  return { jpeg, seq: tab.seq ?? 0, hover: tab.hover ?? '', open, filePick: !!s.fileChooser };
}

/**
 * **远程页面里的媒体直链**（`#973` 方案 B：远程画面静音 + 本机出声）。
 *
 * 为什么要它：Chromium 没有「音频流」接口（`startScreencast` 只有画面，DevTools 无音频域），
 * 真采音要虚拟声卡/ffmpeg + 音视频对齐 ⇒ 采用「画面走远程、声音走本机」：
 * 这里把当前页 `<video>/<audio>/<source>` 的地址与 `currentSrc` 抓出来，前端用本机播放器播。
 *
 * 语义边界：只覆盖**可嗅探的直链**（HLS/mp4/mp3）；WebAudio / 加密流拿不到 ⇒ 返回空数组，
 * 前端据此提示「本页音频不可提取」，而不是假装成功。
 */
export async function collectMedia(id: string): Promise<{ items: string[]; pageUrl: string }> {
  const { s, tab } = activeTab(id);
  const expr = [
    '(function(){',
    'var out=[];',
    'function push(u){u=String(u||"");if(!u)return;if(!/^https?:|^blob:/i.test(u))return;if(out.indexOf(u)<0)out.push(u);}',
    'var vs=document.querySelectorAll("video,audio");',
    'for(var i=0;i<vs.length;i++){var v=vs[i];push(v.currentSrc||v.src);}',
    'var ss=document.querySelectorAll("video source,audio source");',
    'for(var j=0;j<ss.length;j++){push(ss[j].src);}',
    'try{if(window.__yueduMedia&&window.__yueduMedia.length){for(var k=0;k<window.__yueduMedia.length;k++)push(window.__yueduMedia[k]);}}catch(e){}',
    'return JSON.stringify({u:location.href,items:out});',
    '})()',
  ].join('');
  const r = await s.cdp.send<{ result?: { value?: string } }>(
    'Runtime.evaluate',
    { expression: expr, returnByValue: true, awaitPromise: false },
    tab.sessionId,
  );
  try {
    const parsed = JSON.parse(String(r.result?.value ?? '{}')) as { u?: string; items?: string[] };
    const items = (parsed.items ?? []).filter((u) => /^https?:/i.test(u));
    return { items, pageUrl: String(parsed.u ?? tab.url ?? '') };
  } catch {
    return { items: [], pageUrl: tab.url ?? '' };
  }
}

export type RemoteInput =
  | { kind: 'click'; x: number; y: number; button?: 'left' | 'right' }
  | { kind: 'wheel'; x: number; y: number; dy: number }
  | { kind: 'text'; text: string }
  | { kind: 'key'; key: string; code?: string; modifiers?: number; text?: string }
  | { kind: 'nav'; action: 'back' | 'forward' | 'reload' }
  | { kind: 'goto'; url: string };

/** 转发一个输入事件（打到当前活动标签） */
export async function sendInput(id: string, ev: RemoteInput): Promise<void> {
  const { s, tab } = activeTab(id);
  s.at = Date.now();
  const sid = tab.sessionId;
  if (ev.kind === 'click') {
    const base = { x: ev.x, y: ev.y, button: ev.button ?? 'left', clickCount: 1 };
    /**
     * 用户 2026-12-07（Web 端实测「点击无效」）：只发 press/release 时，部分站点（依赖 pointer/mouseover
     * 前置状态）不认。补 mouseMoved 与 `buttons` 位，等价于真实指针移动后按下。
     */
    await s.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: ev.x, y: ev.y, button: 'none', buttons: 0 }, sid);
    await s.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...base, buttons: 1 }, sid);
    await s.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...base, buttons: 0 }, sid);
    return;
  }
  if (ev.kind === 'wheel') {
    await s.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: ev.x, y: ev.y, deltaX: 0, deltaY: ev.dy }, sid);
    return;
  }
  if (ev.kind === 'text') {
    await s.cdp.send('Input.insertText', { text: ev.text }, sid);
    return;
  }
  if (ev.kind === 'key') {
    /**
     * 用户 2026-12-07（Web 端实测：Backspace / Ctrl+A 无效）。
     * 原因：CDP 的 `dispatchKeyEvent` 只给 `key`+`code` 时，Chromium 对**非字符键**与快捷键
     * 需要 `windowsVirtualKeyCode` 才能形成真实按键（并需要 `modifiers` 表 Ctrl=2/Shift=8/Alt=1/Meta=4）。
     */
    const vk = virtualKeyOf(ev.key, ev.code);
    const params = {
      key: ev.key,
      code: ev.code ?? ev.key,
      windowsVirtualKeyCode: vk,
      nativeVirtualKeyCode: vk,
      ...(ev.modifiers ? { modifiers: ev.modifiers } : {}),
      ...(ev.text ? { text: ev.text, unmodifiedText: ev.text } : {}),
    };
    await s.cdp.send('Input.dispatchKeyEvent', { type: ev.text ? 'keyDown' : 'rawKeyDown', ...params }, sid);
    await s.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...params, ...(ev.text ? {} : {}) }, sid);
    return;
  }
  if (ev.kind === 'nav') {
    if (ev.action === 'reload') await s.cdp.send('Page.reload', {}, sid);
    else await s.cdp.send('Runtime.evaluate', { expression: `history.${ev.action}()` }, sid);
    return;
  }
  if (ev.kind === 'goto') {
    await s.cdp.send('Page.navigate', { url: ev.url }, sid);
    tab.url = ev.url;
  }
}

/** 当前地址（工具栏显示；失败返回空串） */
export async function currentUrl(id: string): Promise<string> {
  const { s, tab } = activeTab(id);
  await syncTabMeta(s, tab);
  return tab.url;
}

export async function closeSession(id: string): Promise<void> {
  const s = sessions.get(id);
  if (!s) return;
  sessions.delete(id);
  try {
    s.cdp.close();
  } catch {
    /* 已断开 */
  }
  try {
    s.child.kill();
  } catch {
    /* 已退出 */
  }
}

function requireSession(id: string): Session {
  const s = sessions.get(String(id ?? ''));
  if (!s) throw new Error('远程会话不存在或已结束（重新打开即可）');
  return s;
}

/** 服务退出时清理（避免留下孤儿 Chromium 进程） */
export function closeAllSessions(): void {
  for (const id of [...sessions.keys()]) void closeSession(id);
}

/** 诊断用：当前会话数（`/api/remote-browser/status`） */
export function remoteSessionCount(): number {
  return sessions.size;
}

/** 该源的 profile 目录里是否已有登录态（仅用于提示，不阻塞） */
export function profileExists(sourceId: string): boolean {
  try {
    return existsSync(join(profileDirForKey(sessionKeyOf(sourceId))));
  } catch {
    return false;
  }
}

/** 该会话已下载的文件（名字 + 大小），最近的在前 */
export async function listDownloads(id: string): Promise<Array<{ name: string; size: number }>> {
  const s = requireSession(id);
  const dir = s.downloadDir;
  if (!dir) return [];
  try {
    const names = await readdir(dir);
    const out: Array<{ name: string; size: number }> = [];
    for (const n of names) {
      if (n.endsWith('.crdownload')) continue; // 还在下
      const st = await stat(join(dir, n)).catch(() => null);
      if (st && st.isFile()) out.push({ name: n, size: st.size });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name)).slice(-20);
  } catch {
    return [];
  }
}

/** 下载文件的绝对路径（带越界校验：只允许该会话下载目录里的普通文件名） */
export function downloadPathOf(id: string, name: string): string {
  const s = requireSession(id);
  const dir = s.downloadDir;
  if (!dir) throw new Error('该会话没有下载目录');
  const safe = String(name || '').replace(/[\\/]/g, '');
  if (!safe) throw new Error('文件名无效');
  const full = join(dir, safe);
  if (!existsSync(full)) throw new Error('文件不存在（可能还在下载）');
  return full;
}

/** 读取页面当前选区文字（前端「复制」按钮用；空串表示没选） */
export async function getSelection(id: string): Promise<string> {
  const { s, tab } = activeTab(id);
  try {
    const r = await s.cdp.send<{ result?: { value?: string } }>(
      'Runtime.evaluate',
      { expression: 'String(window.getSelection ? window.getSelection().toString() : "")', returnByValue: true },
      tab.sessionId,
    );
    return String(r.result?.value ?? '');
  } catch {
    return '';
  }
}

/**
 * 回填上传文件：`name` + base64 内容 ⇒ 写临时文件 ⇒ `DOM.setFileInputFiles`。
 * 只接受页面**确实弹出过**文件选择框的会话（`fileChooser` 存在），避免任意写盘入口。
 */
export async function uploadFile(id: string, name: string, base64: string, tempDir: string): Promise<void> {
  const s = requireSession(id);
  const fc = s.fileChooser;
  if (!fc) throw new Error('页面当前没有待上传的文件框');
  const safe = String(name || 'upload.bin').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'upload.bin';
  const dir = join(tempDir, 'remote-upload');
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${Date.now()}-${safe}`);
  await writeFile(file, Buffer.from(base64, 'base64'));
  const tab = s.tabs[s.active]!;
  await s.cdp.send('DOM.setFileInputFiles', { files: [file], backendNodeId: fc.backendNodeId }, tab.sessionId);
  s.fileChooser = undefined;
  s.at = Date.now();
}
