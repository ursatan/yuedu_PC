/**
 * catvod/jar spider 的 JSON 响应解析（`#891` S6）
 *
 * ## 为什么单独一层
 * jar spider 的方法都返回 **JSON 字符串**（不是对象），字段名是 TVBox 的 `vod_*` 约定。
 * 这层解析不碰进程、不碰网络 ⇒ 可以用真实样本做单测，是 S6 里唯一"完全可测"的部分。
 *
 * ## 真实样本形状（`boosj_open.js` 等）
 * ```json
 * homeContent    : {"class":[{"type_id":"1","type_name":"电影"}],"list":[{"vod_id","vod_name","vod_pic","vod_remarks"}]}
 * categoryContent: {"page":1,"pagecount":12,"limit":30,"total":360,"list":[…]}
 * detailContent  : {"list":[{…,"vod_content","vod_play_from","vod_play_url"}]}
 * ```
 *
 * ## 坑
 * - 有的 spider 返回 `""` 或 `"null"`（方法没实现 / 站点反爬），要当成**空**而不是报错；
 * - `pagecount` 可能是字符串 `"12"`；`limit/total` 只有分类页才有；
 * - 列表项字段名不统一（`vod_id` / `id`、`vod_name` / `name`）—— 这里做兼容取值。
 */
import type { UnifiedItem } from '@yuedu/core';

export interface CatvodVod {
  vod_id?: string;
  vod_name?: string;
  vod_pic?: string;
  vod_remarks?: string;
  vod_content?: string;
  vod_play_from?: string;
  vod_play_url?: string;
  [k: string]: unknown;
}

export interface CatvodClass {
  type_id: string;
  type_name: string;
}

/** spider 的二级筛选项（年份/地区/排序…）：`{n: 显示名, v: 提交值}` */
export interface CatvodFilterValue {
  n: string;
  v: string;
}

/** 某个分类（type_id）下的筛选组：`{key: 提交键, name: 组名, value: [...]}` */
export interface CatvodFilterGroup {
  key: string;
  name: string;
  value: CatvodFilterValue[];
}

/**
 * `#905` 分页信息：**spider 不给 `pagecount` 时不要判死**（荐片实测）。
 *
 * 荐片的 `categoryContent` 只回 `{"list":[…15 条…]}`，没有 `page`/`pagecount`/`total`。
 * 旧口径 `hasMore = pageCount > 0 && page < pageCount` ⇒ `pageCount=0` 恒 false
 * ⇒ 发现页「加载更多」永远点不动，而 spider 第 2 页明明是另外 15 条。
 *
 * 新口径：拿得到 pagecount 按它算；拿不到但本页有内容 ⇒ hasMore=true，
 * 由 UI 既有的「翻回来没有新增就收手」护栏兜底（多发一次请求，换「能翻的源真能翻」）。
 */
export function catvodPageInfo(
  parsed: { page: number; pageCount: number; total: number },
  requestedPage: number,
  itemCount: number,
): { page: number; pageCount: number; total: number; hasMore: boolean } {
  const known = parsed.pageCount > 0;
  const cur = known ? parsed.page || requestedPage : requestedPage;
  return {
    page: cur,
    pageCount: parsed.pageCount,
    total: parsed.total,
    hasMore: itemCount > 0 && (known ? cur < parsed.pageCount : true),
  };
}

export interface CatvodList {
  items: CatvodVod[];
  classes: CatvodClass[];
  /**
   * `#892` spider 的**二级筛选**：`{"1": [{key,name,value:[{n,v}]}]}`（键是 type_id）。
   * TVBox 的分类是**一级平铺**（`class`），年份/地区这类筛选走 `filters` + `categoryContent`
   * 的第 4 参数（extend HashMap）回传 —— 我们此前完全没消费它。
   */
  filters: Record<string, CatvodFilterGroup[]>;
  page: number;
  pageCount: number;
  total: number;
  /** 解析失败原因（返回空列表时给用户看） */
  reason?: string;
}

function str(v: unknown): string {
  if (v === undefined || v === null) return '';
  return String(v).trim();
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * `#913` **裸 base64 封面还原**（catvod `js2Proxy` 的降级形态）。
 *
 * 蜘蛛普遍写 `vod_pic: js2Proxy(true, type, key, 'img/', {}) + base64Encode(图片直链)`。
 * 上游 `js2Proxy` 返回自己的代理前缀；我们还没有图片代理路由，`js2Proxy` 只能返回空串，
 * 于是 `vod_pic` 变成**一整串 base64** —— 浏览器当 URL 加载必然失败（用户可见＝卡片无封面）。
 *
 * 这里只做**可证实**的还原：无 scheme / 无路径特征、整体是 base64 字符集，且解出来
 * **确实是 http(s) 直链**才替换；其余（相对路径、`data:`、普通图片名）一律原样返回。
 * 宁可少还原，也不把真实 URL 猜坏。
 */
export function decodeCatvodPic(raw: string): string {
  const s = String(raw ?? '').trim();
  if (!s) return s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) || s.startsWith('/') || s.startsWith('//')) return s;
  // base64 可含 `+ / =`，但不含 `.`；相对文件名（`p1.jpg`）因此不会被误判
  if (!/^[A-Za-z0-9+/=]{8,}$/.test(s)) return s;
  try {
    const decoded = Buffer.from(s, 'base64').toString('utf8').trim();
    if (/^https?:\/\/\S+$/i.test(decoded)) return decoded;
  } catch {
    /* 解不出来就原样返回 */
  }
  return s;
}

