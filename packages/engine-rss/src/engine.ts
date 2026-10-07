/**
 * RSS（Legado RssSource）引擎 —— 第二批：RssParserByRule 规则引擎
 *
 * 上游行为（2026-10-06 精读，全部有源码依据）：
 *  - 文章列表：`Rss.getArticlesAwait` → `RssParserByRule.parseXML` →
 *    **ruleArticles 为空走 `RssParserDefault`**，有规则走 AnalyzeRule 规则引擎（本批）。
 *  - sortUrl 语义（RssViewModel.getSingleUrl + AnalyzeUrl）：`<js>`/`@js:` **先执行** →
 *    `::` 取后段 → `{{}}` 求值（page/key）——见 env.ts buildFeedUrl。
 *  - 正文：`Rss.getContentAwait` 用 ruleContent 解析 link 页 + nextContentUrl 翻页；
 *    **ruleContent 为空时上游直接 webView 渲染 link**（type=0）。
 *
 * 能力边界（不做 webView / JS 渲染，能力门控必须显式可见）：
 *  - ✅ home/category/search/detail/content 的 default + 规则两条解析路径
 *  - ✅ ruleNextPage 分页（{{page}} 模板递增 / 'PAGE' / 规则解析型，见 listArticles）
 *  - ❌ webView 类（startHtml/shouldOverrideUrlLoading/injectJs/style）：显式 UNSUPPORTED，绝不静默跑错
 *  - ❌ ruleContent 正文规则解析（下一批；desc 为空时上游走内容页/webView）
 */

import {
  EngineError,
  AnalyzeRule,
  resolveUrl,
  type RuleEngine,
  type EngineAction,
  type EngineErrorCode,
  type CompileResult,
  type EngineContext,
  type UnifiedRequest,
  type UnifiedListResult,
  type UnifiedDetail,
  type UnifiedContent,
  type UnifiedItem,
  type UnifiedChapter,
  type ValidationIssue,
  type TraceEntry,
} from '@yuedu/core';
import { compileRssSource, detectRssSource, type RssSourceRaw, type RssSourceRule } from './model/rss-source';
import { parseRssDefaultXml, type RssArticle } from './parser/rss-xml';
import { parseRssByRule } from './parser/rss-rule';
import { extractImageUrls, htmlToParagraphs } from './parser/html-text';
import { buildFeedUrl, makeRssEnv, parseSourceHeaders, warnOnce } from './env';
import { parseRssSortUrls, rssSortScript } from './sorts';

/**
 * 分类解析结果的**进程内缓存**（对齐上游 `RssSourceExtensions` 的 ACache，见 sorts.ts）。
 *
 * 为什么需要：`sortUrl` 是 `@js:` 型的源（本仓语料 5/31），那个脚本常常要去请求站点
 * （`java.ajax`）才能算出分类串 —— 每翻一页都重跑一遍既慢又容易被站点限频。
 * 键含 `sortUrl` 原文 ⇒ 用户改了规则自然失效，**不需要**额外的失效钩子。
 * ⚠️ 只缓存「脚本真的跑出了内容」的结果：失败也缓存会把一次偶发网络问题当永久事实。
 */
const sortsCache = new Map<string, Array<{ name: string; url: string }>>();

/** 章节 payload：列表阶段抓到的文章全量（content 阶段零请求即可回放） */
interface ChapterPayload extends RssArticle {
  /** 源的 feedUrl（content 缺正文时需要回源，留作后续批次） */
  feedUrl?: string;
}

const ENGINE = 'rss';

function err(code: EngineErrorCode, stage: 'request' | 'parse', sourceId: string, message: string, rule?: string, trace: TraceEntry[] = []): EngineError {
  // EngineError 的 message 由 code@stage 组成；自定义中文消息放 detail.input（排障面板可见）
  return new EngineError(code, stage, { engine: ENGINE, sourceId, rule, input: message, trace });
}

export class RssEngine implements RuleEngine<RssSourceRule, RssSourceRaw> {
  readonly kind = ENGINE;
  readonly version = '0.1.0';
  readonly capabilities: EngineAction[] = ['home', 'category', 'search', 'detail', 'content'];

  detect(raw: unknown): boolean {
    return detectRssSource(raw);
  }

