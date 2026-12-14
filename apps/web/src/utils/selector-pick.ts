/**
 * `#1022` 写源向导（P2-1）：**选择器稳定性打分 + 列表交集**的唯一实现。
 *
 * ## 为什么移植这两个算法
 * 写源最容易翻车的地方不是语法，而是**选择器选歪了**：手写 `.flex-1` 或 `.css-1a2b3c`
 * 这种构建产物类名，站点发一次版就全站 0 条；而人眼看不出「哪条类名是稳定的」。
 * 外部项目 `F:\legado-source-generator\src\lib\selector-generator.js` 用两条规则解决：
 *  · `getValidClasses` + `DEFAULT_BLACKLIST` + `UTILITY_PREFIXES` ⇒ **丢掉动态类、把工具类排后**；
 *  · `getIntersectionSelector` ⇒ 用户点两个列表项，**取两者 class 的交集**当列表项选择器。
 *
 * ## 为什么这里只有纯函数（没有 DOM）
 * `apps/web` 没有 jsdom/happy-dom（`package.json` 已核对），且拾取控件要跑在**源页面**里
 * （跨域 iframe 拿不到 DOM）。所以这里只吃「标签名 / class 串 / 父级选择器」这些**字符串**，
 * 输出源规则能用的 CSS 子集（`tag.cls1.cls2`、`父 > 子`，jsoup 的 `querySelectorAll` 支持）。
 * DOM 适配层（真拾取）在 UI 侧做：把 `element.tagName` / `className` / 父级 class 传进来即可。
 *
 * ## 与原实现的两处**有意**差异
 *  · 交集里**优先丢掉工具类**：`li.vod-item.flex` 里的 `flex` 对定位列表项毫无信息量，留着只会
 *    在换皮肤时失效（原实现的 `commonClasses` 不过滤工具类）；
 *  · 无公共类且没有父级容器时返回 `null`，不退回「纯标签」：`li` 在正文里会匹配到导航/评论，
 *    宁可让 UI 提示「再点一个元素」。
 */

/** 构建产物 / 运行时生成的类名（`css-1a2b3c`、`sc-bdVaJa`、`emotion-3`、`MuiButton-root` …） */
const DYNAMIC_PREFIXES = ['css-', 'sc-', 'emotion-', 'makeStyles-', 'Mui', 'picker-'];

/** 纯工具类（Tailwind / 原子化 CSS）：能匹配到，但**不表达「这是个列表项」** */
const UTILITY_RE =
  /^(?:flex|grid|block|inline|hidden|visible|static|relative|absolute|fixed|sticky|container|truncate|isolate|antialiased|subpixel|underline|no-underline|resize|transition|transform|filter|backdrop|appearance|outline|border|rounded|shadow|ring|sr-only|not-sr-only|grow|shrink|order|basis|aspect|col|row|items|justify|content|self|place|gap|space|inset|top|bottom|left|right|z|w|h|min-w|min-h|max-w|max-h|p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|text|font|leading|tracking|whitespace|bg|cursor|opacity|scale|rotate|translate|duration|delay|ease|overflow|pointer-events|select|align|valign|box|clear|float|object|fit|start|end|divide|sort|line-clamp|break|decoration|caret|accent|scroll|snap|touch|overscroll|mix-blend)(?:-|$)/i;

/** 一个元素的最小签名（由 UI 侧从真实 DOM 拾取后填入） */
export interface ElementSig {
  /** 标签名（大小写不敏感） */
  tag: string;
  /** `element.id`（可空） */
  id?: string;
  /** `element.className`（字符串或已切好的数组） */
  classes?: string | string[] | null;
  /** 同层容器的选择器（如 `ul.vod-list`、`div.module-items`），有则拼成 `父 > 子` */
  parentSelector?: string;
}

/** 动态类名判定：命中即视为「不可用于写源」（发版就会变） */
export function isDynamicClass(cls: string): boolean {
  const c = String(cls ?? '').trim();
  if (!c) return false;
  if (/^\d+$/.test(c)) return true; // 纯数字（Vue scoped 的 `data-v` 之外的老写法）
  if (DYNAMIC_PREFIXES.some((p) => c.startsWith(p))) return true;
  // 构建哈希：`post-9f8a7b6c`、`a1b2c3d4e5`；注意 `title`/`article` 这类英文词不会误判
  if (/(?:^|-)[a-f0-9]{8,}$/i.test(c)) return true;
  return false;
}

/** 工具类判定（Tailwind / 原子化）：保留但**排后、不打高分** */
export function isUtilityClass(cls: string): boolean {
  return UTILITY_RE.test(String(cls ?? '').trim());
}

/**
 * 可用于选择器的类令牌：**去动态类**、语义类在前工具类在后、去重。
 * 输入可以是 `element.className` 原串，也可以是已切好的数组。
 */
export function stableClassTokens(classes: string | string[] | null | undefined): string[] {
  const list = Array.isArray(classes) ? classes : String(classes ?? '').split(/\s+/);
  const keep = list.map((c) => c.trim()).filter((c) => c && !isDynamicClass(c));
  const semantic = keep.filter((c) => !isUtilityClass(c));
  const utility = keep.filter((c) => isUtilityClass(c));
  return [...new Set([...semantic, ...utility])];
}

