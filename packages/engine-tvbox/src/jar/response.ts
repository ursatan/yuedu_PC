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

export interface CatvodList {
  items: CatvodVod[];
  classes: CatvodClass[];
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

/** 取列表项里的 id/name/pic/remarks，兼容 `vod_*` 与简写字段 */
export function pickVod(v: CatvodVod): { id: string; title: string; pic?: string; remarks?: string } {
  const id = str(v['vod_id']) || str(v['id']) || str(v['url']);
  const title = str(v['vod_name']) || str(v['name']) || str(v['title']);
  const pic = str(v['vod_pic']) || str(v['pic']) || str(v['img']);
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
    items: [], classes: [], page: 1, pageCount: 0, total: 0, ...(reason ? { reason } : {}),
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

  if (!items.length && !classes.length) return empty('spider 返回的列表为空（站点结构可能变了）');
  return { items, classes, page, pageCount, total };
}

/** 列表项 → 统一条目（`payload` 带 vod_id，供后续 detail/play 使用） */
export function toUnifiedItems(list: CatvodList): UnifiedItem[] {
  const out: UnifiedItem[] = [];
  for (const v of list.items) {
    const p = pickVod(v);
    if (!p.id && !p.title) continue;
    const item: UnifiedItem = {
      id: p.id || p.title,
      kind: 'video',
      title: p.title || p.id,
      layout: 'grid-card',
      payload: { vodId: p.id },
      raw: v,
    };
    if (p.pic) item.cover = p.pic;
    if (p.remarks) item.subtitle = p.remarks;
    out.push(item);
  }
  return out;
}
