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
import { closeLoginWindow, harvestLoginCookies, loginWindowStatus, openLoginWindow } from './browser-login';

export interface PanPlatformSpec {
  label: string;
  /** 登录页（用户在这里用手机扫码） */
  url: string;
  /** cookie 域名后缀（读 cookie 时按它筛） */
  hosts: string[];
  /** 登录成功的判断：至少要有这些 cookie 之一 */
  required: string[];
}

export const PAN_PLATFORMS: Record<PanPlatform, PanPlatformSpec> = {
  quark: {
    label: '夸克网盘',
    url: 'https://pan.quark.cn/',
    hosts: ['quark.cn'],
    // 夸克 Web 登录态的几个关键 cookie（`__puus` 是网盘 API 真正认的那个）
    required: ['__puus', '__pus'],
  },
  uc: {
    label: 'UC 网盘',
    /**
     * ⚠️ **不能直接开 `https://drive.uc.cn/`**：那是**客户端下载落地页**
     * （用户实测：扫码登录打开的是「下载 App」页面，根本没有二维码）。
     * 网页版的登录入口在 `/account/wxlogin` —— 落地页里的「扫码登录」按钮就指向它，
     * 打开后是 UC 的账号登录（二维码/微信扫码），登录完成再进网盘。
     */
    url: 'https://drive.uc.cn/account/wxlogin',
    hosts: ['uc.cn'],
    required: ['__puus', '__pus'],
  },
  baidu: {
    label: '百度网盘',
    url: 'https://pan.baidu.com/',
    hosts: ['baidu.com'],
    required: ['BDUSS', 'STOKEN'],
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
  error?: string;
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
  const h = await harvestLoginCookies(panSessionId(platform), spec.hosts);
  if (!h.ok) return { ok: false, platform, label: spec.label, loggedIn: false, count: 0, error: h.error };

  const names = new Set(h.cookies.map((c) => c.name));
  const missing = spec.required.filter((n) => !names.has(n));
  const cookie = h.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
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

  const cfg = loadTvboxCookies(dataDir);
  const byPan: PanCookies = { ...(cfg.byPan ?? {}), [platform]: cookie };
  saveTvboxCookies(dataDir, { ...cfg, byPan });
  return {
    ok: true,
    platform,
    label: spec.label,
    loggedIn: true,
    count: h.cookies.length,
    cookieLen: cookie.length,
    saved: true,
  };
}

/** 关闭登录窗（保留 profile：下次打开仍是登录态） */
export async function closePanLogin(platform: PanPlatform): Promise<void> {
  await closeLoginWindow(panSessionId(platform));
}