/** CSS 标识符转义（类名里可能有 `:`、`/`，如 Tailwind 的 `hover:bg-x`） */
export function cssEscape(token: string): string {
  return String(token ?? '').replace(/[^\w-]/g, '\\$&');
}

/**
 * 由元素签名拼选择器：`tag#id.cls1.cls2`，有父级则 `父 > 子`。
 * 最多取 **2 个**类（再多就过度具体，换皮肤必失效）。
 */
export function buildSelectorFromTokens(sig: ElementSig): string {
  const tag = String(sig.tag ?? '').trim().toLowerCase() || '*';
  const id = String(sig.id ?? '').trim();
  const classes = stableClassTokens(sig.classes).slice(0, 2);
  const self = `${tag}${id ? `#${cssEscape(id)}` : ''}${classes.map((c) => `.${cssEscape(c)}`).join('')}`;
  const parent = String(sig.parentSelector ?? '').trim();
  return parent ? `${parent} > ${self}` : self;
}

/**
 * **列表交集**：两个列表项（用户点了第 1 个和第 2 个）共同的稳定类。
 * 有意丢掉只在两边都出现的工具类 —— 有语义类时工具类对定位没有贡献。
 */
export function intersectClassTokens(
  a: string | string[] | null | undefined,
  b: string | string[] | null | undefined,
): string[] {
  const left = stableClassTokens(a);
  const right = new Set(stableClassTokens(b));
  const common = left.filter((c) => right.has(c));
  const semantic = common.filter((c) => !isUtilityClass(c));
  return semantic.length ? semantic : common;
}

/**
 * 由**同一层级**的两个元素推出列表项选择器（对齐原 `getIntersectionSelector`）。
 *
 * 返回 `null` 的三种情况（都是「宁可不给，也不给一条会匹配到导航/评论的选择器」）：
 *  · 两个元素标签不同 ⇒ 用户点的不是同类列表项；
 *  · 没有公共类且没有父级容器 ⇒ 只能给 `li`，太宽；
 *  · 标签名非法/为空。
 */
export function pickListItemSelector(a: ElementSig, b: ElementSig): string | null {
  const tagA = String(a.tag ?? '').trim().toLowerCase();
  const tagB = String(b.tag ?? '').trim().toLowerCase();
  if (!tagA || tagA !== tagB) return null;
  const common = intersectClassTokens(a.classes, b.classes);
  const parent = String(a.parentSelector ?? b.parentSelector ?? '').trim();
  if (!common.length && !parent) return null;
  const item = `${tagA}${common.slice(0, 2).map((c) => `.${cssEscape(c)}`).join('')}`;
  return parent ? `${parent} > ${item}` : item;
}

interface SelectorPart {
  tag: string;
  id: string;
  classes: string[];
}

/** 把选择器拆成「层级片段」（只认 `>` 与空白，源规则用不到 `+`/`~`） */
function splitSelector(selector: string): SelectorPart[] {
  return String(selector ?? '')
    .split(/\s*>\s*|\s+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((raw) => {
      const tag = (/^[a-zA-Z][\w-]*/.exec(raw)?.[0] ?? '').toLowerCase();
      const id = /#([\w-]+)/.exec(raw)?.[1] ?? '';
      const classes = Array.from(raw.matchAll(/\.([\w-]+)/g), (m) => m[1]!).filter(Boolean);
      return { tag, id, classes };
    });
}

/**
 * **稳定性打分**（0–100）：越高越不容易因改版失效。
 *
 * 计分口径（基线 55）：
 *  · 语义类 `+8`（最多 +30）；工具类 `-6`；动态类 `-35`；
 *  · `#id` `+12`；但 id 是哈希/纯数字 `-30`（那是前端框架生成的）；
 *  · 每多一层 `>` 递减 5（上限 -20）：层级越深越容易在改版时错位；
 *  · 纯标签片段（无 id 无类）`-8`：`div` / `li` 这种几乎无定位力。
 */
export function scoreSelector(selector: string): number {
  const parts = splitSelector(selector);
  if (!parts.length) return 0;
  let score = 55;
  let semantic = 0;
  score -= Math.min(20, Math.max(0, parts.length - 2) * 5);
  for (const p of parts) {
    if (p.id) score += isDynamicClass(p.id) ? -30 : 12;
    for (const c of p.classes) {
      if (isDynamicClass(c)) score -= 35;
      else if (isUtilityClass(c)) score -= 6;
      else if (semantic < 30) semantic += 8;
    }
    if (!p.id && !p.classes.length) score -= 8;
  }
  return Math.max(0, Math.min(100, score + semantic));
}

/** 打分 → 人话（工坊里直接显示；不要让人自己猜 71 分算好还是坏） */
export function gradeSelector(score: number): 'stable' | 'ok' | 'fragile' {
  if (score >= 75) return 'stable';
  if (score >= 50) return 'ok';
  return 'fragile';
}
