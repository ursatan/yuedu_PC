/**
 * `#896` 网盘「扫码登录」——**PC 端等效实现**。
 *
 * ## 参考项目里这件事是怎么做的（先给结论，免得重复造轮子）
 * | 项目 | 平台 | 做法 |
 * |---|---|---|
 * | TVBox / 影视仓 / FongMi | Android/TV | jar 自带 `CookieLoginDialog`：`AlertDialog` + `ImageView` 显示二维码，轮询扫码状态，写 SharedPreferences/静态表 |
 * | **TVBX Win** | Windows 客户端 | 「设置 → 网盘 → 百度/夸克/UC → **扫码或粘贴 Cookie**」（有 PC 版扫码） |
 * | **FlyTV** | Windows（浏览器 UI + 本地服务 + JRE，与本仓架构最像） | 「夸克、UC、百度等网盘登录，**支持扫码或粘贴 Cookie**」，`http://127.0.0.1:9978/web` |
 * | 小雅 Alist-Tvbox / alist | 服务端 | 调各网盘 Web 登录接口出二维码 → 轮询 → 存 token |
 * | 普通 TVBox 用户 | PC | 浏览器登录网盘 → F12 从请求头抄 Cookie → 粘贴 |
 *
 * ⇒ **PC 等效实现有两种，主流都在用**：
 *  ① **自己调网盘 Web 登录 API 出码**（TVBX/FlyTV/alist）：体验最接近 App，
 *     但每个网盘的接口（夸克 uop、百度 passport、UC）都要单独逆向，且随平台改版失效；
 *  ② **用真浏览器登录 + 读 cookie**（本仓 `browser-login.ts` 已有整套 CDP 基建）：
 *     打开有头 Chromium 到网盘官网，用户手机扫码，我们从浏览器上下文把 cookie 读回来。
 *     不逆向任何接口、不怕改版，代价是要弹一个浏览器窗口。
 *
 * 本文件走 ②：**复用 `openLoginWindow` / `harvestLoginCookies`**（与「源登录」同一套
 * 浏览器、同一套 profile 持久化），于是「扫码 → 拿到 cookie → 存进 byPan → 注入 ext」
 * 这条链在 PC 上就完整了。
 *
 * ⚠️ 为什么不能像 App 那样把 `CookieLoginDialog` 直接跑起来：它的静态初始化要
 * `android.app.AlertDialog` / `ImageView` / `Handler` 整套 UI 栈（实测
 * `NoClassDefFoundError: android/graphics/Bitmap` 只是第一层），补齐成本远大于收益，
 * 而且它拿到的 cookie 也只能写回 Android 的 SharedPreferences —— PC 侧读不到。
 */
import { loadTvboxCookies, saveTvboxCookies, type PanCookies, type PanPlatform } from './tvbox-cookies';
import {
  clearLoginBrowserData,
  closeLoginWindow,
  harvestLoginCookies,
  loginWindowStatus,
  openLoginWindow,
} from './browser-login';

export interface PanPlatformSpec {
  label: string;
  /** 登录页（用户在这里用手机扫码） */
  url: string;
  /** cookie 域名后缀（读 cookie 时按它筛） */
  hosts: string[];
  /** 登录成功的判断：至少要有这些 cookie 之一 */
  required: string[];
  /**
   * `#944` **服务端校验**端点：cookie 齐了不等于登录成功
   * （实测 UC 缺 `st` 时 `pc-api.uc.cn/…/member` 回 401 `code:31004 token [st invalid]`，
   *  而关键 cookie `__puus` 明明在）。所以「已登录」必须由接口点头，不能只看名字。
   */
  verifyUrl: string;
  verifyReferer: string;
  /**
   * `#956` 登录态不在 cookie 里的站点：需要从页面 `localStorage` 取哪个 key。
   * 取到后由 `harvest` 拼成 `token=…`，与其它 cookie 一起存进 `byPan`。
   */
  localStorageTokenKey?: string;
}

