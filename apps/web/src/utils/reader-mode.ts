/**
 * `#569` **P3 阅读模式**：从「网页即正文」的整页 HTML 里抽出正文并重排（唯一实现）。
 *
 * ## 为什么先只在「网页即正文」生效（用户 2026-10-22 拍板）
 * 书籍章节 HTML 通常已经是干净正文；里面可能有章内播放器、漫画图组、源作者自绘 UI ——
 * 抽正文会误删。要扩到书籍正文时，只改 core `readerModeAppliesTo('book')` + 把挂账号关掉，
 * 本模块**无需改动**（它只负责「给定 HTML 抽正文」，不判断作用范围）。
 *
 * ## 为什么用 DOMParser 而不是正则
 * 正文判定要看**结构**（段落密度、链接占比、容器嵌套）。正则只能做到「删标签」，
 * 在真实站点的 `div` 套 `div` 面前必然选错容器。浏览器原生 `DOMParser` 零依赖、够快；
 * 测试里注入 jsdom 的 `document`，与线上**同一份代码**（避免两套实现漂移）。
 *
 * ## 输出约定（交给 `buildHtmlDoc` 继续补壳）
 * - `html` 是**正文容器**的 innerHTML（不含 `<html>/<head>`）；
 * - 已去掉脚本/样式/表单/导航/侧栏/广告/评论等噪声，并清掉 `on*` 属性与 `javascript:` 链接；
 * - 图片保留（懒加载 `data-src` 由壳层的资源改写桥处理）；
 * - 抽不出足够正文（`textLength < minTextLength`）⇒ 返回 `null`，调用方**回落原文**。
 */

export interface ReaderModeResult {
  /** 标题：优先 `h1`，其次 `<title>` */
  title: string;
  /** 正文容器的 innerHTML */
  html: string;
  /** 抽出正文的纯文本长度（验收/诊断用） */
  textLength: number;
}

export interface ReaderModeOptions {
  /** 测试注入用（线上用全局 DOMParser）。 */
  document?: Document;
  /** 正文最少字数；低于它判「抽失败」，默认 200。 */
  minTextLength?: number;
}

/** 噪声容器：语义标签 + 常见 class/id 关键词（保守命中，避免误删正文）。 */
const NOISE_SELECTOR = [
  'script', 'style', 'noscript', 'iframe', 'object', 'embed', 'svg', 'canvas',
  'form', 'nav', 'header', 'footer', 'aside', 'button', 'input', 'select', 'textarea',
  '[role="navigation"]', '[role="banner"]', '[role="complementary"]', '[role="search"]',
  '[aria-hidden="true"]',
  // class / id 关键词（用属性子串匹配，覆盖 `ad-box` / `ads` / `advert` / `ad_1`）
  '[class*="ad-"]', '[class*="ads"]', '[class*="advert"]', '[class*="sidebar"]',
  '[class*="comment"]', '[class*="share"]', '[class*="related"]', '[class*="recommend"]',
  '[class*="breadcrumb"]', '[class*="nav"]', '[class*="footer"]', '[class*="header"]',
  '[id*="ad-"]', '[id*="ads"]', '[id*="advert"]', '[id*="sidebar"]', '[id*="comment"]',
  '[id*="share"]', '[id*="nav"]', '[id*="footer"]', '[id*="header"]',
].join(',');

/** 候选容器：正文通常落在这些语义容器里。 */
const CANDIDATE_SELECTOR = 'article, main, [role="main"], section, div';

/** 单个节点的「正文分」：文字量 − 链接文字量（链接多 = 导航/列表）+ 段落密度。 */
function scoreNode(el: Element): number {
  const text = (el.textContent ?? '').trim();
  if (!text) return 0;
  let linkLen = 0;
  for (const a of Array.from(el.querySelectorAll('a'))) linkLen += (a.textContent ?? '').trim().length;
  // 段落/图片是「正文结构」的强信号；纯 div 里塞满短链接的多半是导航
  const paras = el.querySelectorAll('p, li, h2, h3, blockquote, pre').length;
  const imgs = el.querySelectorAll('img').length;
  return text.length - linkLen * 1.5 + paras * 30 + imgs * 20;
}

