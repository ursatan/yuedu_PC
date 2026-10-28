/**
 * `#482` **Web 端内嵌验证窗（服务端半边）**
 *
 * 用户口径（2026-10-17）：过 Cloudflare / 验证码**不要弹独立 Chrome**，要在 Web 端里弹页面。
 * 桌面端已有 `WebContentsView` 内嵌（`embedded-webview`），**Web 纯浏览器端没有**——
 * 直接 `<iframe>` 会被 CF 的 `X-Frame-Options` / `frame-ancestors` 拒掉（这也是为什么
 * 之前只能「弹一只独立 Chrome 给用户看」）。
 *
 * 通路：服务端那只**常驻会话浏览器**（`browser-session.ts`，与反爬重放同一只、同一份 profile）
 * 　├ 用 CDP `Page.startScreencast` 抓 JPEG 帧 → 经 SSE 推给前端 canvas（≈10fps）
 * 　├ 前端的鼠标/键盘 → `POST /api/verify/:id/input` → CDP `Input.*` 回灌
 * 　└ 轮询页面特征判「是否已清关」→ `phase` 变化推给前端 ⇒ 前端自动重试原请求
 *
 * ★ 为什么**不**用无头：实测（`#481`）L2 无头 shell **过不了 CF**（指纹被判机器人）。
 *   所以仍是**有头**完整 Chromium 以保住指纹，但用 `Browser.setWindowBounds` 把窗口
 *   移到屏幕外 ⇒ 用户全程看不到弹窗，只在 Web 端的浮层里看到同一只浏览器的画面。
 *
 * ★ 为什么用 SSE 而不是 WebSocket：仓库里没有 ws 依赖，且 SSE 与现有
 *   `/api/aggregate/search` 的流式聚合**同一套机制**（代理友好、零新依赖）；
 *   输入是低频事件，走普通 POST 即可（延迟无感）。
 */
import { randomUUID } from 'node:crypto';
import { findFullChromium, harvestHosts } from '@yuedu/core';
import {
  acquire,
  attachPageSession,
  closeBlankTabs,
  getSession,
  minimizeWindow,
  moveWindowOffscreen,
  sessionKeyOf,
  type BrowserSession,
} from './browser-session';
import { harvestLoginCookies } from './browser-login';
import type { CdpClient } from './browser-session';

export type VerifyPhase = 'starting' | 'challenge' | 'cleared' | 'failed' | 'closed';

export interface VerifySessionMeta {
  id: string;
  sourceId: string;
  url: string;
  phase: VerifyPhase;
  startedAt: number;
  /** 判到「已清关」的时刻（前端据此自动重试原请求） */
  clearedAt?: number;
  error?: string;
  /** 最近一帧的页面 CSS 尺寸（前端换算点击坐标用） */
  width: number;
  height: number;
  /** 浏览器窗口是否已被移到屏幕外（`offscreen:true` 时的实际结果） */
  offscreen: boolean;
  /** 最近一次推帧时刻（用于「还有没有人在线」的判据） */
  lastFrameAt?: number;
}

export type VerifyEvent =
  | { type: 'frame'; data: string; w: number; h: number }
  | { type: 'phase'; phase: VerifyPhase; url?: string; error?: string }
  | { type: 'closed' };

interface Live {
  meta: VerifySessionMeta;
  session: BrowserSession;
  cdp: CdpClient;
  targetId: string;
  cdpSession: string;
  unsub: Array<() => void>;
  subs: Set<(e: VerifyEvent) => void>;
  timer?: ReturnType<typeof setInterval>;
  /** screencast 是否正在跑（订阅者归零时停，省流量；有人订阅再起） */
  casting: boolean;
  /**
   * `#488` **boot 完成门**：前端在浏览器就绪前就会连帧流、点「刷新」/「填入」
   * （那时 `cdp` 还是 undefined）⇒ 老实现立刻返回 false，浮层上表现为
   * `VERIFY_NAV_FAILED` + 永远空白的画面。现在所有依赖 `cdp` 的操作都先等这扇门。
   */
  ready: Promise<void>;
  markReady: () => void;
  /** 是否已把「清关后」的浏览器 Cookie 收割回引擎（每会话只做一次） */
  harvested?: boolean;
  /** `#657` 连续 CDP 失败计数（-1 = 已判定浏览器死亡并收摊） */
  cdpFails?: number;
  /** 会话 id（`noteCdpResult` 收摊时用） */
  id: string;
}

