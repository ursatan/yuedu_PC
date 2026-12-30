/**
 * `#564` **有头浏览器过盾（唯一实现）** —— 引擎的 antibot 重放与试跑探针共用这一份。
 *
 * R45：从 `app.ts` **原样搬出**（只把模块级闭包改成 `createAntibotPass(deps)` 工厂，逻辑逐行不变）。
 * 搬出的理由：它是 `app.ts` 里最长的单块闭包（~160 行），而它依赖的东西（hub 清关状态 /
 * 常驻会话 / 验证窗 / 落盘）全都能以参数表达 —— 搬走后 `app.ts` 只剩「装配」。
 *
 * ★ 为什么必须**有头**（`acquireSession` 默认 `headless:false` + `findFullChromium()`）：
 *   用户实测（138阅读网🌟，2026-10-22）：无头（`chrome-headless-shell` 的 `--dump-dom`）
 *   拿回来永远是被 CF 认出来的挑战页；**有头完整 Chrome** 才能跑完 CF 的 JS 挑战拿到正文。
 *   窗口用 `--window-position=-3200,-2400` 挪到屏幕外 + `bringToFront:false` + `activate:false`
 *   ⇒ 用户全程看不到窗口（`#488` 实测口径），看得见的是真正需要人工时的**内嵌验证窗**浮层。
 *
 * 流程：拉起/接管该源的常驻有头会话 → 同一次渲染里 `delayMs` 等挑战跑完（CF 的定时器挑战
 *   在 load 之后还要 3~8s；分两次渲染无效，每次都是新 tab 从头开始）→ 仍是挑战页 ⇒ 冷启动
 *   再等一轮 → 成功则回收会话 cookie 进源 CookieJar → 仍失败则（可选）开内嵌验证窗让用户人工过。
 */
import type { EngineHub } from '@yuedu/facade';
import { harvestHosts, isChallengePage, pickLoginCookies } from '@yuedu/core';
import {
  acquire as acquireSession,
  closeBlankTabs,
  getSession,
  moveWindowOffscreen,
  readCookiesViaCdp,
  render as renderWithSession,
  sessionKeyOf,
  touchSession,
} from './browser-session';
// `#731` 导航 URL 的**唯一清洗入口**（复合键 `sourceKey|`url`` → 纯 URL；非法直接抛）
import { normalizeNavUrl } from './nav-url';
import { maskUrlQuery } from './proxy-failure-log';
import { openVerification } from './verification';
// `#658` 验证窗按源冷却
import { VERIFY_POPUP_COOLDOWN_MS } from './app.constants';

/** 浏览器侧可替换点（默认 = `./browser-session` 的真实实现；测试传替身即可观测调用） */
export interface AntibotBrowserDeps {
  acquire: typeof acquireSession;
  closeBlankTabs: typeof closeBlankTabs;
  getSession: typeof getSession;
  moveWindowOffscreen: typeof moveWindowOffscreen;
  readCookiesViaCdp: typeof readCookiesViaCdp;
  render: typeof renderWithSession;
  sessionKeyOf: typeof sessionKeyOf;
  touchSession: typeof touchSession;
}

export interface AntibotPassDeps {
  hub: Pick<EngineHub, 'isClearedFor' | 'markCleared' | 'sources' | 'mergeSourceCookies'>;
  /** `#616` Cookie 加密落盘（唯一写入口，见 `source-cookies.ts`） */
  persistSourceCookies(): void;
  /** `#495` 客户端身份留痕（只读：撞盾时打日志） */
  lastClientOf: Map<string, { ua: string; ref: string; act: string; at: number }>;
  /** `#675` 最近一次为某源开出来的验证窗（`/api/run` 的兜底读同一份） */
  lastOpenedVerify: Map<string, { id: string; url: string; phase: string }>;
  /** `#658` 清关指纹（UA / Accept-Language，与引擎请求同源） */
  verificationFingerprint(sid: string): Promise<{ ua?: string; acceptLanguage?: string }>;
  /** 浏览器替身（默认真实模块） */
  browser?: AntibotBrowserDeps;
  /** 验证窗替身（默认 `verification.openVerification`） */
  openVerify?: typeof openVerification;
  /** 退避等待替身（默认 `setTimeout`；测试传 no-op 以免真等 7.5s） */
  sleep?: (ms: number) => Promise<void>;
}

