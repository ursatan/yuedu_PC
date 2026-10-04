/**
 * 高亮标记样式（上游 `HighlightStyle.kt` 的 Web 子集，`#146` 起用，`#256` 扩充为「一期」）。
 *
 * ## 与「阅读样式的下划线」是**两套东西**（用户 `#256` 点名：独立一套配置，不与全局下划线混用）
 * · **阅读样式的下划线**（`GlobalReaderPrefs.underlineMode/underlineColor/underlineWidth/underlineDistance`）
 *   作用在 **整行正文 / 标题**上，是**全局**的（`#164` 移植，见 `utils/reader-style.ts`）。
 * · **高亮的样式**作用在**某一条高亮**上，存在 `BookHighlight.style`（**每条的 JSON**）。
 * 两者**互不读写**：这里只产出「绑到某个 `<span class="rd-hl">` 上的 CSS」，
 * 绝不去碰 `prefs.underline*`（上游同理：`TextLine.kt` 的全局下划线走另一条绘制通道）。
 *
 * ## 一期范围（`#256`）与「后续迭代」的边界
 * 一期：底色（含 4 种形状）/ 文字色 / 粗体 / 斜体 / 下划线（线型+颜色+粗细+距离）/ 删除线。
 * 后续（`#258`）：文字阴影 / 外发光、方框着重框（`box`）、着重号（`emphasis`）、字体（`fontPath`）、
 *   以及**删除线的颜色**（上游 `strike: Deco(color)` 是带色的；一期只做开关，颜色归 `#258`）。
 *
 * ## 上游字段对照（`HighlightStyle.kt:6-18`，11 个字段）
 * | 上游 | 本仓一期 | 说明 |
 * |---|---|---|
 * | `fill: Int` | `fill: string` | 上游 ARGB 整数，本仓用 CSS 颜色串 |
 * | `fillShape: FillShape?` | `fillShape` | 上游 6 种，一期 4 种（`HALF`/`BASELINE` 归 `#258`） |
 * | `textColor: Int` | `textColor: string\|null` | `null` = 不改文字色（上游 `0`） |
 * | `bold` / `italic` | 同名 | 一期只做**开**（上游 `merge` 也是「一旦置上就不会被覆盖掉」） |
 * | `underline: Underline?` | `underline: {kind,color,width,distance}\|null` | 一期做全 |
 * | `strike: Deco?` | `strike: boolean` | 一期只做开关 |
 * | `box` / `emphasis` / `shadow` / `fontPath` | — | 归 `#258` |
 */

/** 底色形状（上游 `HighlightStyle.FillShape` 的 4/6 种） */
export type HighlightFillShape = 'rectangle' | 'rounded' | 'pill' | 'marker';

/** 下划线线型（上游 `HighlightStyle.Kind`，5 种全收） */
export type HighlightUnderlineKind = 'solid' | 'wavy' | 'dashed' | 'dotted' | 'double';

/**
 * 下划线通道（上游 `HighlightStyle.Underline.kt:19-57`）。
 *
 * ★ `width <= 0` ⇒ **不画**（上游 `TextLine.kt:288` 的判据，不是「画一条最细的」）。
 * ★ `distance` = 下划线与基线之间的距离 ⇒ CSS 的 `text-underline-offset`。
 */
export interface HighlightUnderline {
  kind: HighlightUnderlineKind;
  /** 线色。`null` = 跟随文字色（上游 `color = 0`） */
  color?: string | null;
  /** 粗细 px。上游 `DEFAULT_WIDTH = 1`，范围 `0..10` */
  width?: number | null;
  /** 与基线的距离 px。上游 `DEFAULT_DISTANCE = 0`，范围 `0..30` */
  distance?: number | null;
}

export interface HighlightStyleView {
  /** 底色。null/undefined = 不画底色 */
  fill?: string | null;
  /** 底色形状。缺省 = `rectangle`（上游 `resolvedFillShape`） */
  fillShape?: HighlightFillShape;
  /** 文字色。null/undefined = 不改文字色 */
  textColor?: string | null;
  /** 下划线通道。null/undefined = 不画 */
  underline?: HighlightUnderline | null;
  /** 删除线（一期只做开关，颜色归 `#258`） */
  strike?: boolean;
  bold?: boolean;
  italic?: boolean;
}