const lives = new Map<string, Live>();
/** sourceId → 验证会话 id（同一源只开一个，避免多只浏览器互抢 profile） */
const bySource = new Map<string, string>();

/**
 * **类CB（2026-10-26）「过了验证但引擎还是 403/challenge」的收口点**。
 *
 * 用户实测（Aff / `asianfanfics.com`）：浮层显示「站点安全验证：已通过验证，正在重试刚才的请求…」
 * 然后**又回到验证页**，无限循环，同时服务端堆了 8 条 `/api/verify/:id/stream` 永不关闭。
 *
 * 真因不是判据错，而是**过了验证之后什么也没做**：浏览器（与登录窗同一 profile）里已经有了
 * 放行 Cookie，但引擎的源 CookieStore 还是空的 ⇒ 重试原请求又被挑战 ⇒ 又开验证 ⇒ 死循环。
 * 登录链路早有 `harvestLoginCookies`，验证链路从来没调过 —— 这里补上。
 *
 * 解耦方式：verification 不认识 hub，只把收割结果交给注入的 sink（index.ts 注册）。
 */
let cookieSink: ((sourceId: string, map: Record<string, string>) => void) | null = null;
export function setVerifyCookieSink(fn: (sourceId: string, map: Record<string, string>) => void): void {
  cookieSink = fn;
}

/**
 * `#658` **过闸那只浏览器的 UA** 也要收割（不只是 Cookie）。
 *
 * Cloudflare 的 `cf_clearance` **与 UA 绑定**：验证窗里用桌面 Chrome 过的闸，若引擎随后用
 * 源 header 里的移动 UA 去请求，clearance 直接作废 ⇒ 403 ⇒ 又被判「需要人工」再弹一次窗。
 * 实测 138阅读网就是这样死循环（jar 里 `cf_clearance` 明明存在、正文仍 403）。
 */
let uaSink: ((sourceId: string, ua: string) => void) | null = null;
export function setVerifyUaSink(fn: (sourceId: string, ua: string) => void): void {
  uaSink = fn;
}

/** 读活动页面的 UA（失败返回空串：宁可不改，也不要写进一个假 UA） */
async function readSessionUa(live: Live): Promise<string> {
  if (!live.cdp) return '';
  try {
    const r = await live.cdp.send<{ result?: { value?: unknown } }>(
      'Runtime.evaluate',
      { expression: 'navigator.userAgent', returnByValue: true },
      live.cdpSession,
    );
    const ua = typeof r.result?.value === 'string' ? r.result.value : '';
    return ua.trim();
  } catch {
    return '';
  }
}

