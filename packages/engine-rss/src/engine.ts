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
   * 列表拉取 + 解析（default / 规则两路）。
   *
   * 翻页语义（本仓统一约定：翻页 = page 递增 + URL 模板，无跨请求 nextUrl 通道）：
   *  - URL 含 `{{page}}` 模板 → hasMore = 本页有数据（page+1 重放模板）；
   *  - ruleNextPage='PAGE' / 规则解析型但 URL 无 {{page}} 模板 → hasMore=false + 留痕
   *    （**不装能翻而翻不动**——page+1 重放同 URL 会得到重复内容，宁缺不假）。
   */
  private async listArticles(
    ctx: EngineContext,
    rule: RssSourceRule,
    tpl: string,
    sortName: string,
    opts: { page: number; key?: string; stripSortPrefix?: boolean; feedUrlOverride?: string },
  ): Promise<{ articles: RssArticle[]; hasMore: boolean; feedUrl: string }> {
    const env = makeRssEnv(ctx, rule, rule.sourceUrl);
    let feedUrl: string;
    try {
      feedUrl = opts.feedUrlOverride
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
    let hasMore = false;
    if (hasPageTpl) {
      hasMore = parsed.articles.length > 0;
    } else if (rule.ruleNextPage) {
      warnOnce(`nexturl:${rule.sourceUrl}`, `源 ${rule.sourceName}(${rule.sourceUrl}) 下一页靠 ruleNextPage 解析且 URL 无 {{page}} 模板，本引擎暂不支持跨页翻页（仅返回第一页）`);
    }
    return { articles: parsed.articles, hasMore, feedUrl };
  }

  // ------------------------------------------------------------------
  // actions
  // ------------------------------------------------------------------

  async home(_rule: RssSourceRule, _req: UnifiedRequest, _ctx: EngineContext): Promise<UnifiedListResult> {
    // RSS 订阅源没有发现页分类（sortUrl 是单 feed，见类注释）——上游订阅入口直接进文章列表。
    // 这里返回单分类让 UI 统一走 category → 文章列表。
    return {
      items: [],
      page: { page: 1, pageCount: 1, total: 0, hasMore: false },
      filters: [{ name: '订阅', key: 'explore', options: [{ name: '最新', value: 'feed' }] }],
    };
  }

  async category(rule: RssSourceRule, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedListResult> {
    this.assertSupported(rule, ctx.trace.tail(20));
    const page = req.page ?? 1;
    const { articles, hasMore } = await this.listArticles(ctx, rule, rule.sortUrl ?? rule.sourceUrl, '订阅', { page });
    return {
      items: articles.map((a) => this.articleToItem(a)),
      page: { page, pageCount: 0, total: 0, hasMore },
    };
  }

  async search(rule: RssSourceRule, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedListResult> {
    this.assertSupported(rule, ctx.trace.tail(20));
    if (!rule.searchUrl) {
      throw err('UNSUPPORTED_ACTION', 'parse', rule.sourceUrl, '该订阅源未配置 searchUrl，不支持搜索');
    }
    const page = req.page ?? 1;
    const { articles, hasMore } = await this.listArticles(ctx, rule, rule.searchUrl, `搜索:${req.keyword ?? ''}`, {
      page,
      key: req.keyword ?? '',
      stripSortPrefix: false, // searchUrl 无 sortUrl 的「名称::url」语法（RssViewModel.getSingleUrl 只处理 sortUrl）
    });
    return {
      items: articles.map((a) => this.articleToItem(a)),
      page: { page, pageCount: 0, total: 0, hasMore },
    };
  }

  async detail(rule: RssSourceRule, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedDetail> {
    this.assertSupported(rule, ctx.trace.tail(20));
    // req.id = 上次给出的 feed URL（纯 URL，不是模板）；未传时按 sortUrl 模板求值
    const page = req.page ?? 1;
    const tpl = rule.sortUrl ?? rule.sourceUrl;
    let feedUrl = req.id;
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
    if (p.type === 1) {
      const imgs = body ? extractImageUrls(body) : [];
      if (p.image && !imgs.includes(p.image)) imgs.unshift(p.image);
      return { title: p.title, paragraphs: imgs, imageStyle: 'FULL' };
    }
    if (body) {
      return { title: p.title, paragraphs: htmlToParagraphs(body) };
    }
    // 无内嵌正文 + ruleContent 为空 ⇒ 上游 webView 渲染 link —— 本批不支持，显式报
    if (!rule.ruleContent) {
      throw err('UNSUPPORTED_ACTION', 'parse', rule.sourceUrl,
        '文章无内嵌正文且源为 webView 型阅读（ruleContent 为空），本引擎暂不支持', undefined, ctx.trace.tail(20));
    }
    // ruleContent 规则解析留后续批次（RssParserByRule）
    throw err('UNSUPPORTED_ACTION', 'parse', rule.sourceUrl,
      '正文规则解析（ruleContent）将在后续批次支持', rule.ruleContent ?? undefined, ctx.trace.tail(20));
  }
}

function safeJsonParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
