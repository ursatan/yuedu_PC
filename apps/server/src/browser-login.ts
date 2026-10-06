/**
 * 交互式登录窗口（人工/安全验证 → Cookie 自动回传）
 *
 * 为什么需要它：`loginUrl` 里 52 个源是**登录页链接**（还有 42 个脚本内部 `startBrowserAwait`），
 * 这些登录要么要人工输验证码，要么整页 JS 只有真浏览器跑得起来 —— 服务端渲染（headless
 * `--dump-dom`）只能取静态内容，cookie 也回不来。
 *
 * 做法（**零 npm 依赖**）：在本机拉起一只**有头 Chromium**（每个源一个**独立持久 profile**，
 * 不碰用户日常浏览器），开 `--remote-debugging-port=0`，用 Node 内置 `WebSocket` 直连 **CDP**：
 *   1. 用 CDP `Target.createTarget` 打开登录页，交给用户人工完成登录/验证码；
 *   2. 读 Cookie 走**页面会话**（`Network.enable` + `Network.getAllCookies`）→ 按登录域名 +
 *      站点域名过滤 → 写进该源的 CookieStore + 登录头；**harvest 只读、不关窗**；
 *   3. 关窗 = 销毁 Chromium 进程，但 **profile 留在磁盘**：重开即复用（登录态还在）、
 *      窗口已关也能用同一 profile 起无头实例补抓一次。
 *
 * ⚠️ 三条实测踩过的坑（都写在这里，别再踩）：
 *  a. **命令行 URL 打开页面不可靠**：`--new-window <url>` 之后 CDP 侧那个 page target 仍是
 *     `about:blank`（`document.readyState=complete`、body 空、cookie 恒 0）——页面**必须**用
 *     `Target.createTarget({url})` 打开。
 *  b. **browser target 上没有 Network 域**：`Network.getAllCookies` 直连 browser WS 会报
 *     `'Network.getAllCookies' wasn't found` → 必须 `Target.attachToTarget(flatten)` 拿 page 会话。
 *  c. **harvest 不许顺手关窗**：前端每 5s 轮询一次 harvest（防止“用户随手关窗丢 cookie”），
 *     旧实现 harvest 的 `finally` 里 `closeLoginWindow()` → 窗口开 5 秒就被关掉，
 *     用户根本来不及做完安全验证。**读写与生命周期必须解耦**（关窗只由显式动作触发）。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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
  wsPath: string;
  wsUrl: string;
  profileDir: string;
  /** 我们 spawn 的进程；**复用**上次 server 生命周期留下的浏览器时为 undefined */
  child?: ChildProcess;
  startedAt: number;
  /** 登录页所在的 tab（复用时不另开新 tab，直接 navigate） */
  pageTargetId?: string;
}

const sessions = new Map<string, LoginSession>();

/** 浏览器 profile 根目录（每个源一个子目录）；服务端启动时用 `setBrowserProfileRoot` 指向数据目录 */
let profileRoot = join(tmpdir(), 'yuedu-login-profiles');

export function setBrowserProfileRoot(dir: string): void {
  profileRoot = resolve(dir);
}

/** 源 → 其专属 profile 目录（持久：关窗/重启服务都不丢登录态） */
export function browserProfileDir(sourceId: string): string {
  const safe = String(sourceId ?? '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80) || 'source';
  return join(profileRoot, safe);
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** 极简 CDP 客户端（命令应答多路复用；事件忽略） */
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

/** 调试端口是否仍然活着（HTTP `/json/version` 探活；进程已退出则失败） */
async function cdpAlive(port: number, timeoutMs = 800): Promise<boolean> {
  if (!(port > 0)) return false;
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(timeoutMs) });
    return r.ok;
  } catch {
    return false;
  }
}

/**
 * 等待 `DevToolsActivePort` 出现（Chromium 用 `--remote-debugging-port=0` 时把实际端口写这里）。
 * 必须**同时探活**：文件可能是上一次运行留下的（陈旧端口）。
 */