/** 清关后收割一次 Cookie 回引擎（失败只留痕，不影响浮层） */
async function harvestAfterCleared(live: Live): Promise<void> {
  if (live.harvested || !cookieSink) return;
  live.harvested = true;
  try {
    const hosts = harvestHosts([live.meta.url]);
    const h = await harvestLoginCookies(live.meta.sourceId, hosts);
    if (!h.ok) {
      console.warn(`[verify] 清关后收割 Cookie 失败：${h.error}`);
      return;
    }
    const map: Record<string, string> = {};
    for (const c of h.cookies) map[c.name] = c.value;
    const n = Object.keys(map).length;
    /**
     * `#658` UA 与 Cookie 一起收割（顺序：先 UA 后 Cookie，保证下一次请求两者一致）。
     * 没有 UA 就不写 —— 让引擎继续用源 header 的 UA（宁可 403 也不要假装成别的浏览器）。
     */
    const ua = await readSessionUa(live);
    if (ua && uaSink) {
      uaSink(live.meta.sourceId, ua);
      console.log(`[verify] 清关 ⇒ 已收割会话 UA 回引擎（${ua.slice(0, 60)}…）`);
    }
    if (n) {
      cookieSink(live.meta.sourceId, map);
      console.log(`[verify] 清关 ⇒ 已收割 ${n} 个 Cookie 回引擎（${hosts.join(',')}）`);
    } else {
      console.log(`[verify] 清关但浏览器里没有匹配 ${hosts.join(',')} 的 Cookie（引擎侧可能仍被挑战）`);
    }
  } catch (e) {
    console.warn(`[verify] 清关后收割异常：${e instanceof Error ? e.message : String(e)}`);
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * CF / 常见人机验证页的特征词。
 * ★ 与 `index.ts` 里 antibotReplay 的判据**同源**（同一份正则语义），但那个判定发生在
 *   一次性渲染结果上，这个是**轮询活页面**，所以单独留一份并注明：改一处要改两处 ⇒
 *   判据短且稳定，不做花活（新增特征词请同步两处）。
 */
const CHALLENGE_RE =
  /just a moment|cf_chl|challenge-platform|cf-browser-verification|attention required|checking your browser|verify you are human|are you a robot|enable javascript and cookies to continue/i;

/** 页面探针：一次 `Runtime.evaluate` 拿回「是不是挑战页 + 页面规模 + 当前地址」 */
const PROBE_EXPR = `JSON.stringify({
  href: String(location.href),
  len: document.documentElement ? document.documentElement.outerHTML.length : 0,
  head: document.documentElement ? document.documentElement.outerHTML.slice(0, 3000) : '',
  title: String(document.title || '')
})`;

function broadcast(live: Live, e: VerifyEvent): void {
  for (const cb of live.subs) {
    try {
      cb(e);
    } catch {
      /* 单个订阅者挂了不影响别人 */
    }
  }
}

function setPhase(live: Live, phase: VerifyPhase, extra: { error?: string; url?: string } = {}): void {
  if (live.meta.phase === phase && !extra.error) return;
  live.meta.phase = phase;
  if (phase === 'cleared') {
    live.meta.clearedAt = Date.now();
    // 类CB：清关那一刻就把浏览器 Cookie 收割回引擎（前端随后会重试原请求）
    void harvestAfterCleared(live);
  }
  if (extra.error) live.meta.error = extra.error;
  if (extra.url) live.meta.url = extra.url;
  broadcast(live, { type: 'phase', phase, ...(extra.error ? { error: extra.error } : {}), ...(extra.url ? { url: extra.url } : {}) });
}

/**
 * `#657` **僵尸会话检测**：CDP 连续超时 ⇒ 判浏览器已死，**立刻结束会话并给明确原因**。
 *
 * ## 事故（用户实测 Aff）
 * 日志一整串都是「每个操作各卡 9~10s 然后失败」：
 *   `[verify] startScreencast 失败：CDP Page.startScreencast 超时`
 *   `[verify] 导航失败（…/login）：CDP Page.navigate 超时`
 *   `[yuedu] 浏览器会话仍有未收掉的空白标签（已重试 10 轮）`
 * 原因：`CdpClient.send` 的超时是 10s，浏览器一旦卡死（zombie），会话**仍然活着**
 * ⇒ 用户点一次卡 10s、再点再卡 10s，浮层最后报 `VERIFY_NAV_FAILED`「验证会话已结束或
 * 浏览器不可用」，而真正该做的是**把这只浏览器扔掉重开**。
 *
 * 修法：连续 3 次 CDP 失败即收摊（`-1` = 已判定死亡）。用户下一次点开就是一只新浏览器，
 * 不用再白等两轮 10s。
 *
 * `#660` **判据只认「主动命令」**（`Page.navigate` / `Page.startScreencast`）：
 * 探针心跳（`Runtime.evaluate`）与输入回灌（`Input.*`）在「页面正在导航」时超时是**正常现象**，
 * 把它们算进去会在一片正常的翻章过程中把会话杀掉（用户实测就撞上了）。
 */
const CDP_DEAD_AFTER = 3;
function noteCdpResult(live: Live, ok: boolean): void {
  if (ok) {
    live.cdpFails = 0;
    return;
  }
  live.cdpFails = (live.cdpFails ?? 0) + 1;
  /**
   * `#667` **判死前做一次「能力探测」**：`Runtime.evaluate('1')` 2s 内能回 ⇒ 浏览器还活着。
   *
   * 为什么补这一步：`#665`/`#666` 两次教训都是「用间接信号推断浏览器死活」。
   * 这里的失败计数同样可能被「页面正在重导航」刷满（导航中 navigate/screencast 都会超时），
   * 而杀掉一个活着的会话代价很高（用户重新过闸）。
   */
  if ((live.cdpFails ?? 0) >= CDP_DEAD_AFTER && live.meta.phase !== 'closed' && live.meta.phase !== 'failed') {
    void (async () => {
      try {
        const ok = await Promise.race([
          live.cdp!.send('Runtime.evaluate', { expression: '1', returnByValue: true }, live.cdpSession),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('probe-timeout')), 2000)),
        ]);
        if (ok) {
          live.cdpFails = 0;
          console.warn('[verify] 命令连续失败但浏览器仍可应答（Runtime.evaluate 通）⇒ 不判死，计数清零');
          return;
        }
      } catch {
        /* 探测也失败 ⇒ 继续走判死 */
      }
      if (live.meta.phase === 'closed' || live.meta.phase === 'failed') return;
    console.warn(`[verify] 浏览器无响应（CDP 连续 ${live.cdpFails} 次失败）⇒ 结束会话 ${live.id}，下次会重新拉起浏览器`);
      live.cdpFails = -1;
      live.meta.phase = 'failed';
      live.meta.error = '浏览器无响应（已结束会话）— 请重新打开验证窗，会自动拉起新的浏览器';
      broadcast(live, { type: 'phase', phase: 'failed', error: live.meta.error });
      void closeVerification(live.id).catch(() => undefined);
    })();
  }
}