export const HIGHLIGHT_STYLE_EMPTY: HighlightStyleView = {
  fill: null,
  fillShape: 'rectangle',
  textColor: null,
  underline: null,
  strike: false,
  bold: false,
  italic: false,
};

/**
 * 「没有样式」时**渲染**用的默认样式（上游 `visibleHighlightStyle()`，
 * `ReadBookActivity.kt:3017-3019`：`style?.takeUnless { it.isEmpty } ?: HighlightStyles.presets.first()`）。
 *
 * ★ 为什么默认**带**下划线（本仓与上游 presets[0] 的唯一有意差异）：
 *   本仓正文有三套底色（亮 / 暗 / 墨水屏，`#145`）。纯半透明底色在**墨水屏（白底）**上对比度不足，
 *   用户会以为「没划上」—— 这是 `#146` 加 `border-bottom` 的原始理由，`#256` 把它**显式化**成
 *   「下划线通道的一条实线」，于是它可被用户改掉，而不是一条拆不掉的硬编码边框。
 */
export const HIGHLIGHT_STYLE_DEFAULT: HighlightStyleView = {
  fill: 'rgba(255,193,7,.28)',
  fillShape: 'rounded',
  textColor: null,
  underline: { kind: 'solid', color: 'rgba(255,152,0,.85)', width: 1, distance: 1 },
  strike: false,
  bold: false,
  italic: false,
};

const FILL_SHAPES: readonly HighlightFillShape[] = ['rectangle', 'rounded', 'pill', 'marker'];
const UNDERLINE_KINDS: readonly HighlightUnderlineKind[] = ['solid', 'wavy', 'dashed', 'dotted', 'double'];

function isFillShape(v: unknown): v is HighlightFillShape {
  return typeof v === 'string' && (FILL_SHAPES as readonly string[]).includes(v);
}
function isUnderlineKind(v: unknown): v is HighlightUnderlineKind {
  return typeof v === 'string' && (UNDERLINE_KINDS as readonly string[]).includes(v);
}

function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * 解析下划线通道，**兼容 `#146`~`#255` 落库的旧形态**。
 *
 * ★★ 旧数据里 `underline` 是**字符串**（`"wavy"`，见 `#146` 的实现）而新模型是对象 ——
 *   不做这层兼容，用户已有的高亮会在升级后**下划线整条消失**（`parseHighlightStyle` 会把它判成
 *   「不是字符串也不是合法对象 ⇒ null」），且**不报任何错**。这类「静默丢用户数据」是本仓反复踩的坑。
 */
function parseUnderline(v: unknown): HighlightUnderline | null {
  if (v === null || v === undefined) return null;
  // 旧形态：`"wavy"` / `"solid"` / …（字符串即线型）
  if (typeof v === 'string') {
    return isUnderlineKind(v) ? { kind: v, color: null, width: null, distance: null } : null;
  }
  if (typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  return {
    kind: isUnderlineKind(o.kind) ? o.kind : 'solid',
    color: typeof o.color === 'string' ? o.color : null,
    width: numOrNull(o.width),
    distance: numOrNull(o.distance),
  };
}

/** 兜底解析：脏数据一律回落到空样式，别让一条坏 JSON 把整章渲染炸掉 */
export function parseHighlightStyle(json: string | null | undefined): HighlightStyleView {
  if (!json) return { ...HIGHLIGHT_STYLE_EMPTY };
  try {
    const o = JSON.parse(json) as Record<string, unknown> | null;
    if (!o || typeof o !== 'object' || Array.isArray(o)) return { ...HIGHLIGHT_STYLE_EMPTY };
    return {
      fill: typeof o.fill === 'string' ? o.fill : null,
      fillShape: isFillShape(o.fillShape) ? o.fillShape : 'rectangle',
      textColor: typeof o.textColor === 'string' ? o.textColor : null,
      underline: parseUnderline(o.underline),
      strike: !!o.strike,
      bold: !!o.bold,
      italic: !!o.italic,
    };
  } catch {
    return { ...HIGHLIGHT_STYLE_EMPTY };
  }
}

/**
 * 「这条样式上有没有东西」—— 上游 `HighlightStyle.isEmpty`（`HighlightStyle.kt:91-94`）。
 * 判据是**逐通道**看，不是「JSON 是不是空串」：`{"bold":false}` 与 `''` 都算空。
 */
export function isHighlightStyleEmpty(s: HighlightStyleView | null | undefined): boolean {
  return !(
    s?.fill
    || s?.textColor
    || s?.underline
    || s?.strike
    || s?.bold
    || s?.italic
  );
}

/** 渲染时用的样式：空的回落到 {@link HIGHLIGHT_STYLE_DEFAULT}（上游 `visibleHighlightStyle`） */
export function visibleHighlightStyle(s: HighlightStyleView | null | undefined): HighlightStyleView {
  return isHighlightStyleEmpty(s) ? { ...HIGHLIGHT_STYLE_DEFAULT } : (s as HighlightStyleView);
}

/** 归一化：把越界/非法值收进合法区间（上游 `normalized()`） */
export function normalizeHighlightStyle(s: HighlightStyleView): HighlightStyleView {
  const ul = s.underline;
  return {
    ...HIGHLIGHT_STYLE_EMPTY,
    ...s,
    fillShape: isFillShape(s.fillShape) ? s.fillShape : 'rectangle',
    underline: ul
      ? {
        kind: isUnderlineKind(ul.kind) ? ul.kind : 'solid',
        color: typeof ul.color === 'string' ? ul.color : null,
        width: clampOrNull(ul.width, 0, 10),
        distance: clampOrNull(ul.distance, 0, 30),
      }
      : null,
  };
}

function clampOrNull(v: number | null | undefined, lo: number, hi: number): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  return Math.min(hi, Math.max(lo, v));
}