async function waitForDevToolsPort(profileDir: string, timeoutMs = 20_000): Promise<{ port: number; wsPath: string }> {
  const file = join(profileDir, 'DevToolsActivePort');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(file)) {
      try {
        const [portLine, pathLine] = readFileSync(file, 'utf-8').split(/\r?\n/);
        const port = Number(portLine);
        if (port > 0 && (await cdpAlive(port))) {
          return { port, wsPath: (pathLine ?? '').trim() || '/devtools/browser/' };
        }
      } catch {
        /* 文件正在写，下一轮再读 */
      }
    }
    await sleep(250);
  }
  throw new Error('浏览器未在预期时间内开启调试端口');
}

/** 该 profile 是否已有**在跑的**浏览器实例（服务重启后靠它重新接管，不重开新窗口） */
async function readActivePort(profileDir: string): Promise<{ port: number; wsPath: string } | null> {
  const file = join(profileDir, 'DevToolsActivePort');
  if (!existsSync(file)) return null;
  try {
    const [portLine, pathLine] = readFileSync(file, 'utf-8').split(/\r?\n/);
    const port = Number(portLine);
    if (port > 0 && (await cdpAlive(port))) {
      return { port, wsPath: (pathLine ?? '').trim() || '/devtools/browser/' };
    }
  } catch {
    /* 读失败按“没有实例”处理 */
  }
  return null;
}

/** 取（必要时重建）某源的会话：优先内存记的、其次按 profile 里的活动端口**接管** */
async function ensureSession(sourceId: string): Promise<LoginSession | null> {
  const cur = sessions.get(sourceId);
  if (cur) {
    if (await cdpAlive(cur.port)) return cur;
    sessions.delete(sourceId);
  }
  const profileDir = browserProfileDir(sourceId);
  const act = await readActivePort(profileDir);
  if (!act) return null;
  const s: LoginSession = {
    sourceId,
    url: cur?.url ?? '',
    exe: findFullChromium() ?? '',
    port: act.port,
    wsPath: act.wsPath,
    wsUrl: `ws://127.0.0.1:${act.port}${act.wsPath}`,
    profileDir,
    startedAt: Date.now(),
    ...(cur?.pageTargetId ? { pageTargetId: cur.pageTargetId } : {}),
  };
  sessions.set(sourceId, s);
  return s;
}

/**
 * 打开前规整 profile：**关掉「恢复上次会话」**。
 *
 * 为什么必须做：我们关窗走 `Browser.close`（正常路径），但开发期重启/异常退出时可能是硬杀。
 * Chromium 一旦认为上次是异常退出，下次启动就会把**上次所有标签页恢复出来**
 * ——用户实测的「打开时会有历史窗口（多个标签页）」「关闭后仍会自动打开」就是它。
 * 做法是写 `Default/Preferences` 的两处（`profile.exit_type=Normal` + `session.restore_on_startup=5`
 * 即“新标签页”），再顺手删掉上次会话的标签记录（best-effort，被占用就跳过）。
 */
function prepareProfile(profileDir: string): void {
  const def = join(profileDir, 'Default');
  try {
    mkdirSync(def, { recursive: true });
  } catch {
    /* 已存在 */
  }
  const prefFile = join(def, 'Preferences');
  let pref: Record<string, unknown> = {};
  try {
    if (existsSync(prefFile)) pref = JSON.parse(readFileSync(prefFile, 'utf-8')) as Record<string, unknown>;
  } catch {
    pref = {};
  }
  pref['profile'] = { ...(pref['profile'] as Record<string, unknown> | undefined), exit_type: 'Normal', exited_cleanly: true };
  pref['session'] = { ...(pref['session'] as Record<string, unknown> | undefined), restore_on_startup: 5, startup_urls: [] };
  try {
    writeFileSync(prefFile, JSON.stringify(pref));
  } catch {
    /* 写不进就靠下面的命令行开关兜底 */
  }
  for (const rel of ['Current Session', 'Current Tabs', 'Last Session', 'Last Tabs']) {
    try {
      rmSync(join(def, rel), { force: true });
    } catch {
      /* 被占用忽略 */
    }
  }
  try {
    rmSync(join(def, 'Sessions'), { recursive: true, force: true });
  } catch {
    /* 被占用忽略 */
  }
}

/**
 * 拉起一只浏览器（有头=登录窗口；无头=只读 cookie）。
 * 页面统一由 CDP `Target.createTarget` 打开（见文件头 a 条），这里只开 `about:blank`。
 */