/** 取列表项里的 id/name/pic/remarks，兼容 `vod_*` 与简写字段 */
export function pickVod(v: CatvodVod): { id: string; title: string; pic?: string; remarks?: string } {
  const id = str(v['vod_id']) || str(v['id']) || str(v['url']);
  const title = str(v['vod_name']) || str(v['name']) || str(v['title']);
  const pic = decodeCatvodPic(str(v['vod_pic']) || str(v['pic']) || str(v['img']));
  const remarks = str(v['vod_remarks']) || str(v['remarks']) || str(v['note']);
  return { id, title, ...(pic ? { pic } : {}), ...(remarks ? { remarks } : {}) };
}

/**
 * 解析 spider 返回的 JSON 字符串。
 *
 * 空串 / `"null"` / 非 JSON 一律返回空列表 + `reason`，**不抛错** ——
 * 引擎的契约是「取不到就带原因返回空」，让 UI 能显示为什么，而不是 500。
 */
export function parseCatvodList(raw: string): CatvodList {
  const text = String(raw ?? '').trim();
  const empty = (reason?: string): CatvodList => ({
    items: [], classes: [], filters: {}, page: 1, pageCount: 0, total: 0, ...(reason ? { reason } : {}),
  });
  if (!text || text === 'null') return empty('spider 返回空结果（方法未实现或站点无数据）');

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return empty(`spider 返回的不是 JSON：${text.slice(0, 80)}`);
  }
  if (!json || typeof json !== 'object') return empty('spider 返回的 JSON 不是对象');

  const o = json as Record<string, unknown>;
  const listRaw = Array.isArray(o['list']) ? (o['list'] as unknown[]) : [];
  const items = listRaw.filter((x): x is CatvodVod => !!x && typeof x === 'object' && !Array.isArray(x));

  const classRaw = Array.isArray(o['class']) ? (o['class'] as unknown[]) : [];
  const classes: CatvodClass[] = classRaw
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    .map((c) => ({ type_id: str(c['type_id']), type_name: str(c['type_name']) }))
    .filter((c) => c.type_id || c.type_name);

  const page = num(o['page'], 1) || 1;
  const pageCount = num(o['pagecount'], 0);
  const total = num(o['total'], 0);

  // `#892` 解析二级筛选：值元素是 {n,v}（兼容 {name,value} 写法）
  const filters: Record<string, CatvodFilterGroup[]> = {};
  const fRaw = o['filters'];
  if (fRaw && typeof fRaw === 'object' && !Array.isArray(fRaw)) {
    for (const [tid, groups] of Object.entries(fRaw as Record<string, unknown>)) {
      if (!Array.isArray(groups)) continue;
      const gs: CatvodFilterGroup[] = [];
      for (const g of groups) {
        if (!g || typeof g !== 'object') continue;
        const go = g as Record<string, unknown>;
        const vals = Array.isArray(go['value']) ? (go['value'] as unknown[]) : [];
        const options = vals
          .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
          .map((x) => ({ n: str(x['n']) || str(x['name']), v: str(x['v']) || str(x['value']) }))
          // ★ v 为空是合法选项（「全部」）；只要 n 或 v 至少有一个非空
          .filter((x) => x.v || x.n);
        if (str(go['key']) && options.length) {
          gs.push({ key: str(go['key']), name: str(go['name']) || str(go['key']), value: options });
        }
      }
      if (gs.length) filters[tid] = gs;
    }
  }

  if (!items.length && !classes.length && !Object.keys(filters).length) {
    return empty('spider 返回的列表为空（站点结构可能变了）');
  }
  return { items, classes, filters, page, pageCount, total };
}

/** 列表项 → 统一条目（`payload` 带 vod_id，供后续 detail/play 使用） */
export function toUnifiedItems(list: CatvodList): UnifiedItem[] {
  const out: UnifiedItem[] = [];
  for (const v of list.items) {
    const p = pickVod(v);
    /**
     * `#898` **没有 vod_id 的卡片直接丢弃**。
     *
     * 实测（B站「影视解说」`csp_Bili`）：分类列表第一条是**直播/合集**位，
     * `{"vod_id":"","vod_name":"一起看觀影團 古装经典",…}` —— 没有 id。
     * 旧实现用 `p.id || p.title` 兜底 ⇒ 卡片上的 id 变成标题，
     * 点进去 `detailContent(["<标题>"])` 必然失败，用户看到「详情获取失败」，
     * **看起来像整条源坏了**（其实同页其余 19 条都能播）。
     * TVBox 的 detail/play 全部以 `vod_id` 为主键，没有 id 的条目本来就没有可播放内容，
     * 与其留一张点了就报错的卡片，不如不显示。
     */
    if (!p.id) continue;
    /**
     * `msearch:<id>` 是 TVBox 的「只搜详情」占位 id（豆瓣推荐等）：点卡片应由前端
     * 拿片名去搜、而不是开详情。把判据和片名一起带在 payload 里，前端不重复猜前缀。
     */
    const searchOnly = /^msearch:/i.test(p.id);
    const item: UnifiedItem = {
      id: p.id,
      kind: 'video',
      title: p.title || p.id,
      layout: 'grid-card',
      payload: { vodId: p.id, ...(searchOnly ? { searchOnly: true, title: p.title || '' } : {}) },
      raw: v,
    };
    if (p.pic) item.cover = p.pic;
    if (p.remarks) item.subtitle = p.remarks;
    out.push(item);
  }
  return out;
}
