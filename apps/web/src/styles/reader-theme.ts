/**
 * 阅读主题（`#145`）—— `themeMode` **4 档** + 颜色 **3 套**。
 *
 * ## 为什么是「4 档 + 3 套」（**已在上游逐行核实，不是推断**）
 * 1. 档位来自 `arrays.xml:71-76` 的 `theme_mode`（4 项）：
 *    `Follow system` / `Bright mode` / `Dark mode` / `E-Ink mode`；
 *    存的是**字符串** `"0"`~`"3"`（`AppConfig.kt:52` `getPrefString(PreferKey.themeMode, "0")`）。
 * 2. 颜色只有 **3 套**，因为「跟随系统」是**不独立的一套** —— 它由系统日夜间接落到亮/暗：
 *    `ThemeConfig.getTheme()`（`ThemeConfig.kt:60-64`）=
 *    `isEInkMode -> EInk` / `isNightTheme -> Dark` / `else -> Light`。
 * 3. 阅读正文取色是**同一个三分支**，见 `ReadBookConfig.Config.curTextColor()`
 *    （`ReadBookConfig.kt:1008-1017`）：`isEInkMode -> …EInk` / `isNightTheme -> …Night` / `else -> 白天`。
 *    ⇒ 所以「跟随系统」直接复用 `prefers-color-scheme` 在**暖亮 / 暗**之间选，**不新增第四套颜色**。
 *
 * ## 颜色值出处
 * 逐条照抄上游 `ReadBookConfig.Config` 主构造器的 **Kotlin 默认值**（`ReadBookConfig.kt:870-885`）：
 * `bgStr #EEEEEE` / `bgStrNight #000000` / `bgStrEInk #FFFFFF`、
 * `textColor #3E3D3B` / `textColorNight #ADADAD` / `textColorEInk #000000`、
 * `textAccentColor #E53935` / `textAccentColorNight #FE4D55` / `textAccentColorEInk #000000`。
 *
 * ⚠️ 上游这些值在 `assets/defaultData/readConfig.json` 里还会被 6 条**命名主题**
 * （`微信读书` / `预设1`~`预设5`）覆盖；本仓这一期**不做命名主题**（见契约 `GlobalReaderPrefs` 的说明），
 * 因此用 `Config()` 这组 Kotlin 默认值作为唯一基准。
 *
 * ⚠️ 注意上游是 **ARGB**（例：`#ffc0edc6` = alpha `ff` + `c0edc6`）；`Config()` 这组默认值都是 6 位，
 * 但若日后接入命名主题，**必须先剥掉 alpha 前两位再交给 CSS**。
 */
import type { GlobalReaderPrefs } from '@yuedu/core/contract';

/** 与契约 `GlobalReaderPrefs.themeMode` 同一类型（这里再导一次，免得调用方到处 import 契约） */
export type ReaderThemeMode = GlobalReaderPrefs['themeMode'];

/** 实际生效的颜色集：跟随系统会先落到 day 或 night */
export type ReaderColorSet = 'day' | 'night' | 'eink';

/** 4 档，顺序与文案照抄 `arrays.xml:71-76` 的 `theme_mode` */
export const READER_THEME_MODES: ReadonlyArray<{
  value: ReaderThemeMode;
  label: string;
  hint: string;
}> = [
  { value: '0', label: '跟随系统', hint: '按系统的浅色/深色偏好自动切换（上游 theme_mode[0]）' },
  { value: '1', label: '亮色', hint: '上游 theme_mode[1] Bright mode' },
  { value: '2', label: '暗色', hint: '上游 theme_mode[2] Dark mode' },
  { value: '3', label: '墨水屏', hint: '上游 theme_mode[3] E-Ink mode（纯黑白，为墨水屏省刷新）' },
];

/** 三套颜色（`ReadBookConfig.kt:870-885` 的 `Config()` 默认值） */
export const READER_COLORS: Record<ReaderColorSet, { bg: string; text: string; accent: string }> = {
  // :870 / :880 / :883
  day: { bg: '#EEEEEE', text: '#3E3D3B', accent: '#E53935' },
  // :871 / :881 / :884
  night: { bg: '#000000', text: '#ADADAD', accent: '#FE4D55' },
  // :872 / :882 / :885
  eink: { bg: '#FFFFFF', text: '#000000', accent: '#000000' },
};

/** 是不是合法的 `themeMode`（用于把脏值挡在门外，见 {@link normalizeThemeMode}） */
export function isReaderThemeMode(v: unknown): v is ReaderThemeMode {
  return v === '0' || v === '1' || v === '2' || v === '3';
}

/**
 * `themeMode` → 实际颜色集。
 * `prefersDark` 由调用方从 `matchMedia('(prefers-color-scheme: dark)')` 传入
 * （只在 `mode === '0'` 时用得上，对应上游的 `AppConfig.isNightTheme`）。
 */
export function readerColorSet(mode: ReaderThemeMode, prefersDark: boolean): ReaderColorSet {
  if (mode === '1') return 'day';
  if (mode === '2') return 'night';
  if (mode === '3') return 'eink';
  return prefersDark ? 'night' : 'day'; // '0' 跟随系统 ⇒ 上游就是「不新增一套」
}

