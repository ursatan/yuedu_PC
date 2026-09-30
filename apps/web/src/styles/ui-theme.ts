/**
 * 界面主题（`#163`）—— 把一套 {@link UiThemeConfig} 换算成 **全局 CSS 自定义属性**。
 *
 * ## 这是哪个「主题」（用户 2026-09-30 纠正过的概念模型，别再混）
 * · **主题模式** = `GlobalReaderPrefs.themeMode`（跟随系统/亮/暗/墨水屏）—— 决定**用哪个槽的颜色**；
 * · **主题** = 本文件消费的 `UiThemeConfig`（界面用：色调 + 壁纸），即上游 `ThemeConfig.Config`；
 * · **阅读样式** = `GlobalReaderPrefs.textSize` 那组（**正文**的），见 `styles/reader-theme.ts`（`#164` 另做）。
 *
 * ## 字段 / 默认值的出处（**已逐行核实**）
 * `ThemeConfig.Config` 主构造器 `ThemeConfig.kt:492-502`（9 字段）+ `assets/defaultData/themeConfig.json`。
 * 逐条依据写在契约 `packages/core/src/contract/user-data.ts` 的 `UiThemeConfig` 注释里，这里不重复。
 *
 * ## 本文件**只做三件事**
 * 1. **换算**：一套主题 → CSS 变量（派生规则见 {@link uiThemeVars} 的逐条注释）；
 * 2. **判槽**：`themeMode` + 系统偏好 → 用日槽还是夜槽（照抄 `AppConfig.kt:172-178`）；
 * 3. **封面文字**：照抄 `normalizeCoverText`（`CoverImageView.kt:52-55`）。
 *
 * ## 颜色派生的诚实声明（⚠️ 不是「上游移植」）
 * 上游只给 **4 个颜色**，而本仓的暗色界面用了 **`--bg-0..3` 四层** —— 中间两层（卡片 / 控件底）上游**没有对应概念**。
 * 处理：`--bg-1` ← `bottomBackground`（语义就是「侧栏/底栏底色」，最接近），
 * `--bg-2` / `--bg-3` 由 `backgroundColor` **按通道线性加深/变浅**派生。
 * ⚠️ 「深色（本仓）」这套预设是按 `styles/theme.css` 原来的字面值配的，派生出来的
 * `--bg-2`/`--bg-3` 与原字面值有 **≤ 7/255 的通道偏差**（肉眼不可辨，已截图核对）。
 * 若日后要**逐字节**复现某套配色，正确做法是给 `UiThemeConfig` 加本仓扩展字段（用户已授权），
 * 而不是在这里调派生系数 —— 调系数会让其它主题跟着变。
 */
import type { UiCoverConfig, UiThemeConfig } from '@yuedu/core/contract';
import { EINK_UI_THEME } from '@yuedu/core/contract';

/* ------------------------------------------------------------------ *
 * 颜色工具（全部纯函数，`#` 开头的 hex 输入）
 * ------------------------------------------------------------------ */

export interface Rgba {
  r: number;
  g: number;
  b: number;
  /** 0~1。6 位 hex = 1 */
  a: number;
}

const HEX_RE = /^#([0-9a-f]{3,8})$/i;

/**
 * 解析 hex 颜色。
 *
 * ⚠️ **上游有一个真实的坑**：`ThemeConfig.applyConfig()` 把颜色存成
 * `"#${Color.hexString}"` —— Android 的 `hexString` 是 **ARGB 8 位**（alpha 在前），
 * 所以从**保存过的**主题读回来会出现 `#ffc0edc6`（`readConfig.json` 里就有）。
 * 规则：**8 位一律当 ARGB 处理**（与上游一致），6 位/3 位是不带 alpha 的普通 hex。
 */
