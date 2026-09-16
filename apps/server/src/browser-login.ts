/**
 * 交互式登录窗口（人工/安全验证 → Cookie 自动回传）
 *
 * 为什么需要它：`loginUrl` 里 52 个源是**登录页链接**（还有 42 个脚本内部 `startBrowserAwait`），
 * 这些登录要么要人工输验证码，要么整页 JS 只有真浏览器跑得起来 —— 服务端渲染（headless
 * `--dump-dom`）只能取静态内容，cookie 也回不来。
 *
 * 做法（**零 npm 依赖**）：在本机拉起一只**有头 Chromium**（独立临时 profile，不碰用户日常浏览器），
 * 开 `--remote-debugging-port=0`，用 Node 内置 `WebSocket` 直连 **CDP**：
 *   1. `Target.createTarget` 打开登录页，交给用户人工完成登录/验证码；
 *   2. 用户点「完成并保存 Cookie」→ `Network.getAllCookies` 读回全部 cookie，
 *      按登录域名 + 站点域名过滤 → 写进该源的 CookieStore + 登录头；
 *   3. 关闭浏览器、清理临时 profile。
 *
 * ⚠️ 为什么不是页面内 iframe：跨站 iframe 读不到别人的 cookie（同源策略 + 现代浏览器分区），
 *    「内嵌式窗口」在浏览器里做不到；在本机开真窗口 + CDP 抓 cookie 是唯一能闭环的方案。
 *    桌面端（Electron）后续可换成应用内 `BrowserWindow`（同一套 harvest 逻辑可复用）。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findFullChromium, pickLoginCookies } from '@yuedu/core';

export interface LoginCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
}

interface LoginSession {
  sourceId: string;
  url: string;
  exe: string;
  port: number;
  wsUrl: string;
  profileDir: string;
  child: ChildProcess;
  startedAt: number;
}

const sessions = new Map<string, LoginSession>();

/** 极简 CDP 客户端（命令行/事件多路复用） */
class CdpClient {
  private ws: WebSocket;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener('message', (ev: MessageEvent) => {
      let msg: { id?: number; result?: unknown; error?: { message?: string } };
      try {
        msg = JSON.parse(String(ev.data)) as typeof msg;
      } catch {
        return;
      }
      if (msg.id == null) return; // 事件（无 id）忽略
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message ?? 'CDP error'));
      else p.resolve(msg.result);
    });
  }

  static async connect(wsUrl: string, timeoutMs = 8000): Promise<CdpClient> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('CDP 连接超时')), timeoutMs);
      ws.addEventListener('open', () => {
        clearTimeout(t);
        resolve();
      });
      ws.addEventListener('error', () => {
        clearTimeout(t);
        reject(new Error('CDP 连接失败'));
      });
    });
    return new CdpClient(ws);
  }

  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`CDP ${method} 超时`));
      }, 10_000);
      this.pending.set(id, {
        resolve: (v: unknown) => {
          clearTimeout(timer);
          resolve(v as T);
        },
        reject: (e: Error) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      const payload: Record<string, unknown> = { id, method, params };
      if (sessionId) payload['sessionId'] = sessionId;
      this.ws.send(JSON.stringify(payload));
    });
  }

  close(): void {
    try {
      this.ws.close();
    } catch {
      /* 已关闭 */
    }
  }
}

/** 等待 `DevToolsActivePort` 出现（Chromium 用 --remote-debugging-port=0 时把实际端口写这里） */
async function waitForDevToolsPort(profileDir: string, timeoutMs = 15_000): Promise<{ port: number; wsPath: string }> {
  const file = join(profileDir, 'DevToolsActivePort');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(file)) {
      try {
        const [portLine, pathLine] = readFileSync(file, 'utf-8').split(/\r?\n/);
        const port = Number(portLine);
        if (port > 0) return { port, wsPath: (pathLine ?? '').trim() || `/devtools/browser/` };
      } catch {
        /* 文件正在写，下一轮再读 */
      }
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('浏览器未在预期时间内开启调试端口');
}