export function serializeHighlightStyle(s: HighlightStyleView): string {
  return JSON.stringify(normalizeHighlightStyle(s));
}

/**
 * 样式 → CSS（渲染时绑到 `<span class="rd-hl">` 上）。
 *
 * ## 两个如实说明的近似（不是 bug，是 CSS 表达力的边界）
 * ① `text-decoration-style` / `-thickness` / `-color` 是**整条装饰线共用**的
 *    ⇒ 同时开了「波浪下划线 + 删除线」时，删除线也会变成波浪（规范如此，无解）。
 * ② 形状靠 `border-radius`（+ `padding`）近似，**不是上游的 `Path` 绘制**
 *    （上游 `HighlightGeometry` 是自绘路径，Web 端没有等价物）。
 */
export function highlightStyleVars(s: HighlightStyleView | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (s?.fill) out['background'] = s.fill;
  if (s?.textColor) out['color'] = s.textColor;

  const ul = s?.underline ?? null;
  // ★ `width <= 0` ⇒ 不画下划线（上游 `TextLine.kt:288`），不是「画一条 0px 的线」
  const drawUnderline = !!ul && (ul.width === null || ul.width === undefined || ul.width > 0);

  const lines: string[] = [];
  if (drawUnderline) lines.push('underline');
  if (s?.strike) lines.push('line-through');
  if (lines.length) {
    out['text-decoration-line'] = lines.join(' ');
    // 线型只有下划线这一通道有（删除线恒实线）⇒ 没开下划线时固定 solid
    out['text-decoration-style'] = drawUnderline && ul ? ul.kind : 'solid';
    if (drawUnderline && ul?.color) out['text-decoration-color'] = ul.color;
    if (drawUnderline && ul?.width) out['text-decoration-thickness'] = `${ul.width}px`;
    if (drawUnderline && ul?.distance) out['text-underline-offset'] = `${ul.distance}px`;
  }

  if (s?.bold) out['font-weight'] = '700';
  if (s?.italic) out['font-style'] = 'italic';
  return out;
}

/** 给 `<span>` 用的额外 class（形状 / 有没有底色，方便 CSS 只写一次） */
export function highlightClass(s: HighlightStyleView | null | undefined): string[] {
  const out: string[] = [];
  if (s?.fill) out.push('rd-hl-has-fill');
  if (s?.underline) out.push('rd-hl-underline');
  if (s?.strike) out.push('rd-hl-strike');
  if (s?.bold) out.push('rd-hl-bold');
  if (s?.italic) out.push('rd-hl-italic');
  out.push(`rd-hl-shape-${isFillShape(s?.fillShape) ? s!.fillShape : 'rectangle'}`);
  return out;
}