/** 起/停 screencast（订阅者驱动，无人看时不白烧 CPU 与带宽） */
async function setCasting(live: Live, on: boolean): Promise<void> {
  if (live.casting === on) return;
  /**
   * ★ 浏览器还没就绪（`boot` 在后台跑）时**静默跳过**：`live.cdp` 尚为 undefined，
   * 直接 `send` 会抛 `Cannot read properties of undefined`（冒烟实测踩到）。
   * `boot` 末尾会按 `subs.size` 补启，语义不丢。
   */
  if (!live.cdp) return;
  try {
    if (on) {
      await live.cdp.send(
        'Page.startScreencast',
        { format: 'jpeg', quality: 55, maxWidth: 960, maxHeight: 720, everyNthFrame: 1 },
        live.cdpSession,
      );
    } else {
      await live.cdp.send('Page.stopScreencast', {}, live.cdpSession);
    }
    live.casting = on;
    noteCdpResult(live, true);
  } catch (e) {
    if (on) console.warn(`[verify] startScreencast 失败：${e instanceof Error ? e.message : String(e)}`);
    noteCdpResult(live, false);
  }
}

/**
 * 轮询页面判「清关」。
 *
 * 为什么轮询而不是等事件：CF 挑战通过后是**页面自身跳转**（可能同页 DOM 改写，不发任何
 * 我们能订阅的确定性事件），而 `Page.loadEventFired` 在挑战页阶段也会触发 ⇒ 不可信。
 * 取页面前 3KB 特征 + 整体长度是唯一稳的判据（挑战页 <2KB 且带特征词）。
 */
