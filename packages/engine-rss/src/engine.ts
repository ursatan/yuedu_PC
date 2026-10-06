/**
 * RSS（Legado RssSource）引擎 —— 第一批：default 解析路径闭环
 *
 * 上游行为（2026-10-06 精读，全部有源码依据）：
 *  - 文章列表：`Rss.getArticlesAwait` → `RssParserByRule.parseXML` →
 *    **ruleArticles 为空时走 `RssParserDefault`**（本批实现）；有规则时走规则引擎（下一批）。
 *  - sortUrl 是**单个 feed URL**（RssViewModel：`@js:`/<js> 先执行，含 `::` 取后段），
 *    **不是分类列表** —— 与书源的 exploreUrl 语义完全不同。
 *  - 正文：`Rss.getContentAwait` 用 ruleContent 解析 link 页 + nextContentUrl 翻页；
 *    **ruleContent 为空时上游直接 webView 渲染 link**（type=0）。
 *
 * 第一批能力边界（不做 webView / JS 渲染，能力门控必须显式可见）：
 *  - ✅ home/category/search/detail/content 的 default 解析路径
 *  - ✅ 文章内嵌正文（description / content:encoded）清洗成段落；type=1 图片型直出图片
 *  - ❌ ruleArticles 规则解析（下一批 RssParserByRule）
 *  - ❌ webView 类（startHtml/shouldOverrideUrlLoading/injectJs/style）：webRenderer 存在时
 *     也不实现，`webViewOnly` 源返回明确 UNSUPPORTED 提示，绝不静默跑错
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
import { extractImageUrls, fillUrlTemplate, htmlToParagraphs } from './parser/html-text';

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
  // 私有：feed 列表拉取 + default 解析
  // ------------------------------------------------------------------

  /** sortUrl → feed URL（对齐 RssViewModel：`::` 取后段；JS 型第一批不支持） */
  private resolveFeedUrl(rule: RssSourceRule): string {
    const raw = rule.sortUrl ?? rule.sourceUrl;
    if (raw.includes('::')) return raw.split('::')[1]!.trim();
    return raw.trim();
  }

  private assertSupported(rule: RssSourceRule, trace: TraceEntry[]): void {
    if (rule.webViewOnly) {
      throw err('UNSUPPORTED_ACTION', 'parse', rule.sourceUrl,
        '该订阅源为 webView 型（startHtml/shouldOverrideUrlLoading），本引擎暂不支持', undefined, trace);
    }
    if (rule.ruleArticles) {
      throw err('UNSUPPORTED_ACTION', 'parse', rule.sourceUrl,
        '该订阅源带列表规则（ruleArticles），规则引擎将在后续批次支持', rule.ruleArticles, trace);
    }
  }

  private async fetchText(ctx: EngineContext, rule: RssSourceRule, url: string): Promise<string> {
    const res = await ctx.http.request(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; EngineHub/0.1)' },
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

  private async listArticles(
    ctx: EngineContext,
    rule: RssSourceRule,
    feedUrl: string,
    sortName: string,
  ): Promise<{ articles: RssArticle[]; nextUrl: string | null }> {
    const xml = await this.fetchText(ctx, rule, feedUrl);
    const parsed = parseRssDefaultXml(xml, rule.sourceUrl, sortName, rule.type);
    if (!parsed.articles.length) {
      throw err('SELECTOR_MISS', 'parse', rule.sourceUrl,
        'RSS 列表解析为 0 条（非标准 RSS 2.0 item 结构，或站点返回异常页）', feedUrl);
    }
    return parsed;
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
    const feedUrl = fillUrlTemplate(this.resolveFeedUrl(rule), { page: req.page ?? 1 });
    const { articles, nextUrl } = await this.listArticles(ctx, rule, feedUrl, '订阅');
    return {
      items: articles.map((a) => this.articleToItem(a)),
      page: { page: req.page ?? 1, pageCount: nextUrl ? 0 : (req.page ?? 1), total: 0, hasMore: !!nextUrl },
    };
  }

  async search(rule: RssSourceRule, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedListResult> {
    this.assertSupported(rule, ctx.trace.tail(20));
    if (!rule.searchUrl) {
      throw err('UNSUPPORTED_ACTION', 'parse', rule.sourceUrl, '该订阅源未配置 searchUrl，不支持搜索');
    }
    const url = fillUrlTemplate(rule.searchUrl, { key: req.keyword ?? '', page: req.page ?? 1 });
    const { articles } = await this.listArticles(ctx, rule, url, `搜索:${req.keyword ?? ''}`);
    return {
      items: articles.map((a) => this.articleToItem(a)),
      page: { page: req.page ?? 1, pageCount: 0, total: 0, hasMore: false },
    };
  }

  async detail(rule: RssSourceRule, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedDetail> {
    this.assertSupported(rule, ctx.trace.tail(20));
    const feedUrl = req.id || fillUrlTemplate(this.resolveFeedUrl(rule), { page: 1 });
    const { articles } = await this.listArticles(ctx, rule, feedUrl, '订阅');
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
