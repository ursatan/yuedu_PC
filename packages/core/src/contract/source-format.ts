/**
 * 源格式归属判据 —— **RSS / feed 形态的唯一实现**（`C-1`，R22）。
 *
 * ## 为什么要有这个文件（别再造第二份）
 * 同一条判据此前有两份，且已经漂移：
 *   · `@yuedu/engine-rss` 的 `detectRssSource` —— R21 起认 feed **形态**
 *     （URL 后缀 + 一次 `content-type` 探测），见 `rss-source.ts:150`；
 *   · `@yuedu/facade` 的 `looksRss` 副本（`importer.ts:263`）—— 只认**特征字段**。
 * ⇒ 只填 `{sourceName, sourceUrl:'https://a/feed'}` 的订阅源在导入预览里仍按 Legado 报
 *   「缺少 bookSourceUrl」，自动识别永远选不中它（`C-1` 的成因正是「再抄一份」）。
 *
 * 这里把判据收成**一份**，两侧只调这里：
 *   · facade 预览：`looksRssSource`（不带探测，只判格式归属）；
 *   · engine-rss：`detectRssSource` / `detectRssSourceWithProbe` 由本文件提供，
 *     引擎包 `model/rss-source.ts` 原样 re-export（导出名与签名一个不改）。
 *
 * ## 契约出口约束（改前先读 `contract/index.ts` 文件头）
 * 只依赖同目录 `./source-kind`（零 import 的 `isLegadoBookSource`）——无 `node:` 内建、
 * 无 jsdom、无副作用。从 core **根出口**（`src/index.ts`）导出；facade 只认根出口，
 * 不深链 `core/src/...`。
 */

import { isLegadoBookSource } from './source-kind';

/**
 * 「真」标记的宽松判据：`true / 'true' / 1 / '1'`。
 * 用户 2026-12-06（腾漫）：库里 `singleUrl` 是字符串 `"true"`，旧判据 `=== true` 恒假
 * ⇒ 单 URL 源被当普通 RSS 去解析首页 ⇒ 0 条 + `SELECTOR_MISS`。
 *
 * ★ **唯一实现**：`looksRssSource` / `detectRssSource` 的特征字段与
 *   `compileRssSource` 的 `singleUrlOnly` 共用这一份（`B-15`：同一份库数据在 detect 与
 *   compile 两处结论相反，就是两处各写一份 `=== true` 的后果）。
 */
export function isTruthyFlag(v: unknown): boolean {
  return v === true || v === 'true' || v === 1 || v === '1';
}

/**
 * feed 形态的 URL 后缀判据：`*.xml` / `*.rss` / `/feed` / `/rss`。
 *
 * 只认**路径**：query/fragment 里出现 `feed` 不算（`?from=feed` 太常见，会误伤普通网页）。
 * `*.xml` 也要求落在路径末段（`/rss.php?s=/feed` 这类不吃后缀分支）。
 */
export function looksFeedUrl(url: unknown): boolean {
  if (typeof url !== 'string' || !url.trim()) return false;
  let pathname: string;
  try {
    pathname = new URL(url.trim()).pathname.toLowerCase();
  } catch {
    return false;
  }
  if (/\.(?:xml|rss)$/.test(pathname)) return true;
  return /(?:^|\/)(?:feed|rss)(?:\/|$)/.test(pathname);
}

/**
 * 响应头 `content-type` 是否 feed 形态：
 * `application/rss+xml` / `application/atom+xml` / `text/rss+xml` / `text/atom+xml`。
 *
 * 刻意**不收** `text/xml` / `application/xml`：sitemap、RPC、SVG 都是这两种，
 * 收了会把「不是 RSS」的站判成 RSS（`C-1` 的误判用例就是这条线）。
 */
export function isFeedContentType(ct: unknown): boolean {
  return typeof ct === 'string' && /^(?:application|text)\/(?:rss|atom)\+xml\b/i.test(ct.trim());
}

/** RssSource 特征字段（书源没有这些键）：命中即 RSS，不再看 URL 形态。 */
function hasRssFeatureFields(o: Record<string, unknown>): boolean {
  return (
    typeof o.ruleArticles === 'string'
    || typeof o.sortUrl === 'string'
    || typeof o.articleStyle === 'number'
    || isTruthyFlag(o.singleUrl)
    || typeof o.nextContentUrl === 'string'
    || typeof o.startHtml === 'string'
    || typeof o.shouldOverrideUrlLoading === 'string'
  );
}