/** 打开交互式登录窗口（同一源重复调用会先关掉旧窗口） */
export async function openLoginWindow(opts: {
  sourceId: string;
  url: string;
  /** 预置 cookie（可选，例如源里已导入过） */
  cookies?: Array<{ name: string; value: string; domain: string }>;
}): Promise<{ ok: true; url: string; exe: string; pid?: number } | { ok: false; error: string }> {
  const exe = findFullChromium();
  if (!exe) {
    return { ok: false, error: '未找到可用的完整浏览器（Chrome/Chromium/Edge）；可设 YUEDU_CHROMIUM_PATH_FULL 指定' };
  }
  const url = String(opts.url ?? '').trim();
  if (!/^https?:\/\//i.test(url)) {
    return { ok: false, error: '登录地址无效（需要 http/https 链接）' };
  }
  await closeLoginWindow(opts.sourceId);

  const profileDir = mkdtempSync(join(tmpdir(), 'yuedu-login-'));
  const args = [
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate,MediaRouter',
    '--new-window',
    url,
  ];
  let child: ChildProcess;
  try {
    child = spawn(exe, args, { stdio: 'ignore', windowsHide: false });
  } catch (e) {
    return { ok: false, error: `浏览器启动失败：${e instanceof Error ? e.message : String(e)}` };
  }

  try {
    const { port, wsPath } = await waitForDevToolsPort(profileDir);
    const wsUrl = `ws://127.0.0.1:${port}${wsPath}`;
    const session: LoginSession = {
      sourceId: opts.sourceId,
      url,
      exe,
      port,
      wsUrl,
      profileDir,
      child,
      startedAt: Date.now(),
    };
    sessions.set(opts.sourceId, session);
    // 预置 cookie：让「换账号」场景也能带上已有的会话（best-effort）
    if (opts.cookies?.length) {
      try {
        const cdp = await CdpClient.connect(wsUrl);
        await cdp.send('Network.setCookies', { cookies: opts.cookies });
        cdp.close();
      } catch {
        /* 预置失败不影响打开窗口 */
      }
    }
    return { ok: true, url, exe, ...(child.pid ? { pid: child.pid } : {}) };
  } catch (e) {
    try {
      child.kill();
    } catch {
      /* ignore */
    }
    try {
      rmSync(profileDir, { recursive: true, force: true });
    } catch {
      /* Windows 句柄占用忽略 */
    }
    return { ok: false, error: `浏览器调试端口未就绪：${e instanceof Error ? e.message : String(e)}` };
  }
}

/** 当前登录窗口状态（进程已退出视为已关闭） */
export function loginWindowStatus(sourceId: string): { open: boolean; url?: string; startedAt?: number } {
  const s = sessions.get(sourceId);
  if (!s) return { open: false };
  if (s.child.exitCode !== null || s.child.killed) {
    sessions.delete(sourceId);
    return { open: false };
  }
  return { open: true, url: s.url, startedAt: s.startedAt };
}

/**
 * 抓取窗口里的 cookie 并关闭窗口。
 * 过滤规则：域名后缀匹配（cookie.domain 去掉前导点后与 hosts 任一互为后缀）——
 * 登录域名常与内容域名不同（如 account.qq.com vs ac.qq.com），故允许传多个 hosts。
 */
export async function harvestLoginCookies(
  sourceId: string,
  hosts: string[],
): Promise<{ ok: true; cookies: LoginCookie[]; total: number } | { ok: false; error: string }> {
  const s = sessions.get(sourceId);
  if (!s) return { ok: false, error: '登录窗口未打开（或已关闭）' };
  const normalized = hosts.map((h) => String(h ?? '').trim().toLowerCase()).filter(Boolean);
  try {
    const cdp = await CdpClient.connect(s.wsUrl);
    let all: Array<Record<string, unknown>> = [];
    try {
      const r = await cdp.send<{ cookies?: Array<Record<string, unknown>> }>('Network.getAllCookies');
      all = r.cookies ?? [];
    } catch {
      // 浏览器级 fallback（部分版本 Network 域只在页面会话里可用）
      const targets = await cdp.send<{ targetInfos?: Array<{ targetId: string; type: string }> }>('Target.getTargets');
      const page = (targets.targetInfos ?? []).find((t) => t.type === 'page');
      if (page) {
        const att = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId: page.targetId, flatten: true });
        const r = await cdp.send<{ cookies?: Array<Record<string, unknown>> }>('Network.getAllCookies', {}, att.sessionId);
        all = r.cookies ?? [];
      }
    }
    cdp.close();
    // 域名筛选/同名去重是纯逻辑，放 core 便于单测（见 core/src/net/login-hosts.ts）
    const { picked } = pickLoginCookies(all, normalized);
    return { ok: true, cookies: picked, total: all.length };
  } catch (e) {
    return { ok: false, error: `读取 Cookie 失败：${e instanceof Error ? e.message : String(e)}` };
  } finally {
    await closeLoginWindow(sourceId);
  }
}

/** 关闭登录窗口并清理临时 profile */
export async function closeLoginWindow(sourceId: string): Promise<void> {
  const s = sessions.get(sourceId);
  if (!s) return;
  sessions.delete(sourceId);
  try {
    const cdp = await CdpClient.connect(s.wsUrl, 2000);
    await cdp.send('Browser.close');
    cdp.close();
  } catch {
    /* 连不上就直接杀进程 */
  }
  try {
    s.child.kill();
  } catch {
    /* ignore */
  }
  // 给 Chromium 一点时间释放 profile 句柄
  await new Promise((r) => setTimeout(r, 300));
  try {
    rmSync(s.profileDir, { recursive: true, force: true });
  } catch {
    /* Windows 句柄占用忽略（下次开机自动清理临时目录） */
  }
}

/** 进程退出钩子：避免留下孤儿浏览器 */
export function closeAllLoginWindows(): void {
  for (const id of [...sessions.keys()]) void closeLoginWindow(id);
}
