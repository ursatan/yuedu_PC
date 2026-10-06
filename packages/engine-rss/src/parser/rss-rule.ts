/**
 * RssParserByRule 移植（上游 `model/rss/RssParserByRule.kt`，2026-10-06 精读全文 140 行）
 *
 * 上游行为要点（逐条对齐，不猜测）：
 *  - 入口 `parseXML(sortName, sortUrl, redirectUrl, body, rssSource, ruleData)`：
 *    body 空白抛错；ruleArticles 空白回落 RssParserDefault（调用方 engine.ts 已分派）。
 *  - `ruleArticles` 以 `-` 开头 = 结果倒序 —— core `AnalyzeRule.getElements` 已处理
 *    `-`/`+` 前缀（analyze.ts getElementsInner），这里**不重复剥**（#247：同判据两处必漂移）。
 *  - `ruleNextPage`：`PAGE`（大小写不敏感）⇒ nextUrl = sortUrl 本身（配合 URL 里的 {{page}} 递增）；
 *    否则 getString(ruleNextPage) 后 getAbsoluteURL(sortUrl, nextUrl)。
 *  - 逐 item：setRuleData(rssArticle) + setContent(item) 后
 *    title/pubDate/description/image/link 五条规则各自 getString；
 *    link 用 getString(ruleLink, isUrl=true)（相对补全基准 = baseUrl = sortUrl）；
 *    image 用 getAbsoluteURL(**sourceUrl**, it)（基准是源 URL，与 link 不同）；
 *    image 异常吞掉留空（上游 try/catch）；title 空白的 item **丢弃**。
 *  - `type` 是**源级**字段（0网页/1图片/2视频），逐 item 原样继承。
 *  - variable（ruleData.getVariable()）传给 RssArticle —— 本仓 RssArticle 无该字段，不搬。
 */

import { AnalyzeRule, resolveUrl, type AnalyzeEnv } from '@yuedu/core';
import type { RssSourceRule } from '../model/rss-source';
import type { RssArticle } from './rss-xml';

export interface RssRuleParseResult {
  articles: RssArticle[];
  nextUrl: string | null;
}

export async function parseRssByRule(
  body: string,
  sortUrl: string,
  source: RssSourceRule,
  env: AnalyzeEnv,
  sortName: string,
): Promise<RssRuleParseResult> {
  const analyzeRule = new AnalyzeRule(env).setContent(body, sortUrl);
  const collections = (await analyzeRule.getElements(source.ruleArticles!)) as unknown[];

  // 下一页链接（上游 RssParserByRule.kt:56-67）
  let nextUrl: string | null = null;
  if (source.ruleNextPage) {
    if (source.ruleNextPage.toUpperCase() === 'PAGE') {
      nextUrl = sortUrl;
    } else {
      const n = await analyzeRule.getString(source.ruleNextPage);
      if (n) nextUrl = resolveUrl(sortUrl, n);
    }
  }

  const articles: RssArticle[] = [];
  // 上游 RssArticle 主键 = (origin, link, sort)，RssParserByRule 不设 order（恒 0）；
  // 本仓 order 用于列表展示序号（与 default 路径同从 0 递增）
  let order = 0;
  for (const item of collections) {
    analyzeRule.setContent(item, sortUrl);
    const title = await analyzeRule.getString(source.ruleTitle ?? '');
    if (!title.trim()) continue; // 上游 getItem：title 空白返回 null（丢弃）
    const pubDate = (await analyzeRule.getString(source.rulePubDate ?? '')) || null;
    // ruleDescription 空 = 「描述规则为空，将会解析内容页」（上游 item 日志原话）——描述留空
    const description = source.ruleDescription ? (await analyzeRule.getString(source.ruleDescription)) || null : null;
    let image: string | null = null;
    if (source.ruleImage) {
      try {
        const it = await analyzeRule.getString(source.ruleImage);
        if (it) image = resolveUrl(source.sourceUrl, it);
      } catch {
        // 上游 catch 后只打日志（图规则求值异常不炸列表）——留痕不静默
        console.log(`[rss] 源 ${source.sourceName}(${source.sourceUrl}) ruleImage 求值异常（该条无图）`);
      }
    }
    const link = await analyzeRule.getString(source.ruleLink ?? '', true);
    articles.push({
      origin: source.sourceUrl,
      sort: sortName,
      title,
      order: order++,
      link,
      pubDate,
      description,
      content: null,
      image,
      type: source.type,
    });
  }
  return { articles, nextUrl };
}