export const PAN_PLATFORMS: Record<PanPlatform, PanPlatformSpec> = {
  quark: {
    label: '夸克网盘',
    url: 'https://pan.quark.cn/',
    hosts: ['quark.cn'],
    // 夸克 Web 登录态的几个关键 cookie（`__puus` 是网盘 API 真正认的那个）
    required: ['__puus', '__pus'],
    verifyUrl: 'https://drive-pc.quark.cn/1/clouddrive/member?pr=ucpro&fr=pc&uc_param_str=',
    verifyReferer: 'https://pan.quark.cn/',
  },
  uc: {
    label: 'UC 网盘',
    /**
     * `#948` **改回首页 `https://drive.uc.cn/`**（用户 2026-12-04 实测修正）。
     *
     * 早先为了绕开「下载 App 落地页」改到了 `/account/wxlogin`，但那个页面**只有微信扫码**；
     * 首页当前有**四个登录入口**（微信扫码 / UC 浏览器扫码 / 手机号 / 账号密码），
     * 用户要的是「能选」而不是被限定成微信。若哪天落地页回归，再按需给 `?from=` 之类的参数。
     */
    url: 'https://drive.uc.cn/',
    hosts: ['uc.cn'],
    required: ['__puus', '__pus'],
    verifyUrl: 'https://pc-api.uc.cn/1/clouddrive/member?pr=UCBrowser&fr=pc&uc_param_str=',
    verifyReferer: 'https://drive.uc.cn/',
  },
  /** `#955` 115 网盘：网页登录态是 cookie（UID/CID/SEID/KID），转存接口都吃 cookie */
  '115': {
    label: '115 网盘',
    url: 'https://115.com/',
    hosts: ['115.com'],
    required: ['UID', 'CID', 'SEID'],
    verifyUrl: 'https://webapi.115.com/files?aid=1&cid=0&limit=1&offset=0',
    verifyReferer: 'https://115.com/',
  },
  /**
   * `#955` 阿里云盘：**网页端不是 cookie 登录**，token 存在 localStorage
   * （`token` 字段，形如 `{"access_token":…,"refresh_token":…}`）。
   * 扫码窗只能读到 cookie，所以这里额外约定：cookie 里若存在 `token=` 就按 Bearer 校验；
   * 否则如实告诉用户「需要 token」而不是假装登录成功。
   */
  aliyun: {
    label: '阿里云盘',
    url: 'https://www.alipan.com/',
    hosts: ['alipan.com', 'aliyundrive.com'],
    required: ['token'],
    verifyUrl: 'https://openapi.alipan.com/adrive/v1.0/user/getDriveInfo',
    verifyReferer: 'https://www.alipan.com/',
    localStorageTokenKey: 'token',
  },
  baidu: {
    label: '百度网盘',
    url: 'https://pan.baidu.com/',
    hosts: ['baidu.com'],
    required: ['BDUSS', 'STOKEN'],
    verifyUrl: 'https://pan.baidu.com/api/quota?clienttype=0&app_id=250528&web=1',
    verifyReferer: 'https://pan.baidu.com/',
  },
};

export function isPanPlatform(v: unknown): v is PanPlatform {
  return v === 'quark' || v === 'uc' || v === 'baidu';
}

/** 登录窗用的 sourceId（与真实源隔离，profile 目录因此也是独立的） */
export function panSessionId(platform: PanPlatform): string {
  return `pan:${platform}`;
}

export interface PanLoginStartResult {
  ok: boolean;
  platform: PanPlatform;
  label: string;
  url?: string;
  error?: string;
  reused?: boolean;
}

/** 打开该网盘的登录窗（已在跑就复用并拉到前台） */
export async function startPanLogin(platform: PanPlatform): Promise<PanLoginStartResult> {
  const spec = PAN_PLATFORMS[platform];
  const r = await openLoginWindow({ sourceId: panSessionId(platform), url: spec.url });
  if (!r.ok) return { ok: false, platform, label: spec.label, error: r.error };
  return { ok: true, platform, label: spec.label, url: r.url, reused: r.reused };
}

export interface PanLoginState {
  platform: PanPlatform;
  label: string;
  loginUrl: string;
  /** 浏览器窗口是否还开着 */
  open: boolean;
  /** 该平台是否已经保存过 cookie */
  saved: boolean;
  savedAt?: number;
  /** cookie 长度（不返回明文，避免日志/截图泄漏） */
  cookieLen: number;
}

export function panLoginState(platform: PanPlatform, dataDir: string): PanLoginState {
  const spec = PAN_PLATFORMS[platform];
  const cfg = loadTvboxCookies(dataDir);
  const saved = String(cfg.byPan?.[platform] ?? '');
  return {
    platform,
    label: spec.label,
    loginUrl: spec.url,
    open: false, // 由 panLoginStatus() 补（异步探活）
    saved: Boolean(saved),
    cookieLen: saved.length,
  };
}

/** 状态（含浏览器窗口探活） */
export async function panLoginStatus(platform: PanPlatform, dataDir: string): Promise<PanLoginState> {
  const base = panLoginState(platform, dataDir);
  const st = await loginWindowStatus(panSessionId(platform));
  return { ...base, open: st.open };
}