async function spawnBrowser(
  exe: string,
  profileDir: string,
  opts: { headless: boolean },
): Promise<{ child: ChildProcess; port: number; wsPath: string }> {
  prepareProfile(profileDir);
  const args = [
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    // 关掉「上次异常退出」气泡与自动恢复会话（配合 prepareProfile 里的 Preferences）
    '--disable-session-crashed-bubble',
    '--hide-crash-restore-bubble',
    '--disable-features=Translate,MediaRouter',
  ];
  if (opts.headless) args.push('--headless=new', '--disable-gpu');
  args.push('about:blank');
  const child = spawn(exe, args, { stdio: 'ignore', windowsHide: opts.headless });
  const { port, wsPath } = await waitForDevToolsPort(profileDir);
  return { child, port, wsPath };
}

/** target 是否还在（复用 tab 前确认，避免对着已关闭的 target 发命令） */
async function targetAlive(cdp: CdpClient, targetId: string): Promise<boolean> {
  try {
    const r = await cdp.send<{ targetInfos?: Array<{ targetId: string }> }>('Target.getTargets');
    return (r.targetInfos ?? []).some((t) => t.targetId === targetId);
  } catch {
    return false;
  }
}

/**
 * 挑一个页面 target 给本次用，优先级：
 *  ① 记着的 `pageTargetId`（还活着）；
 *  ② profile 里**已有的非 about:blank 标签** —— 服务重启后内存里的 `pageTargetId` 会丢，
 *     不认领已有标签就会「每点一次开一个」→ 用户实测的「打开时会有多个标签页」；
 *  ③ 都不行才新建（需要页面时直接用 `createUrl` 建，比先建 about:blank 再 navigate 可靠）。
 */
async function pickPageTarget(
  cdp: CdpClient,
  s: LoginSession,
  createUrl?: string,
): Promise<{ targetId: string; created: boolean }> {
  if (s.pageTargetId && (await targetAlive(cdp, s.pageTargetId))) {
    return { targetId: s.pageTargetId, created: false };
  }
  const r = await cdp.send<{ targetInfos?: Array<{ targetId: string; type: string; url: string }> }>('Target.getTargets');
  const existing = (r.targetInfos ?? []).find((t) => t.type === 'page' && !/^about:blank$/i.test(t.url));
  if (existing) {
    s.pageTargetId = existing.targetId;
    return { targetId: existing.targetId, created: false };
  }
  const c = await cdp.send<{ targetId: string }>('Target.createTarget', { url: createUrl ?? 'about:blank' });
  s.pageTargetId = c.targetId;
  return { targetId: c.targetId, created: true };
}

/**
 * 在**页面会话**里执行一段 CDP 命令（没有页面就建一个）。
 * 为什么必须有页面：本机 Chromium 的 browser target 上**没有 Network 域**（见文件头 b 条）。
 *
 * 回调第三个参数 = 这个 target 是不是**本次刚建的**（刚建说明它已经带了目标 URL，不必再 navigate）。
 */
async function withPageSession<T>(
  s: LoginSession,
  fn: (cdp: CdpClient, sessionId: string, created: boolean) => Promise<T>,
  opts: { createUrl?: string } = {},
): Promise<T> {
  const cdp = await CdpClient.connect(s.wsUrl);
  try {
    const { targetId, created } = await pickPageTarget(cdp, s, opts.createUrl);
    const att = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
    return await fn(cdp, att.sessionId, created);
  } finally {
    cdp.close();
  }
}

/**
 * 收掉多余的空标签（首次启动 Chromium 会自带一个 about:blank；留着会让用户困惑）。
 *
 * ★★ `#167` 收尾：**必须等到它真的从 target 列表里消失再返回**。
 *
 * CDP 的 `Target.closeTarget` 是**异步**的：命令返回 ≠ 标签已从 `Target.getTargets` 里消失。
 * 旧实现只管发一次关闭命令就返回，于是「`openLoginWindow` 已返回」这一刻，
 * 立刻去读标签的人（回归测试 `login-window.test.ts`、探针）会**偶尔**读到
 * `[登录页, about:blank]` 两个 —— 就是我们追了半天的「关窗重开后应仍是 1 个标签，
 * 实际 2 个」。实测（`scripts/_167-repro.mts`）：快路径下 open 一返回就读到 2 个，
 * +80ms 再读才变回 1 个 ⇒ 标签确实被关了，只是**关的动作还没在列表上生效**。
 *
 * 换句话说这不是「关不掉」，而是**返回时机早于收敛**。所以修法是把「发命令」升级成
 * 「**轮询到没有空标签为止**」——顺带修掉另一类真缺陷：单次 `getTargets` 恰好没赶上
 * 迟到启动的空标签时，旧实现会**永久**留下一个多出来的标签（用户报的「打开时会有多个标签页」）。
 */