function startProbe(live: Live): void {
  const tick = async (): Promise<void> => {
    if (live.meta.phase === 'closed' || live.meta.phase === 'failed') return;
    try {
      const r = await live.cdp.send<{ result?: { value?: unknown } }>(
        'Runtime.evaluate',
        { expression: PROBE_EXPR, returnByValue: true },
        live.cdpSession,
      );
      const raw = r.result?.value;
      const p = (typeof raw === 'string' ? JSON.parse(raw) : {}) as { href?: string; len?: number; head?: string };
      const len = Number(p.len ?? 0);
      const head = String(p.head ?? '');
      if (p.href && p.href !== live.meta.url && /^https?:/i.test(p.href)) live.meta.url = p.href;
      if (CHALLENGE_RE.test(head)) {
        setPhase(live, 'challenge');
        return;
      }
      // 挑战页都很小（CF 的 "Just a moment" 约 10~20KB，且已被上面的特征词拦下）
      if (len > 2000) setPhase(live, 'cleared');
      else if (live.meta.phase === 'starting') setPhase(live, 'challenge');
    } catch {
      /**
       * 页面正在导航，下一轮再看。
       *
       * `#660` **不要在这里判死**（`#657` 引入的回归）：探针每 900ms 跑一次 `Runtime.evaluate`，
       * 而反爬重放会**不停地给可见页导航**（每章一次）—— 导航中的 evaluate 必然超时，
       * 连续两次就把会话判死。用户实测：正读着书，日志刷一串
       * `输入回灌失败（wheel）：CDP Input.dispatchMouseEvent 超时` 之后
       * `浏览器无响应（CDP 连续 2 次失败）⇒ 结束会话`，浏览器被我们自己关掉，
       * 下一次点击又要重新拉起（甚至 `浏览器未在预期时间内开启调试端口` ⇒ 正文 403）。
       * 判死的证据只能是**导航/录屏**这类主动命令连续失败，不能是心跳。
       */
    }
  };
  live.timer = setInterval(() => void tick(), 900);
  void tick();
}


/**
 * 开一个验证会话（同一源复用；已存在则导航到新 URL）。
 *
 * ★ **不阻塞到浏览器就绪**：先登记 meta 让前端能立刻连上帧流，浏览器启动在后台跑，
 *   失败以 `phase:'failed'` + `error` 推给前端（拉一只 Chromium 要 3~8s，同步等会把
 *   `/api/run` 拖进长尾）。
 */
export async function openVerification(opts: {
  sourceId: string;
  url: string;
  /** 窗口移出屏幕（默认 true：这就是「不弹独立 Chrome」的那一半） */
  offscreen?: boolean;
}): Promise<VerifySessionMeta> {
  const sourceId = String(opts.sourceId ?? '').trim();
  const url = String(opts.url ?? '').trim();
  const prevId = bySource.get(sourceId);
  const prev = prevId ? lives.get(prevId) : undefined;
  if (prev && prev.meta.phase !== 'closed' && prev.meta.phase !== 'failed') {
    if (url && url !== prev.meta.url) void navigateVerification(prev.meta.id, url);
    return prev.meta;
  }

  const id = randomUUID();
  const meta: VerifySessionMeta = {
    id,
    sourceId,
    url,
    phase: 'starting',
    startedAt: Date.now(),
    width: 960,
    height: 720,
    offscreen: false,
  };
  let markReady = (): void => undefined;
  const ready = new Promise<void>((r) => {
    markReady = r;
  });
  // 占位：让 `verificationForSource` / `getVerification` 在浏览器就绪前就有答案（接线用）
  // `#657`：带上 `id` 与 `cdpFails`，僵尸检测（noteCdpResult）才能在收摊时定位会话
  const shell = { id, meta, subs: new Set(), unsub: [], ready, markReady, cdpFails: 0 } as unknown as Live;
  lives.set(id, shell);
  bySource.set(sourceId, id);

  void boot(id, { sourceId, url, offscreen: opts.offscreen !== false })
    .catch((e: unknown) => {
      const msg = e instanceof Error ? e.message : String(e);
      meta.phase = 'failed';
      meta.error = msg;
      broadcast(shell, { type: 'phase', phase: 'failed', error: msg });
    })
    .finally(() => {
      // 成功/失败都要开门：否则前端会永远等在这扇门上（表现为浮层一直转圈）
      markReady();
    });

  return meta;
}