export interface PanHarvestResult {
  ok: boolean;
  platform: PanPlatform;
  label: string;
  /** 是否已经登录（关键 cookie 齐了） */
  loggedIn: boolean;
  /** 抓到的 cookie 条数 */
  count: number;
  /** 拼好的 Cookie 头长度 */
  cookieLen?: number;
  /** 是否已写进 tvbox-cookies.json */
  saved?: boolean;
  /** 缺哪个关键 cookie（给人话） */
  missing?: string[];
  /** `#944` 服务端校验是否通过（cookie 齐 ≠ 登录有效） */
  verified?: boolean;
  /** `#944` 校验结论原文（成功也写，UI 直接显示） */
  verifyReason?: string;
  error?: string;
}


export interface PanVerifyResult {
  /** 接口点头 = 真登录 */
  ok: boolean;
  /** 人话结论（成功/失败都写，UI 直接展示） */
  reason: string;
  /** 账号/vip 之类的补充信息（拿得到就带） */
  account?: string;
}

/**
 * `#944` **服务端校验登录态**。
 *
 * 为什么必须有：`harvest` 原来只检查「关键 cookie 在不在」，而 cookie 存在 ≠ 登录有效 ——
 * 实测用户 UC 已扫码、`__puus` 在，但 `pc-api.uc.cn/1/clouddrive/member` 回
 * `401 {"code":31004,"message":"token [st invalid]"}`。UI 上却显示「已登录」，
 * 用户后面播不了会以为是产品坏了。
 *
 * 判定口径：**调各盘的 member/quota 接口**，看 `code/errno` 是否为 0。
 * 网络层失败（超时/DNS）不算「登录无效」—— 那种情况返回 ok=false 但 reason 写「未校验（网络）」，
 * 由调用方决定是否仍然保存（当前策略：保存但标记未校验，避免网络抖动把用户挡在门外）。
 */
export async function verifyPanCookie(platform: PanPlatform, cookie: string): Promise<PanVerifyResult> {
  const spec = PAN_PLATFORMS[platform];
  const ck = String(cookie ?? '').trim();
  if (!ck) return { ok: false, reason: '没有 cookie' };
  try {
    /**
     * `#955` 阿里云盘：网页 token 不在 cookie 里，这里接受两种粘贴形态：
     *  · `token=xxx` / `access_token=xxx`（我们约定的简化形态）
     *  · 整段 JSON（前端把 localStorage 的 token 原样贴进来）
     */
    const aliToken = ((): string => {
      if (platform !== 'aliyun') return '';
      const m = /(?:^|;\s*)(?:token|access_token)=([^;]+)/i.exec(ck);
      if (m?.[1]) return m[1].trim();
      try {
        const j = JSON.parse(ck) as { access_token?: string; token?: string };
        return String(j.access_token ?? j.token ?? '');
      } catch {
        return '';
      }
    })();
    const authHeaders: Record<string, string> = aliToken ? { Authorization: `Bearer ${aliToken}` } : {};
    const r = await fetch(spec.verifyUrl, {
      headers: {
        ...(platform === 'aliyun' ? authHeaders : { Cookie: ck }),
        // 桌面 UA：三家都拿它当默认浏览器
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Referer: spec.verifyReferer,
      },
      signal: AbortSignal.timeout(8000),
    });
    const text = await r.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return { ok: false, reason: `校验接口返回的不是 JSON（HTTP ${r.status}）` };
    }
    // `#955` 115 用 `state:true/false`；阿里云盘走 Bearer（无 code 字段）
    if (json['state'] === true) return { ok: true, reason: '登录态有效' };
    if (json['state'] === false) {
      return { ok: false, reason: `登录态无效：${String(json['error'] ?? json['message'] ?? 'state=false').slice(0, 120)}` };
    }
    const code = Number(json['code'] ?? json['errno'] ?? -1);
    const msg = String(json['message'] ?? json['errmsg'] ?? '').slice(0, 120);
    if (r.ok && code === 0) {
      const data = (json['data'] ?? {}) as Record<string, unknown>;
      const member = String(data['member_type'] ?? '');
      return { ok: true, reason: '登录态有效', ...(member ? { account: `会员类型 ${member}` } : {}) };
    }
    return { ok: false, reason: `登录态无效：HTTP ${r.status} code=${code}${msg ? ` · ${msg}` : ''}` };
  } catch (e) {
    // 网络层失败：不判死，交给调用方保存并标「未校验」
    return { ok: false, reason: `未校验（网络）：${String(e instanceof Error ? e.message : e).slice(0, 80)}` };
  }
}

/**
 * 抓 cookie 并保存。
 *
 * 判断「已登录」用**关键 cookie 白名单**（夸克 `__puus`、百度 `BDUSS`）——
 * 只看到域名下有 cookie 是不够的：未登录访问首页也会种一堆 `__kp`/`ab_sr` 之类的匿名 cookie，
 * 那种存下去只会让 spider 拿着无效凭证乱撞，报出来的错还更难懂。
 */