async function closeBlankTabs(s: LoginSession): Promise<void> {
  const cdp = await CdpClient.connect(s.wsUrl);
  try {
    // 最多 10 轮 × 60ms ≈ 600ms（实测 1~2 轮就收敛）；轮空即返回，稳态零开销。
    for (let pass = 0; pass < 10; pass += 1) {
      const r = await cdp.send<{ targetInfos?: Array<{ targetId: string; type: string; url: string }> }>('Target.getTargets');
      const blanks = (r.targetInfos ?? []).filter(
        (t) => t.type === 'page' && t.targetId !== s.pageTargetId && /^about:blank$/i.test(t.url),
      );
      if (blanks.length === 0) return;
      for (const t of blanks) {
        try {
          await cdp.send('Target.closeTarget', { targetId: t.targetId });
        } catch {
          /* 关不掉无所谓 */
        }
      }
      await sleep(60);
    }
    console.warn('[yuedu] 登录窗口仍有未收掉的空白标签（已重试 10 轮）');
  } finally {
    cdp.close();
  }
}

/** 读回全部 cookie（页面会话级；`Network.enable` 后 `Network.getAllCookies`，再退 `Storage.getCookies`） */
async function readCookiesViaCdp(s: LoginSession): Promise<Array<Record<string, unknown>>> {
  return withPageSession(s, async (cdp, sid) => {
    try {
      await cdp.send('Network.enable', {}, sid);
    } catch {
      /* 部分版本不需要显式 enable */
    }
    try {
      const r = await cdp.send<{ cookies?: Array<Record<string, unknown>> }>('Network.getAllCookies', {}, sid);
      if (r.cookies?.length) return r.cookies;
    } catch {
      /* 退到 Storage 域 */
    }
    const s2 = await cdp.send<{ cookies?: Array<Record<string, unknown>> }>('Storage.getCookies', {}, sid);
    return s2.cookies ?? [];
  });
}

/** 在页面会话里预置 cookie（“换账号”场景带上已有会话；best-effort） */
async function setCookiesViaCdp(s: LoginSession, cookies: Array<Record<string, unknown>>): Promise<void> {
  await withPageSession(s, async (cdp, sid) => {
    await cdp.send('Network.setCookies', { cookies }, sid);
    try {
      await cdp.send('Page.reload', {}, sid);
    } catch {
      /* 刷新失败不影响已写入的 cookie */
    }
  });
}

/**
 * 关闭某会话的浏览器进程（profile 默认保留）。
 *
 * ⚠️ 必须**等进程真的退出**再谈“关完了”：先 `Browser.close`（优雅关停，Chromium 借此把
 * cookie DB 落盘），再等 exit；超时才 `kill()`。实测（本文件自带的端到端测试）：
 * `Browser.close()` 后立刻 `child.kill()` 会硬杀进程 → **持久 cookie 没写进磁盘 profile**，
 * 「关窗后仍能补读」直接失效（以为 profile 持久化了，其实什么都没留下）。
 */
async function killSession(s: LoginSession, opts: { keepProfile?: boolean } = {}): Promise<void> {
  const child = s.child;
  const exited = new Promise<void>((resolve) => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once('exit', () => resolve());
  });
  try {
    const cdp = await CdpClient.connect(s.wsUrl, 2000);
    await cdp.send('Browser.close');
    cdp.close();
  } catch {
    /* 连不上就直接杀进程 */
  }
  // 给浏览器时间做优雅退出（落盘 cookie/清理锁文件），不要在它写盘写到一半时开杀
  await Promise.race([exited, sleep(4000)]);
  if (child && child.exitCode === null && child.signalCode === null) {
    try {
      child.kill();
    } catch {
      /* ignore */
    }
    await Promise.race([exited, sleep(1500)]);
  }
  if (!opts.keepProfile) {
    await sleep(300);
    try {
      rmSync(s.profileDir, { recursive: true, force: true });
    } catch {
      /* Windows 句柄占用忽略（下次开机自动清理临时目录） */
    }
  }
}