async function boot(id: string, opts: { sourceId: string; url: string; offscreen: boolean }): Promise<void> {
  const shell = lives.get(id);
  if (!shell) return;
  const exe = findFullChromium();
  if (!exe) throw new Error('未找到可用的完整浏览器（Chrome/Chromium/Edge）；可设 YUEDU_CHROMIUM_PATH_FULL 指定');

  // 与登录窗/反爬重放**同一只**浏览器（同 profile、同 cookie ⇒ 过一次验证，重放就能用）
  const { session, reused } = await acquire(sessionKeyOf(opts.sourceId), {
    exe,
    headless: false,
    url: opts.url,
    pinned: true,
    /**
     * `#482` 窗口**生在屏幕外**（用户口径：不要弹独立 Chrome）。
     * ⚠️ 只在**新建进程**时生效（复用已有浏览器不会重开）⇒ CDP 兜底见 `moveWindowOffscreen`。
     *
     * `#488` `bringToFront:false`：不抢前台（抢了会让屏幕外的窗口闪出来）；
     * 用户要看画面时看 screencast 帧，不是看这只窗口。
     */
    ...(opts.offscreen ? { extraArgs: ['--window-position=-3200,-2400'] } : {}),
    bringToFront: false,
  });
  const att = await attachPageSession(session, { createUrl: opts.url });
  const { cdp, sessionId: cdpSession, targetId, created } = att;
  shell.session = session;
  shell.cdp = cdp;
  shell.cdpSession = cdpSession;
  shell.targetId = targetId;
  shell.casting = false;

  if (!created) {
    await cdp.send('Page.navigate', { url: opts.url }, cdpSession).catch(() => undefined);
  }
  await cdp.send('Page.enable', {}, cdpSession).catch(() => undefined);
  await cdp.send('Runtime.enable', {}, cdpSession).catch(() => undefined);

  if (opts.offscreen) {
    const moved = await moveWindowOffscreen(session);
    /**
     * 判据：CDP 移成功 ⇒ true；CDP 没成功但**本次是新建进程** ⇒ 启动参数已把窗口生在屏幕外，
     * 同样算 true。只有「复用已有浏览器 + CDP 也失败」才是真的会弹窗（记为 false）。
     */
    shell.meta.offscreen = moved || !reused;
  }
  // 拉起时自带的 about:blank 收掉（但恒留 ≥1 标签页，见 `#483`）
  await closeBlankTabs(session).catch(() => undefined);

  shell.unsub.push(
    cdp.subscribe('Page.screencastFrame', (params, sid) => {
      const p = params as { data?: string; sessionId?: string; metadata?: { deviceWidth?: number; deviceHeight?: number } };
      if (sid && sid !== cdpSession) return;
      const data = String(p.data ?? '');
      if (!data) return;
      shell.meta.width = Number(p.metadata?.deviceWidth ?? shell.meta.width) || shell.meta.width;
      shell.meta.height = Number(p.metadata?.deviceHeight ?? shell.meta.height) || shell.meta.height;
      shell.meta.lastFrameAt = Date.now();
      // ★ 必须 ack，否则 Chrome 认为上一帧还没被消费，**后续帧全部停发**
      void cdp.send('Page.screencastFrameAck', { sessionId: p.sessionId ?? sid ?? '' }, cdpSession).catch(() => undefined);
      broadcast(shell, { type: 'frame', data: `data:image/jpeg;base64,${data}`, w: shell.meta.width, h: shell.meta.height });
    }),
  );

  startProbe(shell);
  if (shell.subs.size) await setCasting(shell, true);
}

export function getVerification(id: string): VerifySessionMeta | null {
  return lives.get(id)?.meta ?? null;
}

/** 该源当前有没有在跑的验证会话（`/api/run` 带 `needVerification` 用） */
export function verificationForSource(sourceId: string): VerifySessionMeta | null {
  const id = bySource.get(String(sourceId ?? '').trim());
  if (!id) return null;
  const l = lives.get(id);
  if (!l) return null;
  if (l.meta.phase === 'closed' || l.meta.phase === 'failed') return null;
  return l.meta;
}

