/**
 * **远程浏览器（方案 A 的 POC）** —— 用户 2026-12-07 要求：「Web 端根本解决源仓库/月見乃依」。
 *
 * ## 为什么需要它
 * Web 端（浏览器打开 127.0.0.1:3000）没有 Electron，嵌不了系统 WebView；跨域 iframe 又读不到 DOM、
 * 拦不到 `target="_blank"`。唯一能同时满足「点击可见 + SPA 正常 + 无 XSS 风险」的做法是：
 * **页面在服务端真 Chromium 里跑，前端只看画面、只发输入**。
 *
 * ## 实现（POC 边界）
 *  · 浏览器：`chrome-headless-shell`（本机渲染层已在用，见 `core/net/render.ts` 的 `findChromium`）；
 *  · 通道：CDP（`CdpClient`，与登录/过闸共用一套）；
 *  · 画面：`Page.captureScreenshot(jpeg)` 轮询（POC 用轮询，简单可靠；后续可换 `Page.startScreencast`）；
 *  · 输入：`Input.dispatchMouseEvent` / `dispatchKeyEvent` / `insertText`。
 *
 * ## 明确不做（POC 范围外）
 *  · 多标签、文件上传下载、剪贴板、右键菜单、IAB 的站点定制注入；
 *  · 会话长期保活（默认 5 分钟空闲回收，最多 3 个并发会话）。
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ChildProcess } from 'node:child_process';

import { findChromium } from '@yuedu/core';
import { CdpClient, profileDirForKey, sessionKeyOf, spawnBrowser } from './browser-session';

export interface RemoteSessionInfo {
  id: string;
  sourceId: string;
  url: string;
  width: number;
  height: number;
}

interface Session {
  info: RemoteSessionInfo;
  child: ChildProcess;
  cdp: CdpClient;
  sessionId: string;
  at: number;
}

const VIEW_W = 1280;
const VIEW_H = 800;
const IDLE_MS = 5 * 60_000;
const MAX_SESSIONS = 3;

const sessions = new Map<string, Session>();
let seq = 0;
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

/** 起一个远程会话（同源同地址复用；超过上限先回收最旧的） */
export async function openSession(sourceId: string, url: string): Promise<RemoteSessionInfo> {
  const exe = findRemoteBrowser();
  if (!exe) throw new Error('本机没有可用的完整 Chromium/Edge（headless-shell 不能用于远程浏览）');
  for (const [, s] of sessions) {
    if (s.info.sourceId === sourceId && s.info.url === url) {
      s.at = Date.now();
      return s.info;
    }
  }
  if (sessions.size >= MAX_SESSIONS) {
    const oldest = [...sessions.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) await closeSession(oldest[0]);
  }
  const key = sessionKeyOf(sourceId);
  const profileDir = profileDirForKey(key);
  // POC：profile 目录沿用该源的 partition（登录态/过闸结果可复用）
  /**
   * 本机若有 HTTP(S)_PROXY（开发/沙箱环境常见），Chromium **不读环境变量**，必须显式传
   * `--proxy-server`；否则同一条网卡在 Node fetch 里能通、浏览器里却是 `chrome-error`。
   */
  /**
   * 用户 2026-12-07：`yckceo` 在远程浏览器里 `chrome-error`。
   * 该主机对无头 UA 敏感 ⇒ 显式给一份桌面 Chrome UA（`spawnBrowser` 已带
   * `--disable-blink-features=AutomationControlled`，`navigator.webdriver` 也是 false）。
   */
  const UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const proxy = process.env.HTTPS_PROXY ?? process.env.HTTP_PROXY ?? '';
  const proxyArg = /^https?:\/\//i.test(proxy) ? [`--proxy-server=${proxy}`] : [];
  const { child, port, wsPath } = await spawnBrowser(exe, profileDir, {
    headless: true,
    extraArgs: [`--window-size=${VIEW_W},${VIEW_H}`, `--user-agent=${UA}`, ...proxyArg],
    startTimeoutMs: 20_000,
  });
  const cdp = await CdpClient.connect(`ws://127.0.0.1:${port}${wsPath}`, 10_000, 3);
  // 新开一个 page target（不复用浏览器默认页，避免与登录流程互踩）
  const created = await cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
  const attached = await cdp.send<{ sessionId: string }>('Target.attachToTarget', {
    targetId: created.targetId,
    flatten: true,
  });
  const sessionId = attached.sessionId;
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send(
    'Emulation.setDeviceMetricsOverride',
    { width: VIEW_W, height: VIEW_H, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  await cdp.send('Page.navigate', { url }, sessionId);
  await new Promise((r) => setTimeout(r, 1500));

  const id = `rb-${++seq}`;
  const info: RemoteSessionInfo = { id, sourceId, url, width: VIEW_W, height: VIEW_H };
  sessions.set(id, { info, child, cdp, sessionId, at: Date.now() });
  ensureReaper();
  return info;
}

/** 取一帧（JPEG base64）；顺带刷新活跃时间 */
export async function grabFrame(id: string): Promise<string> {
  const s = requireSession(id);
  s.at = Date.now();
  const r = await s.cdp.send<{ data?: string }>(
    'Page.captureScreenshot',
    { format: 'jpeg', quality: 62, fromSurface: true, captureBeyondViewport: false },
    s.sessionId,
  );
  return r.data ?? '';
}

export type RemoteInput =
  | { kind: 'click'; x: number; y: number; button?: 'left' | 'right' }
  | { kind: 'wheel'; x: number; y: number; dy: number }
  | { kind: 'text'; text: string }
  | { kind: 'key'; key: string; code?: string }
  | { kind: 'nav'; action: 'back' | 'forward' | 'reload' }
  | { kind: 'goto'; url: string };

/** 转发一个输入事件 */
export async function sendInput(id: string, ev: RemoteInput): Promise<void> {
  const s = requireSession(id);
  s.at = Date.now();
  const sid = s.sessionId;
  if (ev.kind === 'click') {
    const base = { x: ev.x, y: ev.y, button: ev.button ?? 'left', clickCount: 1 };
    await s.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...base }, sid);
    await s.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...base }, sid);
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
    const key = ev.key;
    await s.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: ev.code ?? key }, sid);
    await s.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: ev.code ?? key }, sid);
    return;
  }
  if (ev.kind === 'nav') {
    if (ev.action === 'reload') await s.cdp.send('Page.reload', {}, sid);
    else await s.cdp.send('Runtime.evaluate', { expression: `history.${ev.action}()` }, sid);
    return;
  }
  if (ev.kind === 'goto') {
    await s.cdp.send('Page.navigate', { url: ev.url }, sid);
  }
}

/** 当前地址（POC 用于工具栏显示；失败返回空串） */
export async function currentUrl(id: string): Promise<string> {
  const s = requireSession(id);
  try {
    const r = await s.cdp.send<{ result?: { value?: string } }>(
      'Runtime.evaluate',
      { expression: 'location.href', returnByValue: true },
      s.sessionId,
    );
    return String(r.result?.value ?? '');
  } catch {
    return '';
  }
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