/**
 * 把**旧值**（`'dark'` / `'sepia'`）或任何脏值规范成 `themeMode`。
 *
 * 迁移规则（`#145` 定，已写进契约的映射表）：
 *  · `'dark'` → `'2'` 暗色；
 *  · `'sepia'` → `'1'` 亮色 —— ⚠️ **不是等价映射**：上游 `themeMode` 只有 4 档、**没有 sepia**，
 *    我们不发明第 5 档 ⇒ 旧的暖米色观感会变成亮色。上游 `预设2`（`bgStr #DDC090` / `textColor #3E3422`）
 *    才是那个暖色档，等做「命名主题」时再找回来。
 *  · 其它 → `'0'`（跟随系统，即契约默认值）。
 */
export function normalizeThemeMode(v: unknown): ReaderThemeMode {
  if (isReaderThemeMode(v)) return v;
  if (v === 'dark') return '2';
  if (v === 'sepia') return '1';
  return '0';
}

/** 排版项（契约里那 9 个的一小组；只取渲染正文用得到的） */
export type ReaderTypography = Pick<
  GlobalReaderPrefs,
  | 'textSize'
  | 'titleSize'
  | 'textBold'
  | 'letterSpacing'
  | 'lineSpacingExtra'
  | 'paragraphSpacing'
  | 'paragraphIndent'
  | 'textFont'
  | 'titleFont'
>;

/**
 * 把排版项换算成一组 CSS 自定义属性（挂在 `.rd-content` 上，具体样式在组件 CSS 里消费）。
 *
 * ⚠️ 单位换算是**有意近似**，每条都写了理由：
 *  · `textSize` —— Android `TextPaint.textSize` 本来就是 px 语义 ⇒ 直接 `px`。
 *  · `lineSpacingExtra` —— 上游是「**行高之外的增量**」（`Config.kt:893`）⇒ CSS 写
 *    `calc(1em + 12px)`（`1em` 即字号本身），**不要**当成 `line-height` 的数值。
 *  · `letterSpacing` —— Android 是 **em** ⇒ CSS `em`。
 *  · `paragraphIndent` —— 上游是**字符串**（默认两个全角空格），直接前置到段落文本；
 *    Web 用 CSS `text-indent` 等价表达（首次缩进、不污染复制出来的文本）。
 *    长度按 `em` 计（CJK 全角字宽 ≈ 1em）⇒ 2 个全角空格 → `2em`。
 *  · `textBold` —— 0/1/2 三档映射到 CSS `font-weight`，**不是布尔**。
 */
export function readerContentVars(p: ReaderTypography): Record<string, string> {
  const vars: Record<string, string> = {
    '--rd-fs': `${clampNum(p.textSize, 8, 80, 20)}px`,
    '--rd-lh': `calc(1em + ${clampNum(p.lineSpacingExtra, 0, 200, 12)}px)`,
    '--rd-ls': `${clampNum(p.letterSpacing, -0.2, 2, 0.1)}em`,
    '--rd-ps': `${clampNum(p.paragraphSpacing, 0, 200, 2)}px`,
    '--rd-indent': `${Math.max(0, Math.min(8, String(p.paragraphIndent ?? '').length))}em`,
    '--rd-fw': String(boldWeight(p.textBold)),
  };
  // 字体：空串 = 系统默认（上游语义）⇒ 不写这个变量，让 CSS 用继承值
  const textFont = String(p.textFont ?? '').trim();
  if (textFont) vars['--rd-font'] = cssFontFamily(textFont);
  // 标题字体：上游「空 = 跟随正文字体」⇒ 也回落到正文那一条
  const titleFont = String(p.titleFont ?? '').trim();
  vars['--rd-title-font'] = titleFont ? cssFontFamily(titleFont) : textFont ? cssFontFamily(textFont) : 'inherit';
  // 标题字号：上游 `titleSize = 0` 是「不单独设置」的哨兵（`Config.kt:897`）⇒ 跟随正文
  const titleSize = Number(p.titleSize);
  vars['--rd-title-fs'] = titleSize > 0 ? `${clampNum(titleSize, 8, 120, titleSize)}px` : 'inherit';
  return vars;
}

/** `textBold`：0 正常 / 1 粗体 / 2 细体（`ReadBookConfig.kt:890`） */
export function boldWeight(textBold: unknown): number {
  if (Number(textBold) === 1) return 700;
  if (Number(textBold) === 2) return 300;
  return 400;
}

/**
 * 把上游的「字体名」变成可用的 CSS `font-family`。
 * ⚠️ 上游存的是**用户设备上的字体名**（`Config.textFont`），浏览器里大概率没有那个字体；
 * 因此**总是追加一串通用回退**，避免整段文字变成衬线/方块。
 * 字体名里可能带引号或逗号（用户直接粘 font-family 串）⇒ 原样透传 + 回退兜底。
 */
export function cssFontFamily(name: string): string {
  const n = name.trim();
  // 已经像一整串 font-family（含逗号）就原样用，只补回退
  return `${n}, system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif`;
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  // ★ 必须先把「没给」与「数值 0」分开：`Number(null) === 0`、`Number('') === 0`，
  //   它们会被 clamp 到**下限**（如字号 8px）—— 看起来像「尊重用户设置」，实际是静默改小。
  //   显式 null 在 JSON 往返里很常见（服务端 merge 后可能出现）。
  if (v === null || v === undefined || typeof v === 'boolean') return fallback;
  if (typeof v === 'string' && v.trim() === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