/** 若唯一子节点的分已接近父节点（≥90%），下钻到子节点 —— 避免选中层层包裹的外壳。 */
function descend(el: Element, bestScore: number): Element {
  let cur = el;
  for (let guard = 0; guard < 8; guard += 1) {
    const kids = Array.from(cur.children).filter((c) => !/^(script|style|noscript)$/i.test(c.tagName));
    if (kids.length !== 1) break;
    const kid = kids[0]!;
    const s = scoreNode(kid);
    if (s < bestScore * 0.9) break;
    cur = kid;
  }
  return cur;
}

/** 清掉会执行脚本的属性（壳层 iframe 是 `allow-scripts`，不清理等于给第三方页面留口子）。 */
function sanitize(root: Element): void {
  for (const el of Array.from(root.querySelectorAll('*'))) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
        continue;
      }
      if ((name === 'href' || name === 'src' || name === 'xlink:href') && /^\s*javascript:/i.test(attr.value)) {
        el.removeAttribute(attr.name);
      }
    }
    // `<a target>` 会把壳层 iframe 甩到站外 —— 壳层导航桥只接得住当前文档内的点击
    if (/^a$/i.test(el.tagName)) el.removeAttribute('target');
  }
}

/**
 * 抽取正文。抽不出（字数不足 / 没有候选）⇒ `null`（调用方回落原文）。
 */
export function extractReaderContent(html: string, opts: ReaderModeOptions = {}): ReaderModeResult | null {
  const raw = String(html ?? '');
  if (!raw.trim()) return null;
  const minLen = opts.minTextLength ?? 200;
  const doc = opts.document
    ?? (typeof DOMParser !== 'undefined' ? new DOMParser().parseFromString(raw, 'text/html') : undefined);
  if (!doc) return null;

  // 标题：h1 优先（很多站 `<title>` 带站点名后缀）
  const h1 = doc.querySelector('h1');
  const title = ((h1?.textContent ?? doc.title ?? '') as string).trim().replace(/\s+/g, ' ').slice(0, 200);

  // 正文抽取在**克隆树上**做，避免改动调用方文档（测试里传的是 jsdom 文档）
  const body = doc.body;
  if (!body) return null;
  const work = body.cloneNode(true) as Element;

  // 先删噪声（顺序：外层语义容器 → class/id 关键词）
  for (const n of Array.from(work.querySelectorAll(NOISE_SELECTOR))) {
    // 正文容器本身命中噪声词（如 `class="article-header"` 挂在 article 上）不删
    if (/^(article|main)$/i.test(n.tagName)) continue;
    n.remove();
  }

  let best: Element | null = null;
  let bestScore = -1;
  for (const el of Array.from(work.querySelectorAll(CANDIDATE_SELECTOR))) {
    // 太短的容器不必算（导航条、按钮行）
    const s = scoreNode(el);
    if (s > bestScore) {
      bestScore = s;
      best = el;
    }
  }
  // 极端情况：整页就是一段文字（没有 div/article）
  if (!best || bestScore <= 0) {
    const text = (work.textContent ?? '').trim();
    if (text.length < minLen) return null;
    sanitize(work);
    return { title, html: work.innerHTML, textLength: text.length };
  }

  const content = descend(best, bestScore);
  sanitize(content);
  const textLength = ((content.textContent ?? '').trim()).length;
  if (textLength < minLen) return null;
  return { title, html: content.innerHTML, textLength };
}

/** 给阅读壳用：把抽取结果包成「标题 + 正文」的最小文档（与原文一样走 `buildHtmlDoc`）。 */
export function readerModeDocument(r: ReaderModeResult): string {
  const t = r.title ? `<h1 class="rd-article-title">${escapeText(r.title)}</h1>` : '';
  return `<article class="rd-article">${t}${r.html}</article>`;
}

function escapeText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