/* ------------------------------------------------------------------ *
 * 界面用的档位 / 调色板（上游 `HighlightColors.kt` + `HighlightStyles.kt`）
 * ------------------------------------------------------------------ */

/** 可选的底色形状（用户口径：矩形 / 圆角 / 胶囊 / 马克笔） */
export const HIGHLIGHT_FILL_SHAPES: ReadonlyArray<{ value: HighlightFillShape; label: string }> = [
  { value: 'rectangle', label: '矩形' },
  { value: 'rounded', label: '圆角' },
  { value: 'pill', label: '胶囊' },
  { value: 'marker', label: '马克笔' },
];

/** 界面里可选的下划线档位 */
export const HIGHLIGHT_UNDERLINE_OPTIONS: ReadonlyArray<{ value: HighlightUnderlineKind | null; label: string }> = [
  { value: null, label: '无' },
  { value: 'solid', label: '实线' },
  { value: 'wavy', label: '波浪' },
  { value: 'dashed', label: '虚线' },
  { value: 'dotted', label: '点线' },
  { value: 'double', label: '双线' },
];

/**
 * 底色色板 —— **照抄上游 `HighlightColors.bg`**（`HighlightColors.kt:4-10`）的 5 个 ARGB。
 * 上游是 `0x80RRGGBB`（alpha = 0x80）⇒ 这里写成 `rgba(r,g,b,.5)`。
 */
export const HIGHLIGHT_BG_SWATCHES: readonly string[] = [
  'rgba(255,241,118,.5)', // 0x80FFF176
  'rgba(174,213,129,.5)', // 0x80AED581
  'rgba(79,195,247,.5)', // 0x804FC3F7
  'rgba(240,98,146,.5)', // 0x80F06292
  'rgba(255,183,77,.5)', // 0x80FFB74D
];

/** 文字色色板 —— 照抄上游 `HighlightColors.text`（`HighlightColors.kt:12-18`，不透明 5 色） */
export const HIGHLIGHT_TEXT_SWATCHES: readonly string[] = [
  '#d32f2f', // 0xFFD32F2F
  '#1976d2', // 0xFF1976D2
  '#388e3c', // 0xFF388E3C
  '#f57c00', // 0xFFF57C00
  '#7b1fa2', // 0xFF7B1FA2
];

/** 下划线色板（与文字色同源；另给一个「跟随文字色」= `null` 的入口由界面单独给） */
export const HIGHLIGHT_LINE_SWATCHES: readonly string[] = [
  '#e53935', // 0xFFE53935（上游 presets 的波浪线色）
  '#1e88e5', // 0xFF1E88E5（上游 presets 的实线色）
  '#9e9e9e', // 0xFF9E9E9E
  '#388e3c',
  '#f57c00',
];

/**
 * 样式预设（上游 `HighlightStyles.presets`，`HighlightStyles.kt:8-25`）。
 *
 * ★ 上游是 **7** 条，第 7 条是 `emphasis`（着重号）⇒ 属 `#258` ⇒ 一期 **6** 条。
 * ★ 第 3 条上游带 `fillShape = HALF`（下半部分），一期不提供该形状 ⇒ 换成 `marker`，
 *   并在注释里记明这次替换（不假装它还是 HALF）。
 */
export const HIGHLIGHT_PRESETS: ReadonlyArray<{ label: string; style: HighlightStyleView }> = [
  { label: '黄底', style: { ...HIGHLIGHT_STYLE_EMPTY, fill: 'rgba(255,241,118,.5)', fillShape: 'rounded' } },
  { label: '蓝底', style: { ...HIGHLIGHT_STYLE_EMPTY, fill: 'rgba(79,195,247,.5)', fillShape: 'rounded' } },
  { label: '绿底', style: { ...HIGHLIGHT_STYLE_EMPTY, fill: 'rgba(105,240,174,.5)', fillShape: 'marker' } },
  { label: '红波浪', style: { ...HIGHLIGHT_STYLE_EMPTY, underline: { kind: 'wavy', color: '#e53935', width: 1, distance: 2 } } },
  { label: '蓝线加粗', style: { ...HIGHLIGHT_STYLE_EMPTY, bold: true, underline: { kind: 'solid', color: '#1e88e5', width: 2, distance: 2 } } },
  { label: '灰删除线', style: { ...HIGHLIGHT_STYLE_EMPTY, strike: true } },
];