export interface AntibotPassHandle {
  passPage(
    url: string,
    sourceId: string,
    opts?: { openVerification?: boolean; background?: boolean },
  ): Promise<{ html: string; via?: string; cleared?: boolean }>;
  /** `#658` 验证窗按源冷却表（删源时由装配层清掉该源的时间戳） */
  popupCooldownAt: Map<string, number>;
}

/**
 * `#667` 挑战页判据**统一到 core 的 `isChallengePage`**（`app.ts` 原有一份「只扫前 2KB」的副本）。
 *
 * 副本的问题正是 `#662` 那一类假阳性：它把 `challenge-platform` 当硬特征、又不看体积，
 * 而大页面的 `<head>` 里就有 CF/Turnstile 脚本 ⇒ 真页被判「仍是挑战页」⇒ 多走一轮重放/弹窗。
 * core 那份带体积门（泛化特征只在 ≤20KB 时算），语义唯一。性能上多扫几百 KB 可以忽略（毫秒级）。
 */
const looksLikeChallengePage = (h: string): boolean => isChallengePage(String(h ?? '')).challenge;

/**
 * `#658` 验证窗**按源冷却**：同一源 2 分钟内不重复开窗（详见调用点注释）。
 * 用户实测 138阅读网：详情/目录/正文三个不同 URL 轮流撞盾 ⇒ 按 URL 去重等于没去重。
 */