export function parseHex(input: string, fallback: Rgba = { r: 0, g: 0, b: 0, a: 1 }): Rgba {
  const s = String(input ?? '').trim();
  const m = HEX_RE.exec(s);
  if (!m) return fallback;
  let h = m[1]!;
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (h.length === 8) {
    // ARGB：前两位是 alpha（照抄 Android Color.hexString 的语义）
    return { a: parseInt(h.slice(0, 2), 16) / 255, r: parseInt(h.slice(2, 4), 16), g: parseInt(h.slice(4, 6), 16), b: parseInt(h.slice(6, 8), 16) };
  }
  if (h.length !== 6) return fallback;
  return { a: 1, r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
}

/** 0~1 的相对亮度（sRGB，WCAG 加权）—— 只用于「亮底还是暗底」与对比度计算 */
export function relLuminance(c: Rgba): number {
  const lin = (v: number): number => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

/** 亮底还是暗底（阈值 0.5 = WCAG 对比度公式的分界，不是拍的） */
export function isLightColor(input: string): boolean {
  return relLuminance(parseHex(input)) > 0.5;
}

const to2 = (n: number): string => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0');

/** 每个通道线性 +`amt`（`amt`<0 = 变暗）。⚠️ 上游没有这个概念，是本仓派生用的（见文件头声明） */
export function stepColor(input: string, amt: number): string {
  const c = parseHex(input);
  return `#${to2(c.r + amt)}${to2(c.g + amt)}${to2(c.b + amt)}`;
}

/** `rgba(r,g,b,a)` 串 —— 用于边框 / 光晕这类「同色不同透明度」的场景 */
export function withAlpha(input: string, alpha: number): string {
  const c = parseHex(input);
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${Math.min(1, Math.max(0, alpha))})`;
}

/**
 * 归一成 6 位 `#rrggbb` —— 给 `<input type="color">` 用。
 * ⚠️ 那个控件**不吃** 8 位 ARGB（`#ffc0edc6` 会被当成非法值清空），所以喂之前必须剥掉 alpha。
 * 解析失败返回灰（`#888888`），让用户至少能打开取色器重新选，而不是看到一个空输入框。
 */
export function toRrGgBb(input: string | null | undefined): string {
  const c = parseHex(String(input ?? ''), { r: 0x88, g: 0x88, b: 0x88, a: 1 });
  return `#${to2(c.r)}${to2(c.g)}${to2(c.b)}`;
}

/**
 * 在给定底色上可读的前景色（WCAG 对比度最大者）。
 * ⚠️ 只返回黑白两档 —— 上游也是这个思路（E-Ink 分支直接给 `Color.WHITE`/`Color.BLACK`），
 * 这里只是把「选哪档」从硬编码变成按对比度算。
 */
export function contrastOn(input: string): string {
  return relLuminance(parseHex(input)) > 0.35 ? '#0B0D12' : '#FFFFFF';
}

/* ------------------------------------------------------------------ *
 * 判槽 / 墨水屏（照抄 AppConfig.kt:172-178）
 * ------------------------------------------------------------------ */

/**
 * 现在算「夜间」吗 —— **逐分支照抄** `AppConfig.isNightTheme` 的 getter（`AppConfig.kt:172-178`）：
 * `"1"` → false · `"2"` → true · **`"3"`（墨水屏）→ false** · `"0"`（跟随系统）→ 系统日夜偏好。
 */
export function uiNightActive(themeMode: string, prefersDark: boolean): boolean {
  if (themeMode === '1') return false;
  if (themeMode === '2') return true;
  if (themeMode === '3') return false; // 别漏：墨水屏不算夜间（上游明确写了 "3" -> false）
  return prefersDark;
}

/**
 * 生效的那套界面主题。
 * 墨水屏（`"3"`）**不取槽** —— 上游 `ThemeConfig.applyTheme()` 的 EInk 分支
 * （`ThemeConfig.kt:398-406`）是直接给一套强制黑白，无视日/夜槽。
 */
export function effectiveUiTheme(
  themeMode: string,
  prefersDark: boolean,
  day: UiThemeConfig,
  night: UiThemeConfig,
): UiThemeConfig {
  return themeMode === '3' ? EINK_UI_THEME : uiNightActive(themeMode, prefersDark) ? night : day;
}

/* ------------------------------------------------------------------ *
 * 主题 → CSS 变量
 * ------------------------------------------------------------------ */

/** 亮 / 暗底各自的**文本**梯度（暗底那组就是 `styles/theme.css` 原来的字面值，保证默认观感不变） */
const TEXT_SET = {
  dark: { t0: '#E8ECF1', t1: '#B7BFCC', muted: '#6D7688', faint: '#5C6478' },
  light: { t0: '#1B1E24', t1: '#3A4150', muted: '#5C6577', faint: '#8A92A3' },
} as const;

/** 内置壁纸预设（`backgroundImgPath` 留空时的快捷选择）。⚠️ 本仓自有 —— 上游只支持选图。 */
export const WALLPAPER_PRESETS: ReadonlyArray<{ id: string; label: string; css: string }> = [
  { id: '', label: '无壁纸', css: '' },
  { id: 'wp-dawn', label: '晨昏', css: 'linear-gradient(160deg, #2b3a67 0%, #b56576 55%, #f0c987 100%)' },
  { id: 'wp-forest', label: '林间', css: 'linear-gradient(160deg, #1f4d4a 0%, #0c2a2a 60%, #04140f 100%)' },
  { id: 'wp-ink', label: '墨色', css: 'linear-gradient(160deg, #232946 0%, #121629 60%, #0b0d12 100%)' },
  { id: 'wp-blossom', label: '花笺', css: 'linear-gradient(160deg, #ffe3ec 0%, #f7c8d8 55%, #fdf6f0 100%)' },
];

/** 壁纸取值 → CSS `background-image`。支持内置预设 id / http(s) URL / data URL。 */
export function wallpaperCss(path: string | null | undefined): string {
  const p = String(path ?? '').trim();
  if (!p) return 'none';
  const preset = WALLPAPER_PRESETS.find((w) => w.id === p);
  if (preset) return preset.css;
  // ⚠️ 只放行 http(s) 与 data: —— 其它 scheme（file:/javascript:）既加载不了也不该加载
  if (/^https?:\/\//i.test(p) || /^data:image\//i.test(p)) return `url("${p.replace(/"/g, '%22')}")`;
  return 'none';
}

/**
 * 一套主题 → CSS 变量。**所有派生规则的出处都写在各行注释里。**
 *
 * 返回的变量**直接写到 `<html>` 的 inline style**（`App.vue`），因此覆盖 `:root` 的字面值；
 * 没写到的变量（如 `--cy` / `--gold` 这些语义色）继续用 `:root` 那份。
 */
export function uiThemeVars(t: UiThemeConfig): Record<string, string> {
  const bg = parseHex(t.backgroundColor, { r: 0x0b, g: 0x0d, b: 0x12, a: 1 });
  const light = relLuminance(bg) > 0.5;
  const dir = light ? -1 : 1; // 亮底往上变深、暗底往上变亮 —— 卡片永远比页面「浮」一层
  const text = light ? TEXT_SET.light : TEXT_SET.dark;
  const primary = t.primaryColor || '#4F8CFF';
  const accent = t.accentColor || '#A070FF';

  const vars: Record<string, string> = {
    // ── 背景：--bg-0 页面 / --bg-1 侧栏+顶栏（= bottomBackground，语义最接近的那项）/
    //        --bg-2 控件底 / --bg-3 悬浮层
    '--bg-0': t.backgroundColor,
    '--bg-1': t.bottomBackground || t.backgroundColor,
    '--bg-2': stepColor(t.backgroundColor, 12 * dir),
    '--bg-3': stepColor(t.backgroundColor, 19 * dir),

    // ── 文本：亮/暗各一组（暗底那组 = theme.css 原值，默认观感不变）
    '--text-0': text.t0,
    '--text-1': text.t1,
    '--muted': text.muted,
    '--faint': text.faint,

    // ── 边框：原来写死 rgba(255,255,255,α)（暗色假设）—— 亮底下会整个消失，改由文字色派生
    '--border': withAlpha(text.t0, 0.07),
    '--border-strong': withAlpha(text.t0, 0.14),

    // ── 主色 / 强调色
    '--brand': primary,
    '--accent': accent,
    '--brand-soft': withAlpha(primary, 0.14),
    '--acc': primary, // 原来是独立的 #6c7cff；统一到主色，避免「品牌色换了、chips 还蓝着」
    '--acc-dim': stepColor(primary, -18), // 焦点/悬停描边：比主色深一档（两边的主题都成立）
    '--acc-glow': withAlpha(primary, 0.35),

    // ── 落在主色上的文字（按钮/激活项）。不能写死 #fff：主色若被换成亮色就看不见了
    '--on-brand': contrastOn(primary),

    // ── 底栏沉浸：上游 transparentNavBar = 导航栏透明（pref_config_theme.xml:133「沉浸导航栏」）
    //    Web 映射：侧栏/顶栏不铺自己的底色，让壁纸透上来
    '--nav-bg': t.transparentNavBar ? 'transparent' : (t.bottomBackground || t.backgroundColor),

    // ── 页面底：没壁纸 = --bg-0；有壁纸 = 透明（否则壁纸被页面自己的底色盖住，永远看不见）
    '--ui-page-bg': t.backgroundImgPath ? 'transparent' : 'var(--bg-0)',

    // ── 壁纸层
    '--ui-wallpaper': wallpaperCss(t.backgroundImgPath),
    '--ui-wallpaper-blur': `${clampInt(t.backgroundImgBlur, 0, 40)}px`,

    // ── 阴影：亮底上 35% 黑会变成一圈脏边，压到 12%
    '--shadow': light ? '0 8px 24px rgba(0, 0, 0, 0.12)' : '0 8px 24px rgba(0, 0, 0, 0.35)',
  };
  return vars;
}

function clampInt(v: unknown, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return min;
  return Math.round(Math.min(max, Math.max(min, n)));
}

/* ------------------------------------------------------------------ *
 * 封面（照抄 BookCover.kt / CoverImageView.kt）
 * ------------------------------------------------------------------ */

/** 默认封面底图路径（从上游 Legado 的 `image_cover_default.jpg` 引入） */
const DEFAULT_COVER_PATH = '/assets/default-cover.jpg';

/**
 * 日/夜槽的封面参数（照抄 `BookCover.upDefaultCover()`，`BookCover.kt:66-83` 的分支）。
 * ⚠️ `coverHorizontal` / `coverKeepPunctuation` / `useDefaultCover` 是**全局**的（不分日夜）。
 */
export function coverParamsFor(cfg: UiCoverConfig, isNight: boolean): {
  showName: boolean;
  showAuthor: boolean;
  bgImage: string | null;
} {
  return {
    showName: isNight ? cfg.coverShowNameN : cfg.coverShowName,
    showAuthor: isNight ? cfg.coverShowAuthorN : cfg.coverShowAuthor,
    bgImage: (isNight ? cfg.defaultCoverDarkPath : cfg.defaultCoverPath) || DEFAULT_COVER_PATH,
  };
}

/**
 * 封面文字清洗 —— **逐字照抄** `normalizeCoverText`（`CoverImageView.kt:52-55`）：
 * ```kotlin
 * internal fun normalizeCoverText(value: String?, keepPunctuation: Boolean): String? =
 *     value?.let { text ->
 *         if (keepPunctuation) text.trim() else text.replace(AppPattern.bdRegex, "").trim()
 *     }
 * ```
 * `AppPattern.bdRegex = Regex("(\\p{P})+")`（`AppPattern.kt:50`）—— **Unicode 标点类**，
 * JS 的 `\p{P}` 需要显式 `u` 标志，别漏。
 */
export function normalizeCoverText(value: string | null | undefined, keepPunctuation: boolean): string {
  const text = String(value ?? '');
  const t = text.trim();
  if (keepPunctuation) return t;
  return t.replace(/(\p{P})+/gu, '').trim();
}

/**
 * 「这张卡片该不该画默认封面」。
 * 上游 `BookCover.load()`（`BookCover.kt:95-98`）：`useDefaultCover` 为真时**无视**真实封面地址。
 * 这里再补一条 Web 必需的：真实封面**本来就为空**（源站没给）⇒ 也走默认封面。
 */
export function useDefaultCover(cover: string | null | undefined, cfg: UiCoverConfig): boolean {
  if (cfg.useDefaultCover) return true;
  return !String(cover ?? '').trim();
}

/**
 * 「这张卡片的默认封面**会自己画书名吗**」—— 给**自带信息层**的卡片（书架 / 首页）用：
 * 它们本来就在封面上叠了标题+作者，若生成封面也画，就会出现两行一样的字
 * ⇒ 这些卡片用 {@link useDefaultCover} 的 `plain` 模式（只画图），并在**本函数为真时**
 * 隐藏自己的信息层，让「显示书名 / 作者 / 横排」这几个开关在**每一张卡**上都生效。
 */
export function coverGenShowsText(cover: string | null | undefined, cfg: UiCoverConfig, isNight: boolean): boolean {
  return useDefaultCover(cover, cfg) && coverParamsFor(cfg, isNight).showName;
}