/**
 * 打开交互式登录窗口。
 * 同一源重复调用：已有在跑的浏览器 → **复用**（导航到目标 URL / 把窗口拉到前台），不重开新进程。
 */
export async function openLoginWindow(opts: {
  sourceId: string;
  url: string;
  /** 预置 cookie（可选，例如源里已导入过） */
  cookies?: Array<{ name: string; value: string; domain: string }>;
  /** 无头启动（CI / 无显示环境 / 自动化测试用；默认 false = 有头窗口） */
  headless?: boolean;
}): Promise<{ ok: true; url: string; exe: string; pid?: number; reused: boolean } | { ok: false; error: string }> {
  const exe = findFullChromium();
  if (!exe) {
    return { ok: false, error: '未找到可用的完整浏览器（Chrome/Chromium/Edge）；可设 YUEDU_CHROMIUM_PATH_FULL 指定' };
  }
  const url = String(opts.url ?? '').trim();
  if (!/^https?:\/\//i.test(url)) {
    return { ok: false, error: '登录地址无效（需要 http/https 链接）' };
  }

  const profileDir = browserProfileDir(opts.sourceId);
  try {
    mkdirSync(profileDir, { recursive: true });
  } catch {
    /* 已存在 */
  }

  let s = await ensureSession(opts.sourceId);
  const reused = !!s;
  if (!s) {
    try {
      const l = await spawnBrowser(exe, profileDir, { headless: opts.headless === true });
      s = {
        sourceId: opts.sourceId,
        url,
        exe,
        port: l.port,
        wsPath: l.wsPath,
        wsUrl: `ws://127.0.0.1:${l.port}${l.wsPath}`,
        profileDir,
        child: l.child,
        startedAt: Date.now(),
      };
      sessions.set(opts.sourceId, s);
    } catch (e) {
      return { ok: false, error: `浏览器调试端口未就绪：${e instanceof Error ? e.message : String(e)}` };
    }
  }
  const session = s;
  session.url = url;

  try {
    // 导航登录页：
    //  · 没有可用 tab → **直接建带 URL 的 target**（最可靠，实测先建 about:blank 再 navigate 会静默不生效）
    //  · 已有 tab（复用/回到窗口）→ `Page.navigate`，并**检查 errorText**（navigate 失败是返回错误而不是抛错，
    //    不检查就会「接口说成功、页面其实没动」——正是用户看到的“窗口打开了但不是登录页”）
    await withPageSession(
      session,
      async (cdp, sid, created) => {
        if (created) return;
        const nav = await cdp.send<{ errorText?: string }>('Page.navigate', { url }, sid);
        if (nav.errorText) {
          console.warn(`[yuedu] 登录页导航被拒（${nav.errorText}），改为新开标签打开：${url}`);
          const c = await cdp.send<{ targetId: string }>('Target.createTarget', { url });
          session.pageTargetId = c.targetId;
          return;
        }
        try {
          await cdp.send('Page.bringToFront', {}, sid);
        } catch {
          /* 部分版本无此命令，忽略 */
        }
      },
      { createUrl: url },
    );
    // 首次启动 Chromium 会自带一个 about:blank 空标签，收掉（用户只该看到登录页）
    await closeBlankTabs(session).catch(() => undefined);
    if (opts.cookies?.length) {
      try {
        await setCookiesViaCdp(session, opts.cookies);
      } catch {
        /* 预置失败不影响打开窗口 */
      }
    }
    return { ok: true, url, exe, reused, ...(session.child?.pid ? { pid: session.child.pid } : {}) };
  } catch (e) {
    return { ok: false, error: `打开登录页失败：${e instanceof Error ? e.message : String(e)}` };
  }
}

/** 当前登录窗口状态（**按调试端口探活**判定，而不是 child.exitCode —— 复用的进程可能早已退出） */
export async function loginWindowStatus(
  sourceId: string,
): Promise<{ open: boolean; url?: string; startedAt?: number; hasProfile: boolean; profileDir: string }> {
  const profileDir = browserProfileDir(sourceId);
  const hasProfile = existsSync(join(profileDir, 'Default')) || existsSync(join(profileDir, 'DevToolsActivePort'));
  const s = await ensureSession(sourceId);
  if (!s) return { open: false, hasProfile, profileDir };
  return { open: true, url: s.url, startedAt: s.startedAt, hasProfile, profileDir };
}