/** 订阅该会话的事件流；返回的退订函数会在无人订阅时自动停掉 screencast */
export function subscribeVerification(id: string, cb: (e: VerifyEvent) => void): () => void {
  const live = lives.get(id);
  if (!live) return () => undefined;
  live.subs.add(cb);
  void setCasting(live, true);
  return () => {
    live.subs.delete(cb);
    if (live.subs.size === 0) void setCasting(live, false);
  };
}

/** 导航到另一个 URL（同一源切分类/点卡片时复用同一只浏览器，不重开） */
export async function navigateVerification(id: string, url: string): Promise<boolean> {
  const live = lives.get(id);
  if (!live) return false;
  const u = String(url ?? '').trim();
  if (!/^https?:\/\//i.test(u)) return false;
  /**
   * `#488` **等 boot 完成**：用户常常在浏览器还没拉起（3~8s）时就点了「刷新」，
   * 老实现在 `live.cdp` 还是 undefined 时直接 return false ⇒ 浮层报 `VERIFY_NAV_FAILED`
   * 且画面永远空白。boot 失败时这扇门也会开（`markReady` 在 finally）⇒ 不会永久挂住。
   */
  await live.ready.catch(() => undefined);
  if (!live.cdp) return false;
  live.meta.url = u;
  live.meta.phase = 'starting';
  delete live.meta.clearedAt;
  broadcast(live, { type: 'phase', phase: 'starting', url: u });
  try {
    await live.cdp.send('Page.navigate', { url: u }, live.cdpSession);
    noteCdpResult(live, true);
    startProbe(live);
    return true;
  } catch (e) {
    console.warn(`[verify] 导航失败（${u.slice(0, 80)}）：${e instanceof Error ? e.message : String(e)}`);
    noteCdpResult(live, false);
    return false;
  }
}

export interface VerifyInput {
  type: 'click' | 'move' | 'wheel' | 'text' | 'key';
  x?: number;
  y?: number;
  text?: string;
  key?: string;
  code?: string;
  deltaY?: number;
}

/** 前端输入回灌（坐标为**页面 CSS 像素**，与 screencast 的 deviceWidth/Height 同坐标系） */
export async function verificationInput(id: string, ev: VerifyInput): Promise<boolean> {
  const live = lives.get(id);
  if (!live) return false;
  // `#488` 同 `navigateVerification`：boot 未完成时等待，别让早期点击静默失败
  await live.ready.catch(() => undefined);
  if (!live.cdp) return false;
  const x = Number(ev.x ?? 0);
  const y = Number(ev.y ?? 0);
  /**
   * `#663` **输入回灌必须短超时**（`CdpClient.send` 默认 10s）。
   *
   * 用户实测 Aff：在验证浮层里滚动，日志刷了一屏
   * `[verify] 输入回灌失败（wheel）：CDP Input.dispatchMouseEvent 超时`，
   * 每条都是 **10 秒**——页面在导航/重绘时输入命令本来就可能迟迟不回，
   * 而前端每个滚轮事件都挂 10 秒，浮层整个卡住（用户原话「卡住了」）。
   *
   * 语义：`move`/`wheel` 是**尽力而为**（丢了无所谓，下一次还有），给 1200ms；
   * `click`/`text`/`key` 影响正确性，给 4000ms。超时只是**不再等**，
   * 底层 promise 由 CDP 自己的 10s 兜底（不会泄漏连接）。
   */
  const quickSend = (method: string, params: Record<string, unknown>, ms: number): Promise<unknown> =>
    Promise.race([
      live.cdp.send(method, params, live.cdpSession),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`输入超时（${ms}ms）`)), ms)),
    ]);
  const bestEffort = ev.type === 'move' || ev.type === 'wheel';
  const send = (method: string, params: Record<string, unknown>): Promise<unknown> =>
    quickSend(method, params, bestEffort ? 1200 : 4000);
  try {
    switch (ev.type) {
      case 'move':
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
        return true;
      case 'click':
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
        return true;
      case 'wheel':
        await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: Number(ev.deltaY ?? 0) });
        return true;
      case 'text':
        await send('Input.insertText', { text: String(ev.text ?? '') });
        return true;
      case 'key': {
        const key = String(ev.key ?? 'Enter');
        const code = String(ev.code ?? (key === 'Enter' ? 'Enter' : `Key${key.toUpperCase()}`));
        const vk = key.length === 1 ? key.toUpperCase().charCodeAt(0) : key === 'Enter' ? 13 : 0;
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
        return true;
      }
      default:
        return false;
    }
  } catch (e) {
    /**
     * `#663` **降噪**：`move`/`wheel` 在导航期间高频失败是常态，刷屏会淹掉真问题（用户日志里
     * 一屏都是它）。这里只让「影响正确性」的类型留痕。
     */
    if (!bestEffort) {
      console.warn(`[verify] 输入回灌失败（${ev.type}）：${e instanceof Error ? e.message : String(e)}`);
    }
    return false;
  }
}