export function createAntibotPass(deps: AntibotPassDeps): AntibotPassHandle {
  const { hub, persistSourceCookies, lastClientOf, lastOpenedVerify, verificationFingerprint } = deps;
  const browser: AntibotBrowserDeps = deps.browser ?? {
    acquire: acquireSession,
    closeBlankTabs,
    getSession,
    moveWindowOffscreen,
    readCookiesViaCdp,
    render: renderWithSession,
    sessionKeyOf,
    touchSession,
  };
  const openVerify = deps.openVerify ?? openVerification;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  const verificationPopupAt = new Map<string, number>();
  /** `#669` 每个源最近一次「从浏览器收割 Cookie」的时间（节流，见下面 passPage 尾部） */
  const lastCookieHarvestAt = new Map<string, number>();

  async function passPage(
    url: string,
    sourceId: string,
    opts: { openVerification?: boolean; background?: boolean } = {},
  ): Promise<{ html: string; via?: string; cleared?: boolean }> {
    if (opts.background) return { html: '', via: '后台任务（不起有头）' };
    /**
     * `#731` 这一层是「有头过盾」的唯一入口，上游既有纯 URL 也有**缓存键**
     * （`hub.renderChallenge` 曾经把 `${sourceId}|${url}` 传进来）⇒ 先归一化再渲染/导航。
     * 非法串在这里抛，日志能直接看到原始串，不会再变成 Chromium 的英文 `Cannot navigate to invalid URL`。
     */
    url = normalizeNavUrl(url);
    await browser.acquire(browser.sessionKeyOf(sourceId), {
      // `#488` 带上要渲染的 URL：不传 ⇒ `finishAcquire` 不会建/不导航 pageTarget ⇒ 窗口里只剩 about:blank
      url,
      extraArgs: ['--window-position=-3200,-2400'],
      pinned: true,
      bringToFront: false,
    });
    // 接管旧进程也要立刻挪出屏幕（启动参数传不进已存在的进程，用 CDP 兜底挪一次）
    try {
      const sOff = await browser.getSession(browser.sessionKeyOf(sourceId));
      if (sOff) await browser.moveWindowOffscreen(sOff);
    } catch {
      /* 挪不动不影响结果 */
    }
    browser.touchSession(browser.sessionKeyOf(sourceId)); // `#490` 重放不经过 acquire ⇒ 手动续期
    {
      const c = lastClientOf.get(String(sourceId));
      if (c) {
        console.warn(`[hub] antibot 触发来源：${sourceId} · act=${c.act} · ua=${c.ua || '(无)'} · ref=${c.ref || '(无)'}`);
      }
    }
    const warm = hub.isClearedFor(url);
    const waitMs = warm ? 1200 : 6500;
    let html = await browser.render(url, { sourceId, delayMs: waitMs, timeoutMs: warm ? 12_000 : 20_000, activate: false, preferVisible: true, settleMs: warm ? 6_000 : 12_000, rawText: true });
    const tooSmall = (h: string): boolean => !h || h.length < 500;
    /**
     * `#565` **「太短」也是没渲出来**（判据与引擎 antibot 同一条：`!h || h.length < 500`）：
     * 清关会话的 1.2s 快路径实测会取到 **39 字节的半截 DOM**（`<html><head></head><body></body></html>`）
     * —— 它不是挑战页（没有盾方特征词）⇒ 只按特征复查就会**把半截页当成功**：
     * 前端拿到 0 卡物料、搜索试跑「过了盾」却列不出东西（黄金屋实测踩到）。
     * 旧代码只在 warm 时重试；冷路径同样可能半截 ⇒ 一并重试一轮再判。
     */
    if (html && (looksLikeChallengePage(html) || tooSmall(html))) {
      await sleep(warm ? 3000 : 6000);
      html = await browser.render(url, { sourceId, delayMs: 6500, timeoutMs: 20_000, activate: false, preferVisible: true, settleMs: warm ? 6_000 : 12_000, rawText: true });
    }
    /**
     * `#664` **第三次机会**：实测「瞬时限流」的挑战常在 3~8s 内自己过去，
     * 而两次取不到就判「需人工」→ 弹窗 → 用户被挡（日志里同一 URL 几秒后又成功）。
     * 多给一轮（不再加长等待，只多一次取页），成本约 0.5~2s。
     */
    if (html && (looksLikeChallengePage(html) || tooSmall(html))) {
      await sleep(1500);
      html = await browser.render(url, { sourceId, delayMs: 4000, timeoutMs: 15_000, activate: false, preferVisible: true, settleMs: 6_000, rawText: true });
    }
    try {
      const sBlank = await browser.getSession(browser.sessionKeyOf(sourceId));
      if (sBlank) await browser.closeBlankTabs(sBlank);
    } catch {
      /* 收不收都不影响结果 */
    }
    if (!html || looksLikeChallengePage(html) || tooSmall(html)) {
      /**
       * `#664` **已清关的 host 本次失败按「瞬时被限流」处理：不弹窗、不清清关标记。**
       *
       * 用户实测 138阅读网：同一 URL 先报 `渲染后仍是挑战页（需人工过验证）` → 弹窗 → `渲染返回空`，
       * 几秒后**同样的 URL 又成功了**（`133508650` 失败，`133508655/657/659` 之后都取到）。
       * 也就是说这批失败是「快速连续翻章触发 CF 限流」，不是闸真的重新立起来 ——
       * 而弹一次窗就把用户正在读的页面盖住，反而更难受。
       *
       * 判据：该 host 在 `CLEARED_TTL_MS`（30min）内渲染成功过 ⇒ 不再弹窗；
       * 也不删 `clearedHosts`（否则预检失效，后面每个请求又要先吃一次 403）。
       */
      const hostFresh = hub.isClearedFor(url);
      if (hostFresh) {
        console.warn(
          `[hub] antibot-replay 本次未取到（疑似瞬时限流）⇒ 已清关 host 不再弹窗：${sourceId} · ${maskUrlQuery(String(url)).slice(0, 100)}`,
        );
        return { html: '', via: '本次未取到（已清关 host，不弹窗）' };
      }
      // `#668` 不清清关记忆：瞬时失败不代表闸重新立起来（清了会让后续每个请求白吃一次 403）
      console.warn(`[hub] antibot-replay 渲染后仍是挑战页（需人工过验证）：${sourceId} · ${maskUrlQuery(String(url)).slice(0, 100)}`);
      /**
       * `#668` **弹窗判定收敛成单一入口 + 显式优先级**（此前三条抑制规则散落在两处，难推理）：
       *   ① 该 URL 族已清关（`hub.isClearedFor`）⇒ **绝不弹**（本次按瞬时失败处理，上面已 return）；
       *   ② 该源 2 分钟内弹过 ⇒ 不弹（防「详情/目录/正文」三个 URL 轮流弹出盖住页面）；
       *   ③ 其余才弹。
       * 返回值里带上原因，日志与调用方都能直接看出是哪一条生效。
       */
      if (opts.openVerification) {
        /**
         * `#658` **同一源 2 分钟内只弹一次浮层**（用户实测 138阅读网：点内容卡片弹一次、
         * 点目录又弹一次、每次都要等一轮渲染 —— 页面被反复盖住，反而进不去详情页）。
         *
         * 为什么按源而不是按 URL：用户看到的「弹窗风暴」是**一本书的不同请求轮流撞盾**
         * （详情页 / 章节目录 / 正文各一个 URL），按 URL 去重等于没去重。
         * 冷却期内仍然返回空 HTML（调用方照旧降级），只是不再抢焦点开新窗。
         */
        const lastPop = verificationPopupAt.get(sourceId) ?? 0;
        if (Date.now() - lastPop < VERIFY_POPUP_COOLDOWN_MS) {
          const left = Math.ceil((VERIFY_POPUP_COOLDOWN_MS - (Date.now() - lastPop)) / 1000);
          console.warn(`[hub] 验证窗冷却中（${left}s 内不重复弹）⇒ 本次不再开窗：${sourceId} · ${maskUrlQuery(String(url)).slice(0, 90)}`);
        } else {
          verificationPopupAt.set(sourceId, Date.now());
          try {
            const v = await openVerify({ sourceId, url, ...(await verificationFingerprint(sourceId)) });
            lastOpenedVerify.set(sourceId, { id: v.id, url: v.url, phase: v.phase });
            console.warn(`[hub] antibot-replay ⇒ 已开内嵌验证窗 ${v.id}（前端弹浮层让用户在页内过验证）`);
          } catch (e) {
            console.warn(`[hub] antibot-replay ⇒ 开内嵌验证窗失败：${e instanceof Error ? e.message : String(e)}`);
          }
        }
      }
      return { html: '', via: '有头也未过盾' };
    }
    hub.markCleared(url);
    /**
     * `#669` **Cookie 回收节流**（用户问：「每次都回收么？不是过闸时拿到就一直用么？」）。
     *
     * 事实：过闸拿到 clearance 后，后续请求确实一直带着同一批 Cookie 在用；
     * 每章都 `Network.getAllCookies` 再 merge 一遍是**多余的往返**（一次 CDP 调用 + 一次落盘）。
     * 现在只在三种情况收：① 该源还从没收到过；② 距上次收割 > 90s；③ 本次是「刚清关」（`warm=false`，
     * 通常正是 clearance 刚拿到那一刻）。
     */
    const lastHarvest = lastCookieHarvestAt.get(sourceId) ?? 0;
    const shouldHarvest = !warm || Date.now() - lastHarvest > 90_000;
    // 只要这一轮决定收割就登记时间（无论 warm 与否）——否则 warm 路径永远不更新，
    // 下一章又会因为「距上次 >90s」再收一次，节流形同虚设。
    if (shouldHarvest) lastCookieHarvestAt.set(sourceId, Date.now());
    try {
      const s = shouldHarvest ? await browser.getSession(browser.sessionKeyOf(sourceId)) : null;
      if (s) {
        const all = await browser.readCookiesViaCdp(s);
        const src = hub.sources.get(sourceId);
        const siteRoot = String((src?.raw as Record<string, unknown> | undefined)?.['bookSourceUrl'] ?? '').split('#')[0] ?? url;
        const hosts = harvestHosts([siteRoot, url]).filter(Boolean);
        const { picked } = pickLoginCookies(
          all.map((c) => ({ name: String(c.name ?? '').trim(), value: String(c.value ?? ''), domain: String(c.domain ?? ''), path: '/' })),
          hosts,
        );
        const map: Record<string, string> = {};
        for (const c of picked) map[c.name] = c.value;
        if (Object.keys(map).length) {
          hub.mergeSourceCookies(sourceId, map);
          try {
            persistSourceCookies();
          } catch {
            /* 落盘失败不影响 */
          }
          console.log(`[hub] antibot-replay 回收 cookie ${Object.keys(map).length} 条 → ${sourceId}`);
        }
      }
    } catch {
      /* 回收失败不影响 */
    }
    return { html, via: warm ? '有头会话（已清关快路径）' : '有头 Chromium 过盾', cleared: true };
  }

  return { passPage, popupCooldownAt: verificationPopupAt };
}
