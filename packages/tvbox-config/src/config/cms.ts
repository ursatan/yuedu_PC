/**
 * TVBox CMS 站点 → 本仓 `engine-maccms` 的源形态
 *
 * 这是「最便宜的一块覆盖率」：TVBox 的 type 0（XML，`ac=videolist`）与 type 1（JSON，`ac=detail`）
 * 在协议上就是苹果 CMS 的两副面孔，而本仓 `engine-maccms` 早已支持：
 *   · XML：`packages/engine-maccms/src/xml.ts`（`<rss>` → 标准 JSON 形状）
 *   · `ac` 链回退：`engine.ts:142-151`（search/detail → videolist → list）
 * ⇒ **不写新解析器**，只把站点字段投影成 CMS 源。
 *
 * ⚠️ 引擎之间**禁止互相 import**（接入规范 §1 + 架构约束），所以这里**不 import
 * `@yuedu/engine-maccms`**：只声明一份**结构相同**的最小接口，产出普通对象，
 * 由 facade 在入库时挂上 `kind: 'maccms'`。这样两边都不需要知道对方存在。
 */

import type { TvBoxSite } from './model';
import { triageSite } from './triage';

/**
 * 与 `engine-maccms` 的 `CmsSource` **结构兼容**的最小投影（故意不复用其类型）。
 * 字段含义见 `packages/engine-maccms/src/model/cms-source.ts:120-160`。
 */
export interface CmsSourceLike {
  name?: string;
  /** 站点 API 根 */
  apiUrl: string;
  /** `json`（默认）或 `xml`（`at/xml`） */
  format: 'xml' | 'json';
  /** 播放地址再解析模板 */
  playUrl?: string;
  header?: Record<string, string>;
}

/**
 * 只有分诊为 `cms` 的站点才能投影；其余返回 `undefined`（调用方按 tvbox 源处理）。
 *
 * 注意 `format` 必须显式写：TVBox 的 type 0 站点很多并不带 `/at/xml/` 后缀，
 * 靠 `apiUrl` 自动推断会判成 json，于是拿 XML 当 JSON 解析、列表恒 0 条。
 */
export function toCmsSource(site: TvBoxSite): CmsSourceLike | undefined {
  const t = triageSite(site);
  if (t.runtime !== 'cms' || !t.cmsFormat) return undefined;

  const out: CmsSourceLike = {
    name: site.name,
    apiUrl: site.api,
    format: t.cmsFormat,
  };
  if (site.playUrl) out.playUrl = site.playUrl;
  if (site.header) out.header = site.header;
  return out;
}