/**
 * detect 的**前置排除**：非对象 / 书源形态 / 空 `sourceUrl` 一律不是 RSS。
 *
 * 书源形态复用契约层唯一判据 `isLegadoBookSource`（上游 `BookSourceImport.kt:122-126`
 * 的 `requireBookSourceUrl()`：主键非空即书源，纯空白也算「有主键」）。
 */
function isRssSourceCandidate(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const o = raw as Record<string, unknown>;
  if (isLegadoBookSource(o)) return false;
  return typeof o.sourceUrl === 'string' && o.sourceUrl.length > 0;
}

/**
 * 格式归属判据（**导入预览用**，不联网、不探测）：是否 RSS 订阅源。
 *
 * 两层：① RssSource 特征字段；② feed 形态（`looksFeedUrl`）。
 * 探测纠偏只存在于 `detectRssSource` 的 `contentType` 分支 / `detectRssSourceWithProbe`。
 */
export function looksRssSource(raw: unknown): boolean {
  if (!isRssSourceCandidate(raw)) return false;
  const o = raw as Record<string, unknown>;
  if (hasRssFeatureFields(o)) return true;
  return looksFeedUrl(o.sourceUrl);
}

/** `detectRssSource` 的可选项：一次响应头探测的**结果**（由调用方取，引擎不联网） */
export interface RssDetectOptions {
  /**
   * `content-type` 探测结果。给了就**以探测为准**（`.xml` 但正文是 HTML ⇒ 不是 RSS）；
   * 没探到/取不到 ⇒ 留空，退回 URL 后缀判据。探测失败（异常/超时）由调用方给 `undefined`。
   */
  contentType?: string | null;
}

/**
 * detect：是否 RSS 订阅源（engine-rss 的 `detectRssSource` 实现，原样 re-export）。
 *
 * 判据顺序（与 R21 逐字一致）：
 *  ① 显式书源形态 / 空 `sourceUrl` 先排除；
 *  ② RssSource 特征字段命中 ⇒ 是；
 *  ③ 有 `contentType` 探测结果 ⇒ 以探测为准；
 *  ④ 否则退回 URL 形态（`looksFeedUrl`）。
 *
 * 探测失败（异常/超时）一律按「不是 RSS」处理，**不抛错** —— detect 在注册表里是
 * 「问一句认不认」，抛错会让整轮自动识别中断。
 */
export function detectRssSource(raw: unknown, opts: RssDetectOptions = {}): boolean {
  if (!isRssSourceCandidate(raw)) return false;
  const o = raw as Record<string, unknown>;
  if (hasRssFeatureFields(o)) return true;
  const ct = typeof opts.contentType === 'string' ? opts.contentType.trim() : '';
  if (ct) return isFeedContentType(ct);
  return looksFeedUrl(o.sourceUrl);
}

/** 一次响应头探测的回调（返回 `content-type`；拿不到返回 `null`） */
export type FeedContentTypeProbe = (url: string) => Promise<string | null> | string | null;

/**
 * 带 `content-type` 探测的 detect（`C-1`）：只在「特征字段不认得」时才探一次。
 *
 * · 特征字段命中 ⇒ 直接 true（不浪费一次请求）；
 * · 探测抛错/超时 ⇒ **false**（按「不是 RSS」处理，不向上抛）；
 * · 探到 `text/html` ⇒ false（`.xml` 后缀但正文是网页，实测有站这么干）；
 * · 探不到（`null`）⇒ 退回 URL 形态判据。
 */
export async function detectRssSourceWithProbe(
  raw: unknown,
  probe: FeedContentTypeProbe,
): Promise<boolean> {
  if (!isRssSourceCandidate(raw)) return false;
  const o = raw as Record<string, unknown>;
  if (hasRssFeatureFields(o)) return true;
  const shaped = looksFeedUrl(o.sourceUrl);
  try {
    const ct = await probe(o.sourceUrl as string);
    return ct ? isFeedContentType(ct) : shaped;
  } catch {
    return false;
  }
}
