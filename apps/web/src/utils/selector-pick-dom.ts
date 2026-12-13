/**
 * `#1027` 写源向导（P2-1）**拾取器的 DOM 适配层**（与 `selector-pick.ts` 的纯算法分离）。
 *
 * ## 为什么单独一层
 * `apps/web` 没有 jsdom / happy-dom（见 `package.json`），纯算法层（打分 / 交集）已能单测；
 * 而「从真实 DOM 元素取 `tagName` / `className` / 父级容器」这一段必须碰 DOM。
 * 所以这一层的入参是**结构化的最小接口** `PickableNode`：真实 `Element` 天然满足它，
 * 单测里用普通对象即可（不必为了测一行 `element.tagName` 去拉一个 DOM 实现）。
 *
 * ## 为什么要 `stripActiveContent`
 * 拾取控件把站点页面 `document.write` 进**同源** iframe 里（同源才能读 DOM）。
 * 同源 ⇒ 页面里的 `<script>` 会在**本应用的安全上下文里执行**。所以注入前必须先剥掉
 * 一切可执行/可导航的东西：`<script>`、`on*=` 事件属性、`javascript:` 地址、
 * `<meta http-equiv=refresh>`、`<base>`。
 * ⚠️ 这是**纵深防御**而不是通用 sanitizer：输入是「该站点自己的页面」，不是任意用户内容。
 */

import {
  buildSelectorFromTokens,
  cssEscape,
  stableClassTokens,
  type ElementSig,
} from './selector-pick';

/** 拾取器需要的最小元素接口（真实 `Element` 结构上满足它） */
export interface PickableNode {
  tagName: string;
  id?: string | null;
  /** `element.className`（SVG 上是 `SVGAnimatedString`，取 `baseVal`） */
  className?: string | { baseVal?: string } | null;
  parentElement?: PickableNode | null;
  /** 仅用于 UI 预览（真实 `Element` 自带） */
  outerHTML?: string;
}

/** 往上找容器时**到这就停**（`body`/`html` 当不了列表容器，写进选择器只是噪音） */
const STOP_TAGS = new Set(['html', 'body', 'head']);

function tagOf(el: PickableNode): string {
  return String(el.tagName ?? '').trim().toLowerCase();
}

/** `className` 归一成字符串（兼容 SVG 的 `SVGAnimatedString.baseVal`） */
function classText(v: PickableNode['className']): string {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  return String(v.baseVal ?? '');
}

/** 单个节点的选择器片段：`tag#id.cls1`（类最多 `maxClasses` 个，含 id 占一位） */
export function nodeSelector(el: PickableNode, maxClasses = 2): string {
  const tag = tagOf(el) || '*';
  const id = String(el.id ?? '').trim();
  const cls = stableClassTokens(classText(el.className)).slice(0, Math.max(0, maxClasses - (id ? 1 : 0)));
  return `${tag}${id ? `#${cssEscape(id)}` : ''}${cls.map((c) => `.${cssEscape(c)}`).join('')}`;
}

/**
 * 同层容器选择器：从 `parentElement` 往上取 `depth` 层（默认 1 层 = 直接父容器），
 * 每层**只取 1 个稳定类**（容器越具体越容易在改版时错位）。
 */
export function parentSelectorOf(el: PickableNode, depth = 1): string {
  const parts: string[] = [];
  let cur: PickableNode | null = el.parentElement ?? null;
  while (cur && parts.length < depth) {
    if (STOP_TAGS.has(tagOf(cur))) break;
    parts.unshift(nodeSelector(cur, 1));
    cur = cur.parentElement ?? null;
  }
  return parts.join(' > ');
}

/** 真实元素 → `ElementSig`（直接喂给 `buildSelectorFromTokens` / `pickListItemSelector`） */
export function elementSig(el: PickableNode, depth = 1): ElementSig {
  return {
    tag: tagOf(el) || '*',
    id: String(el.id ?? '').trim() || undefined,
    classes: classText(el.className),
    parentSelector: parentSelectorOf(el, depth),
  };
}

/** 单点选择器（未做两点交集时用）：`父 > tag.cls` */
export function selectorOfNode(el: PickableNode, depth = 1): string {
  return buildSelectorFromTokens(elementSig(el, depth));
}

/** 元素预览（UI 里显示「你点的是哪一块」） */
export function elementPreview(el: PickableNode, maxLen = 180): string {
  const raw = String(el.outerHTML ?? '').replace(/\s+/g, ' ').trim();
  return raw.length > maxLen ? `${raw.slice(0, maxLen)}…` : raw;
}

/**
 * 注入 iframe 前的**去活**：剥掉脚本 / 事件属性 / `javascript:` 地址 / 自动跳转 / `<base>`。
 *
 * 不做 HTML 解析（在 node 里可单测）；正则的残留风险由 `sandbox="allow-same-origin"`
 * （禁脚本、禁表单、禁顶层跳转）兜底 —— 两层缺一不可。
 */
export function stripActiveContent(html: string): string {
  return String(html ?? '')
    // `<script src>` / 内联脚本 / 自闭合写法
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    // 自动跳转与相对路径基底（会把 iframe 带离当前 DOM）
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi, '')
    .replace(/<base\b[^>]*>/gi, '')
    // `onclick=` / `onerror=` …（引号/无引号两种）
    .replace(/\son[a-z]+\s*=\s*("(?:[^"]*)"|'(?:[^']*)'|[^\s>]+)/gi, '')
    // `href="javascript:…"`（引号/无引号两种）
    .replace(/\b(href|src|action|formaction)\s*=\s*(["'])\s*javascript:[\s\S]*?\2/gi, '$1=$2#$2')
    .replace(/\b(href|src|action|formaction)\s*=\s*javascript:[^\s>]*/gi, '$1="#"');
}

/** 选择器在文档里命中几个（`@text` 之类后缀要先剥掉 —— 那段不是 CSS） */
export function countSelectorIn(doc: Document | null, selector: string): number | null {
  const css = String(selector ?? '').split('@')[0]?.trim();
  if (!doc || !css) return null;
  try {
    return doc.querySelectorAll(css).length;
  } catch {
    return null; // 选择器非法（`jsoup` 与浏览器子集不同，这里只做参考）
  }
}