/** 收尾：停帧、关 tab（**保留浏览器进程与 profile** —— 后续反爬重放还要用同一只） */
export async function closeVerification(id: string): Promise<boolean> {
  const live = lives.get(id);
  if (!live) return false;
  if (live.timer) clearInterval(live.timer);
  for (const u of live.unsub) {
    try {
      u();
    } catch {
      /* 忽略 */
    }
  }
  live.unsub = [];
  try {
    if (live.casting) await live.cdp.send('Page.stopScreencast', {}, live.cdpSession).catch(() => undefined);
  } catch {
    /* 忽略 */
  }
  /**
   * ★★ 恒留 ≥1 标签页（`#483`）：最后一个标签页一关，Chromium 会**整只退出**
   * ⇒ 下一次重放/验证又要重新拉起（用户看到的「弹一下又关」）。
   */
  try {
    const s = await getSession(sessionKeyOf(live.meta.sourceId));
    if (s) {
      const r = await live.cdp.send<{ targetInfos?: Array<{ targetId: string; type: string }> }>('Target.getTargets');
      const pages = (r.targetInfos ?? []).filter((t) => t.type === 'page');
      if (pages.length > 1) {
        await live.cdp.send('Target.closeTarget', { targetId: live.targetId }).catch(() => undefined);
        if (s.pageTargetId === live.targetId) delete s.pageTargetId;
      }
    }
  } catch {
    /* 关不掉无所谓 */
  }
  try {
    live.cdp.close();
  } catch {
    /* 忽略 */
  }
  /**
   * `#489` **收尾把窗口最小化**：验证完成后窗口仍留着（进程与 profile 要给后续反爬重放用，
   * 见 `#483`），但用户真机复测发现「过了验证窗口也不关、一直存在」⇒ 这里补一道保险：
   * 即便 `--window-position` / `moveWindowOffscreen` 都没生效（典型：复用旧进程且 CDP
   * 拿不到 windowId），最小化也能让它不再占屏幕。用户要看的画面在 screencast 浮层里。
   */
  try {
    const s = await getSession(sessionKeyOf(live.meta.sourceId));
    if (s) await minimizeWindow(s);
  } catch {
    /* 最小化失败不影响收尾 */
  }
  live.meta.phase = 'closed';
  broadcast(live, { type: 'closed' });
  live.subs.clear();
  lives.delete(id);
  if (bySource.get(live.meta.sourceId) === id) bySource.delete(live.meta.sourceId);
  return true;
}

/** 进程退出 / 源删除时的兜底清理（不等待） */
export function closeAllVerifications(): void {
  for (const id of [...lives.keys()]) void closeVerification(id);
}

/** 会话是否还活着（浏览器已崩/被接管时用来判断要不要重开） */
export async function verificationAlive(id: string): Promise<boolean> {
  const live = lives.get(id);
  if (!live || !live.cdp) return false;
  const s = await getSession(sessionKeyOf(live.meta.sourceId));
  return !!s;
}

export const __test = { lives, bySource, CHALLENGE_RE, sleep };