  compile(raw: RssSourceRaw): CompileResult<RssSourceRule> {
    const rule = compileRssSource(raw);
    if (!rule.sourceUrl) {
      return {
        ok: false,
        issues: [{ level: 'error', path: 'sourceUrl', message: 'sourceUrl 缺失（RSS 订阅源主键）' }],
      };
    }
    const issues: ValidationIssue[] = [];
    if (rule.webViewOnly) {
      issues.push({ level: 'warn', message: 'webView 型源（startHtml/shouldOverrideUrlLoading），本引擎暂不支持' });
    }
    return { ok: true, rule, issues };
  }

  // ------------------------------------------------------------------
  // 私有：feed 列表拉取 + 解析
  // ------------------------------------------------------------------

  private assertSupported(rule: RssSourceRule, trace: TraceEntry[]): void {
    if (rule.webViewOnly) {
      throw err('UNSUPPORTED_ACTION', 'parse', rule.sourceUrl,
        '该订阅源为 webView 型（startHtml/shouldOverrideUrlLoading），本引擎暂不支持', undefined, trace);
    }
  }

  private async fetchText(ctx: EngineContext, rule: RssSourceRule, url: string): Promise<string> {
    const res = await ctx.http.request(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; EngineHub/0.1)', ...parseSourceHeaders(rule) },
    });
    if (typeof res.body !== 'string') {
      throw err('DECODE', 'request', rule.sourceUrl, '响应非文本（RSS 应为 XML 文本）');
    }
    return res.body;
  }

  private articleToItem(a: RssArticle): UnifiedItem {
    return {
      id: String(a.order),
      kind: 'article',
      title: a.title || '(无标题)',
      cover: a.image ?? undefined,
      summary: a.description ?? undefined,
      subtitle: a.pubDate ?? undefined,
      layout: a.image ? 'wide-card' : 'text-row',
      payload: { link: a.link, title: a.title, pubDate: a.pubDate, image: a.image } satisfies Pick<RssArticle, 'link' | 'title' | 'pubDate' | 'image'>,
    };
  }

  /**
   * 解析源的**分类列表**（对齐上游 `RssSource.sortUrls()`，见 sorts.ts 头注）。
   *
   *  - `sortUrl` 是 `@js:`/`<js>` 型 ⇒ 执行脚本得分类串（进程内缓存）；
   *  - 否则直接用 `sortUrl` 原文；
   *  - 一律走 `parseRssSortUrls` 切分，解析不出任何条目 ⇒ 回落「无名分类 = sourceUrl」。
   *
   * ⚠️ bindings **不传 java**（与 `buildFeedUrl` 同一教训：传了会遮蔽求值器的 java Proxy，
   * 分类脚本里的 `java.ajax` 立刻变 `is not a function`）。
   */
  private async resolveSorts(
    rule: RssSourceRule,
    ctx: EngineContext,
  ): Promise<Array<{ name: string; url: string }>> {
    const script = rssSortScript(rule.sortUrl);
    if (!script) {
      return parseRssSortUrls(rule.sortUrl, rule.sourceUrl).map(([name, url]) => ({ name, url }));
    }
    const key = `${rule.sourceUrl}\u0000${rule.sortUrl}`;
    const hit = sortsCache.get(key);
    if (hit) return hit;
    const env = makeRssEnv(ctx, rule, rule.sourceUrl);
    let value: string | null = null;
    try {
      const r = await env.jsEval(script, {
        source: env.sourceData ?? {},
        baseUrl: rule.sourceUrl,
        page: 1,
        key: '',
        result: '',
      });
      value = r == null ? null : String(r);
    } catch (e) {
      warnOnce(`sorts:${rule.sourceUrl}`,
        `源 ${rule.sourceName || rule.sourceUrl} 的分类脚本执行失败（分类退化为「整源」）：${e instanceof Error ? e.message : String(e)}`);
      value = null;
    }
    const sorts = parseRssSortUrls(value, rule.sourceUrl).map(([name, url]) => ({ name, url }));
    if (value && value.trim()) sortsCache.set(key, sorts);
    return sorts;
  }

  /**
   * 列表拉取 + 解析（default / 规则两路）。
   *
   * 翻页（`#306` 跨页通道）：
   *  - 请求带 `nextUrl`（上一页结果给的）⇒ **直接用它**，不走模板（规则型下一页与页码无关）；
   *  - URL 含 `{{page}}` 模板 ⇒ page+1 重放；
   *  - 二者都没有 ⇒ 只能给第一页（`hasMore=false` + 留痕，不装能翻而翻不动）。
   * 结果里给出 `page.nextUrl`：规则解析出的下一页 URL（纯页码型则不给，前端继续 page+1）。
   */
  private async listArticles(
    ctx: EngineContext,
    rule: RssSourceRule,
    tpl: string,
    sortName: string,
    opts: { page: number; key?: string; stripSortPrefix?: boolean; feedUrlOverride?: string; nextUrl?: string },
  ): Promise<{ articles: RssArticle[]; hasMore: boolean; nextUrl: string | null; feedUrl: string }> {
    const env = makeRssEnv(ctx, rule, rule.sourceUrl);
    let feedUrl: string;
    try {
      feedUrl = opts.feedUrlOverride
        ?? opts.nextUrl // `#306`：跨页通道优先（下一页 URL 由上一页解析得出）
        ?? await buildFeedUrl(tpl, rule, env, { page: opts.page, key: opts.key, stripSortPrefix: opts.stripSortPrefix ?? true });
    } catch (e) {
      throw err('RULE_PARSE', 'request', rule.sourceUrl, e instanceof Error ? e.message : String(e), tpl);
    }
    // link 相对补全基准 = 当前 feed URL（对齐 AnalyzeRule.setBaseUrl(sortUrl)）
    env.baseUrl = feedUrl;
    const body = await this.fetchText(ctx, rule, feedUrl);
    let parsed: { articles: RssArticle[]; nextUrl: string | null };
    if (rule.ruleArticles) {
      parsed = await parseRssByRule(body, feedUrl, rule, env, sortName);
      if (!parsed.articles.length) {
        throw err('SELECTOR_MISS', 'parse', rule.sourceUrl,
          `列表规则解析为 0 条（ruleArticles=${JSON.stringify(rule.ruleArticles)}）`, rule.ruleArticles);
      }
    } else {
      parsed = parseRssDefaultXml(body, rule.sourceUrl, sortName, rule.type);
      if (!parsed.articles.length) {
        throw err('SELECTOR_MISS', 'parse', rule.sourceUrl,
          'RSS 列表解析为 0 条（非标准 RSS 2.0 item 结构，或站点返回异常页）', feedUrl);
      }
    }
    const hasPageTpl = /\{\{[^}]*\bpage\b/.test(tpl);
    // `#306`：规则解析出的下一页 URL ⇒ 走跨页通道（前端回传 nextUrl），与页码无关
    const nextUrl = hasPageTpl ? null : parsed.nextUrl;
    let hasMore = false;
    if (hasPageTpl) {
      hasMore = parsed.articles.length > 0;
    } else if (nextUrl) {
      hasMore = true;
    } else if (rule.ruleNextPage) {
      warnOnce(`nexturl:${rule.sourceUrl}`, `源 ${rule.sourceName}(${rule.sourceUrl}) 配了 ruleNextPage 但本页没解析出下一页链接（可能已是最后一页）`);
    }
    return { articles: parsed.articles, hasMore, nextUrl, feedUrl };
  }

  // ------------------------------------------------------------------
  // actions
  // ------------------------------------------------------------------

  /**
   * 「发现页」= 源的**分类条**。
   *
   * ⚠️ 旧版这里硬编码 `[{ name: '最新', value: 'feed' }]` —— 那是**凭空注入的分类**：
   * 上游 RSS 的分类**只来自源规则**（`sortUrl` 的多条 `名称::url`，或 `@js:` 动态生成，
   * 见 `RssSourceExtensions.sortUrls()`）。对语料 24/31 个配了 `sortUrl` 的源，
   * 那个假「最新」既掩盖了真分类，又让 category 拿到整段多行 sortUrl 当 URL 用 ⇒
   * 请求打到一个含换行的非法地址 ⇒ 列表恒 0 条。
   *
   * 分类**不注入任何默认项**：源没配 `sortUrl` 时 `parseRssSortUrls` 回落到
   * 「一个无名分类 = 源地址」（上游同），前端按「单分类无名 ⇒ 不渲染分类条」处理。
   */
  async home(rule: RssSourceRule, _req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedListResult> {
    this.assertSupported(rule, ctx.trace.tail(20));
    const sorts = await this.resolveSorts(rule, ctx);
    return {
      items: [],
      page: { page: 1, pageCount: 1, total: 0, hasMore: false },
      filters: [{ name: '分类', key: 'explore', options: sorts.map((s) => ({ name: s.name, value: s.url })) }],
    };
  }

  async category(rule: RssSourceRule, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedListResult> {
    this.assertSupported(rule, ctx.trace.tail(20));
    const page = req.page ?? 1;
    // 选中的分类（`filters.explore` = home 给出的那条 url 模板）；没选 ⇒ 第一条（对齐上游首分类默认）
    const sorts = await this.resolveSorts(rule, ctx);
    const chosen = req.filters?.['explore'] || sorts[0]?.url || rule.sourceUrl;
    const sortName = sorts.find((s) => s.url === chosen)?.name || rule.sourceName || '订阅';
    const { articles, hasMore, nextUrl } = await this.listArticles(ctx, rule, chosen, sortName, {
      page,
      nextUrl: req.nextUrl,
      // `chosen` 已是切分后的**单条 url**（不含「名称::」前缀）⇒ 不能再剥一次
      stripSortPrefix: false,
    });
    return {
      items: articles.map((a) => this.articleToItem(a)),
      page: { page, pageCount: 0, total: 0, hasMore, ...(nextUrl ? { nextUrl } : {}) },
    };
  }

  async search(rule: RssSourceRule, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedListResult> {
    this.assertSupported(rule, ctx.trace.tail(20));
    if (!rule.searchUrl) {
      throw err('UNSUPPORTED_ACTION', 'parse', rule.sourceUrl, '该订阅源未配置 searchUrl，不支持搜索');
    }
    const page = req.page ?? 1;
    const { articles, hasMore, nextUrl } = await this.listArticles(ctx, rule, rule.searchUrl, `搜索:${req.keyword ?? ''}`, {
      page,
      key: req.keyword ?? '',
      stripSortPrefix: false, // searchUrl 无 sortUrl 的「名称::url」语法（RssViewModel.getSingleUrl 只处理 sortUrl）
      ...(req.nextUrl ? { nextUrl: req.nextUrl } : {}),
    });
    return {
      items: articles.map((a) => this.articleToItem(a)),
      page: { page, pageCount: 0, total: 0, hasMore, ...(nextUrl ? { nextUrl } : {}) },
    };
  }

  /**
   * 详情（`detail`）—— **两种入参形态**（`#304`）
   *
   * ① **单篇文章**（前端 `fetchDetail` 传 `id: JSON.stringify(payload)`，payload 含 `link`）：
   *    上游 RSS 点文章是**直接进正文**（`ReadRssActivity`），没有「目录」这一层；本仓阅读器
   *    走「详情 → 目录 → 正文」，所以这里返回**单章目录**（chapters = [这一篇]）。
   *    ⚠️ 此前一律把 `req.id` 当 feed URL ⇒ 拿到的是 JSON 串 ⇒ 请求打 JSON ⇒ **点文章必失败**。
   * ② **feed URL / 空**：订阅源的文章列表（加书架后按「整源」阅读）。
   */
  async detail(rule: RssSourceRule, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedDetail> {
    this.assertSupported(rule, ctx.trace.tail(20));
    const p = (typeof req.id === 'string' ? safeJsonParse(req.id) : req.id) as Partial<ChapterPayload> | null;

    // ① 单篇文章（payload 带 link）
    if (p && typeof p === 'object' && typeof p.link === 'string' && p.link) {
      const a: ChapterPayload = {
        origin: rule.sourceUrl,
        sort: '订阅',
        title: p.title ?? '',
        order: typeof p.order === 'number' ? p.order : 0,
        link: p.link,
        pubDate: p.pubDate ?? null,
        description: p.description ?? null,
        content: p.content ?? null,
        image: p.image ?? null,
        type: p.type ?? rule.type,
        feedUrl: p.feedUrl,
      };
      return {
        id: a.link,
        kind: 'article',
        title: a.title || '(无标题)',
        cover: a.image || rule.sourceIcon || undefined,
        summary: a.pubDate ?? undefined,
        meta: { 来源: rule.sourceName || rule.sourceUrl, 分组: rule.sourceGroup ?? '' },
        chapters: [
          {
            title: a.title || '(无标题)',
            payload: a satisfies ChapterPayload,
            order: 0,
            tag: a.pubDate ?? undefined,
          },
        ],
      };
    }

    // ② feed URL（或空 → 按第一条分类的 url 模板求值）
    const page = req.page ?? 1;
    // 整源阅读（加书架后进详情）默认用**第一条分类**的 url —— 上游订阅入口也是从第一个分类进
    const sorts = await this.resolveSorts(rule, ctx);
    const tpl = sorts[0]?.url || rule.sourceUrl;
    let feedUrl = typeof req.id === 'string' && req.id.startsWith('http') ? req.id : '';
    if (!feedUrl) {
      try {
        const envForId = makeRssEnv(ctx, rule, rule.sourceUrl);
        feedUrl = await buildFeedUrl(tpl, rule, envForId, { page, stripSortPrefix: true });
      } catch (e) {
        throw err('RULE_PARSE', 'request', rule.sourceUrl, e instanceof Error ? e.message : String(e), tpl);
      }
    }
    const { articles } = await this.listArticles(ctx, rule, tpl, '订阅', { page, feedUrlOverride: feedUrl });
    const chapters: UnifiedChapter[] = articles.map((a) => ({
      title: a.title || `(无标题 #${a.order})`,
      payload: { ...a, feedUrl } satisfies ChapterPayload,
      order: a.order,
      tag: a.pubDate ?? undefined,
    }));
    return {
      id: feedUrl,
      kind: 'article',
      title: rule.sourceName || rule.sourceUrl,
      cover: rule.sourceIcon || undefined,
      summary: rule.sourceComment ?? undefined,
      meta: { 分组: rule.sourceGroup ?? '' },
      chapters,
    };
  }

  async content(rule: RssSourceRule, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedContent> {
    const p = (typeof req.id === 'string' ? safeJsonParse(req.id) : req.id) as Partial<ChapterPayload> | null;
    if (!p || typeof p !== 'object') {
      throw err('RULE_PARSE', 'parse', rule.sourceUrl, '章节 payload 缺失或不是 JSON');
    }
    const body = p.content || p.description || '';
    // 图片型：正文 = 图片 URL 序列（对齐上游 type=1 走图片阅读器）
    if (p.type === 1 && body) {
      const imgs = extractImageUrls(body);
      if (p.image && !imgs.includes(p.image)) imgs.unshift(p.image);
      return { title: p.title, paragraphs: imgs, imageStyle: 'FULL' };
    }
    // 上游 resolveRssReadLoadTarget（ReadRssViewModel.kt:46-59）：description 非空 ⇒ **直接用**，
    // 不抓内容页 —— 本仓与之同序（内嵌正文优先）。
    if (body) {
      return { title: p.title, paragraphs: htmlToParagraphs(body) };
    }
    // 无内嵌正文 + ruleContent 为空 ⇒ 上游 webView 渲染 link（`resolveRssReadLoadTarget` 的 Url 分支）。
    // `#305`：本仓渲染层（`ctx.webRenderer`）存在时**真去渲染**；不存在（纯服务端无头环境）才显式报。
    if (!rule.ruleContent) {
      if (!ctx.webRenderer || !p.link) {
        throw err('UNSUPPORTED_ACTION', 'parse', rule.sourceUrl,
          ctx.webRenderer
            ? '文章缺少 link，无法渲染内容页'
            : '文章无内嵌正文且源为 webView 型阅读（ruleContent 为空），当前环境未启用渲染层，无法渲染内容页',
          undefined, ctx.trace.tail(20));
      }
      const html = await this.renderArticle(ctx, rule, p.link);
      if (p.type === 1) {
        const imgs = extractImageUrls(html);
        if (p.image && !imgs.includes(p.image)) imgs.unshift(p.image);
        return { title: p.title, paragraphs: imgs, imageStyle: 'FULL' };
      }
      return { title: p.title, paragraphs: htmlToParagraphs(html) };
    }
    if (!p.link) {
      throw err('RULE_PARSE', 'parse', rule.sourceUrl, '文章缺少 link，无法抓取内容页');
    }
    // ruleContent 正文规则解析（上游 Rss.getContentAwait + analyzeContentPage）
    const raw = await this.fetchArticleContent(ctx, rule, p);
    if (p.type === 1) {
      const imgs = extractImageUrls(raw);
      if (p.image && !imgs.includes(p.image)) imgs.unshift(p.image);
      return { title: p.title, paragraphs: imgs, imageStyle: 'FULL' };
    }
    return { title: p.title, paragraphs: htmlToParagraphs(raw) };
  }

  /**
   * 抓内容页 + ruleContent 解析 + nextContentUrl 追页（对齐 Rss.kt:112-169,216-242）
   *
   *  - 请求：`AnalyzeUrl(link, baseUrl=origin)`（源级 header 注入）；
   *  - 解析：`AnalyzeRule(ruleData=rssArticle).setContent(body).setBaseUrl(getAbsoluteURL(origin, link))`；
   *  - 追页：`nextContentUrl` 且源/文章 type 均为 0 ⇒ getStringList(isUrl=true)
   *    —— 单条走链式追页（visited 去重 + 上限），多条并发；结果按 `join("\n")` 拼接。
   */
  private async fetchArticleContent(
    ctx: EngineContext,
    rule: RssSourceRule,
    p: Partial<ChapterPayload>,
  ): Promise<string> {
    const MAX_PAGES = 20;
    const first = await this.fetchContentPage(ctx, rule, p, p.link!);
    const chunks = [first.chunk];
    if (first.nexts.length === 1) {
      // 链式追页（上游 while + visited 去重）
      const visited = new Set([p.link!]);
      let next = first.nexts[0]!;
      while (next && visited.add(next) && chunks.length < MAX_PAGES) {
        const page = await this.fetchContentPage(ctx, rule, p, next);
        chunks.push(page.chunk);
        next = page.nexts[0] ?? '';
        if (!next) break;
      }
    } else if (first.nexts.length > 1) {
      // 并发追页（上游 mapAsync(threadCount)）
      const rest = first.nexts.slice(0, MAX_PAGES - 1);
      const pages = await Promise.all(rest.map((u) => this.fetchContentPage(ctx, rule, p, u)));
      for (const pg of pages) chunks.push(pg.chunk);
    }
    return chunks.join('\n');
  }

  /**
   * webView 型阅读：渲染内容页（`#305`）
   *
   * 上游 `ReadRssActivity` 用 `VisibleWebView` 打开 link，并按
   * `style`（CSS）/`injectJs`（页面脚本）注入 —— 本仓渲染层只接受 `js`/`sourceRegex`/`delayMs`/`headers`，
   * 所以 `style` 在这里**塞进返回的 HTML**（上游是 webView 里加样式表，效果等价）。
   */
  private async renderArticle(ctx: EngineContext, rule: RssSourceRule, link: string): Promise<string> {
    if (!ctx.webRenderer) return '';
    const html = await ctx.webRenderer(link, {
      ...(rule.raw.injectJs ? { js: rule.raw.injectJs } : {}),
      headers: parseSourceHeaders(rule),
    });
    const style = rule.raw.style?.trim();
    if (!style) return html;
    return `<style>${style}</style>${html}`;
  }

  /** 单页：抓 → ruleContent 解析 → nextContentUrl 列表（绝对化基准 = 当前页 URL） */
  private async fetchContentPage(
    ctx: EngineContext,
    rule: RssSourceRule,
    p: Partial<ChapterPayload>,
    url: string,
  ): Promise<{ chunk: string; nexts: string[] }> {
    const env = makeRssEnv(ctx, rule, url, { ...p } as Record<string, unknown>);
    const body = await this.fetchText(ctx, rule, url);
    // 上游 analyzeContentPage：setBaseUrl(getAbsoluteURL(rssArticle.origin, baseUrl))
    const base = resolveUrl(rule.sourceUrl, url);
    const ar = new AnalyzeRule(env).setContent(body, base);
    const chunk = await ar.getString(rule.ruleContent!);
    let nexts: string[] = [];
    if (rule.type === 0 && (p.type ?? 0) === 0 && rule.nextContentUrl) {
      // 上游 getStringList(nextContentUrl, isUrl = true)：本仓 getStringList 无 isUrl ⇒ 自行绝对化
      const list = await ar.getStringList(rule.nextContentUrl);
      nexts = list.map((u) => (u ? resolveUrl(base, u) : '')).filter(Boolean);
    }
    return { chunk, nexts };
  }
}

function safeJsonParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