export async function harvestPanLogin(platform: PanPlatform, dataDir: string): Promise<PanHarvestResult> {
  const spec = PAN_PLATFORMS[platform];
  const h = await harvestLoginCookies(panSessionId(platform), spec.hosts, {
    ...(spec.localStorageTokenKey ? { localStorageKeys: [spec.localStorageTokenKey] } : {}),
  });
  if (!h.ok) return { ok: false, platform, label: spec.label, loggedIn: false, count: 0, error: h.error };

  const names = new Set(h.cookies.map((c) => c.name));
  /**
   * `#956` **阿里云盘**：token 在 `localStorage.token`，cookie 里没有。
   * 读到了就把 `access_token` 拼成 `token=…` 一起存（后面的 Bearer 校验直接用它）；
   * 读不到 ⇒ 保持缺失，由 `required` 判定给出「需要贴 token」的明确提示。
   */
  let extraCookie = '';
  const rawToken = spec.localStorageTokenKey ? h.storage?.[spec.localStorageTokenKey] : undefined;
  if (rawToken) {
    try {
      const j = JSON.parse(rawToken) as { access_token?: string; token?: string };
      const t = String(j.access_token ?? j.token ?? '').trim();
      if (t) extraCookie = `token=${t}`;
    } catch {
      extraCookie = `token=${rawToken}`;
    }
  }
  const missing = spec.required.filter((n) => !names.has(n) && !(extraCookie && extraCookie.startsWith(`${n}=`)));
  const cookie = [h.cookies.map((c) => `${c.name}=${c.value}`).join('; '), extraCookie].filter(Boolean).join('; ');
  if (missing.length) {
    return {
      ok: true,
      platform,
      label: spec.label,
      loggedIn: false,
      count: h.cookies.length,
      missing,
    };
  }

  /**
   * `#944` **必须再让接口点头**，不能只看 cookie 名字齐不齐。
   * 实测反例：用户 UC 已扫码、`__puus` 在，`pc-api.uc.cn/…/member` 却回
   * `401 code:31004 token [st invalid]` —— 只看名字就会误标「已登录」。
   */
  const v = await verifyPanCookie(platform, cookie);
  const networkOnly = v.reason.startsWith('未校验（网络）');
  if (!v.ok && !networkOnly) {
    return {
      ok: true,
      platform,
      label: spec.label,
      loggedIn: false,
      verified: false,
      verifyReason: v.reason,
      count: h.cookies.length,
      error: v.reason,
    };
  }
  const cfg = loadTvboxCookies(dataDir);
  const byPan: PanCookies = { ...(cfg.byPan ?? {}), [platform]: cookie };
  saveTvboxCookies(dataDir, { ...cfg, byPan });
  return {
    ok: true,
    platform,
    label: spec.label,
    loggedIn: true,
    verified: v.ok,
    verifyReason: v.reason,
    count: h.cookies.length,
    cookieLen: cookie.length,
    saved: true,
  };
}

/**
 * `#944` **清除网盘登录**（换账号的唯一正确入口）。
 *
 * 三件事一起做，缺一件都会「清了还在」：
 *  ① 关窗；
 *  ② **删浏览器 profile** —— 否则下次「扫码登录」复用旧 profile，`harvest` 读回来的还是旧账号的
 *     cookie（用户换 UC 账号时最容易被这个坑住：看着重新扫了码，存的还是上一个人）；
 *  ③ 从 `byPan` 里删掉该平台并落盘 —— 注入链路立刻失效，源侧不会再拿旧凭证去撞。
 *
 * 返回 `hadCookie` 供 UI 区分「本来就没登录」和「刚清掉」。
 */
export async function clearPanLogin(
  platform: PanPlatform,
  dataDir: string,
): Promise<{ ok: boolean; hadCookie: boolean; profileCleared: boolean }> {
  await closePanLogin(platform);
  let profileCleared = false;
  try {
    profileCleared = await clearLoginBrowserData(panSessionId(platform));
  } catch {
    profileCleared = false;
  }
  const cfg = loadTvboxCookies(dataDir);
  const byPan: PanCookies = { ...(cfg.byPan ?? {}) };
  const hadCookie = Boolean(byPan[platform]);
  delete byPan[platform];
  saveTvboxCookies(dataDir, { ...cfg, byPan });
  return { ok: true, hadCookie, profileCleared };
}

/** 关闭登录窗（保留 profile：下次打开仍是登录态） */
export async function closePanLogin(platform: PanPlatform): Promise<void> {
  await closeLoginWindow(panSessionId(platform));
}