/**
 * 抓取窗口里的 cookie。**默认不关窗**（关窗只由 `{close:true}` 或 DELETE 端点触发）。
 * 过滤规则：域名后缀匹配（登录域名常与内容域名不同，如 account.qq.com vs ac.qq.com，故允许传多个 hosts）。
 * 窗口已关时：用**同一 profile** 起一只无头实例读一次（只能拿到**持久 cookie**；
 * 会话级 cookie 随进程消失 —— 所以“窗口开着时周期 harvest”仍是主路径）。
 */
export async function harvestLoginCookies(
  sourceId: string,
  hosts: string[],
  opts: { close?: boolean } = {},
): Promise<
  | { ok: true; cookies: LoginCookie[]; total: number; fromProfile?: boolean }
  | { ok: false; error: string }
> {
  const normalized = hosts.map((h) => String(h ?? '').trim().toLowerCase()).filter(Boolean);
  let s = await ensureSession(sourceId);
  let temp: LoginSession | null = null;

  if (!s) {
    const exe = findFullChromium();
    if (!exe) return { ok: false, error: '未找到可用的完整浏览器（Chrome/Chromium/Edge）' };
    const profileDir = browserProfileDir(sourceId);
    if (!existsSync(profileDir)) {
      return { ok: false, error: '登录窗口未打开（或已关闭），且该源还没有浏览器登录数据 —— 请先点「打开登录窗口」完成登录' };
    }
    try {
      const l = await spawnBrowser(exe, profileDir, { headless: true });
      temp = {
        sourceId,
        url: '',
        exe,
        port: l.port,
        wsPath: l.wsPath,
        wsUrl: `ws://127.0.0.1:${l.port}${l.wsPath}`,
        profileDir,
        child: l.child,
        startedAt: Date.now(),
      };
      s = temp;
    } catch (e) {
      return { ok: false, error: `窗口已关闭；用该源的登录数据重开浏览器读 Cookie 失败：${e instanceof Error ? e.message : String(e)}` };
    }
  }

  const session = s;
  try {
    const all = await readCookiesViaCdp(session);
    // 域名筛选/同名去重是纯逻辑，放 core 便于单测（见 core/src/net/login-hosts.ts）
    const { picked } = pickLoginCookies(all, normalized);
    return { ok: true, cookies: picked, total: all.length, ...(temp ? { fromProfile: true } : {}) };
  } catch (e) {
    return { ok: false, error: `读取 Cookie 失败：${e instanceof Error ? e.message : String(e)}` };
  } finally {
    if (temp) await killSession(temp, { keepProfile: true });
    if (opts.close) await closeLoginWindow(sourceId);
  }
}

/** 关闭登录窗口（**保留 profile**：登录态与持久 cookie 都在磁盘上，重开即复用） */
export async function closeLoginWindow(sourceId: string): Promise<void> {
  const s = sessions.get(sourceId) ?? (await ensureSession(sourceId));
  if (!s) return;
  sessions.delete(sourceId);
  await killSession(s, { keepProfile: true });
}

/** 清除该源的浏览器登录数据（profile 目录整个删掉；下次要重新登录） */
export async function clearLoginBrowserData(sourceId: string): Promise<boolean> {
  await closeLoginWindow(sourceId);
  const dir = browserProfileDir(sourceId);
  if (!existsSync(dir)) return false;
  await sleep(400);
  try {
    rmSync(dir, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * 显式关闭所有登录窗口。
 *
 * ⚠️ **不要挂在进程退出钩子上**：用户很可能正在窗口里做安全验证（扫码/短信），
 * 开发期一次服务重启就把窗口收掉，等于把用户输入毁掉。profile 是持久的，
 * 重启后 `ensureSession` 会按 `DevToolsActivePort` **重新接管**同一只浏览器，窗口继续可用。
 */
export function closeAllLoginWindows(): void {
  for (const id of [...sessions.keys()]) void closeLoginWindow(id);
}
