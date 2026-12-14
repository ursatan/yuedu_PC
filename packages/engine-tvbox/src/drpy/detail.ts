/**
 * drpy 详情（`#891` C5）
 *
 * ## 上游语义（`drpy2.min.js` 的 `detail` / `detailParse`）
 * ```
 * id 若含 `$`：`fyclass$地址` 拆开；地址再 `split('@@')[0]`
 *   · 不含 `/` 且非 http ⇒ rule.detailUrl.replaceAll('fyid', id).replaceAll('fyclass', fyclass)
 *   · 含 `/`              ⇒ urljoin(rule.homeUrl, id)
 *   · 纯 http             ⇒ 原样
 * 二级 = '*'            ⇒ 无详情页，一条 `嗅探播放$MY_URL`
 * 二级 = {title,desc,content,img,tabs,lists,...} ⇒ 取页后按模板解析
 * ```
 *
 * ## 本模块的边界（如实失败，不静默）
 * - `二级:'js:…'`：整段任意 JS，需要完整沙箱与 RPC，首版不执行；
 * - `二级:'模板名'`：模板正文在引擎自带的 `lib/模板.js`，规则文件里没有，无法还原；
 * - `tabs/lists` 为 `js:`：同上。
 *
 * ## 宽容处理（与上游的一处刻意差异）
 * `tabs` 选择器命中 0 项时，退回单线路「道长在线」。真实规则常因站点改版让 tab 选择器失效，
 * 但播放列表还在；上游此时会给出 0 线路（点进详情一片空白），我们至少把剧集列出来。
 */

import type { DrpyParsed, DrpyRule } from './rule';
import { jsonGet, jsonList, jsonText, pdfh, queryElements, toAbsolute } from './rule';
import type { JarDetail, JarEpisode } from '../jar/detail';

export type DrpyDetailMode = 'object' | 'star' | 'unsupported';

export interface DrpyDetailPlan {
  mode: DrpyDetailMode;
  /** 需要抓取的详情页地址（star 模式即直接播放地址） */
  url: string;
  /** `$` 前段的分类 id（rule.detailUrl 的 fyclass 占位） */
  fyclass: string;
  /** 原始 id 里 `@@` 前的部分（详情页标识） */
  detailId: string;
  /** 客户端传入的原始 id（`二级:'*'` 要从 `@@` 后取片名/封面） */
  rawId: string;
  reason?: string;
}

function str(v: unknown): string {
  if (v === undefined || v === null) return '';
  return String(v);
}

/** 上游 init 后的 `rule.homeUrl`：默认等于 host；写了就与 host 拼接 */
function homeUrlOf(rule: DrpyRule): string {
  const host = str(rule.host).trim();
  const hu = str(rule.homeUrl).trim();
  return hu ? toAbsolute(hu, host) : host;
}

/** `#891` 计算详情页地址（与上游 `detail(vod_url)` 对齐） */
export function planDrpyDetail(rule: DrpyRule, rawId: string): DrpyDetailPlan {
  const original = str(rawId).trim();
  let fyclass = '';
  let id = original;
  const dollar = id.indexOf('$');
  if (dollar >= 0) {
    fyclass = id.slice(0, dollar);
    id = id.slice(dollar + 1);
  }
  const detailId = id.split('@@')[0] ?? '';

  const host = str(rule.host).trim();
  const home = homeUrlOf(rule);
  const detailTpl = str(rule.detailUrl).trim()
    ? toAbsolute(str(rule.detailUrl).trim(), host)
    : '';

  let url = '';
  if (!/^https?:\/\//i.test(detailId) && !detailId.includes('/')) {
    url = detailTpl.replaceAll('fyid', detailId).replaceAll('fyclass', fyclass);
  } else if (detailId.includes('/')) {
    url = toAbsolute(detailId, home);
  } else {
    url = detailId;
  }
  if (!url) url = detailId;

  const level = rule['二级'];
  const unsupported = (reason: string): DrpyDetailPlan => ({
    mode: 'unsupported', url, fyclass, detailId, rawId: original, reason,
  });

  if (level === '*') return { mode: 'star', url, fyclass, detailId, rawId: original };
  if (typeof level === 'string') {
    if (level.trim().startsWith('js:')) {
      return unsupported('该规则的二级是整段 JS（需要沙箱执行），详情暂未接通');
    }
    if (level.trim()) {
      return unsupported(`该规则引用内置详情模板「${level.trim()}」，本仓未内置模板库，详情暂未接通`);
    }
    return unsupported('规则没有二级详情模板');
  }
  if (!level || typeof level !== 'object' || Array.isArray(level)) {
    return unsupported('规则没有二级详情模板');
  }

  const o = level as Record<string, unknown>;
  if (str(o['tabs']).trim().startsWith('js:')) {
    return unsupported('该规则的 tabs 是 js 脚本，详情暂未接通');
  }
  if (str(o['lists']).trim().startsWith('js:')) {
    return unsupported('该规则的 lists 是 js 脚本，详情暂未接通');
  }
  if (!url) return unsupported('无法确定详情页地址（规则缺 detailUrl 且 id 不是路径）');
  return { mode: 'object', url, fyclass, detailId, rawId: original };
}

function fail(title: string, reason: string, cover?: string): JarDetail {
  return { title, meta: {}, groups: [], reason, ...(cover ? { cover } : {}) };
}

/** 解析详情页 HTML/JSON → 统一详情中间结构（多线路 + 剧集） */
export function parseDrpyDetail(parsed: DrpyParsed, plan: DrpyDetailPlan, html: string): JarDetail {
  const rule = parsed.rule;
  const level = rule['二级'];
  const o = (level && typeof level === 'object' && !Array.isArray(level))
    ? (level as Record<string, unknown>)
    : {};

  // `二级:'*'`：无详情页，直接把一级链接当播放地址
  if (plan.mode === 'star') {
    const extra = str(plan.rawId).split('@@');
    const title = extra[1] || plan.detailId || '片名';
    const cover = extra[2] ? toAbsolute(extra[2], plan.url) : undefined;
    const line = '道长在线';
    const episode: JarEpisode = { flag: line, name: '嗅探播放', url: plan.url };
    return { title, ...(cover ? { cover } : {}), meta: {}, groups: [{ flag: line, episodes: [episode] }] };
  }
  if (plan.mode === 'unsupported') return fail(plan.detailId || '详情', plan.reason ?? '详情暂未接通');

  const isJson = Boolean(o['is_json']) || Number(o['is_json']) === 1;
  let root: unknown;
  if (isJson) {
    try {
      root = JSON.parse(html);
    } catch {
      return fail(plan.detailId, '详情页不是合法 JSON（规则标了 is_json）');
    }
  }
  const pick = (field: unknown): string[] => String(field ?? '').split(';').map((seg) => {
    const s = seg.trim();
    if (!s) return '';
    return isJson ? jsonText(jsonGet(root, s)) : pdfh(html, s);
  });

  const titleFields = pick(o['title']);
  const descFields = pick(o['desc']);
  const contentFields = pick(o['content']);
  const imgFields = pick(o['img']);

  const title = (titleFields[0] ?? '').trim() || plan.detailId || '片名';
  const cover = imgFields[0] ? toAbsolute(imgFields[0].trim(), plan.url) : undefined;

  const meta: Record<string, string> = {};
  const addMeta = (label: string, v: string): void => { if (v && v.trim()) meta[label] = v.trim(); };
  addMeta('类型', titleFields[1] ?? '');
  addMeta('更新', descFields[0] ?? '');
  addMeta('年份', descFields[1] ?? '');
  addMeta('地区', descFields[2] ?? '');
  addMeta('主演', descFields[3] ?? '');
  addMeta('导演', descFields[4] ?? '');

  const summary = (contentFields[0] ?? '').trim();
  const remarks = (descFields[0] ?? '').trim();

  // —— 线路名：tabs ——
  const tabsRule = str(o['tabs']).trim();
  let lineNames: string[] = [];
  if (tabsRule) {
    const tabSel = tabsRule.split(';')[0] ?? '';
    const tabText = str(o['tab_text']).trim() || 'body&&Text';
    let rawNames: string[] = [];
    if (isJson) {
      rawNames = jsonList(root, tabSel).map((it) => (typeof it === 'string' ? it : jsonText(jsonGet(it, tabText))));
    } else {
      for (const el of queryElements(html, tabSel)) rawNames.push(pdfh(el.outerHTML, tabText));
    }
    const exclude = str(o['tab_exclude']).trim();
    const seen = new Map<string, number>();
    for (const raw of rawNames) {
      const name = (raw ?? '').trim() || '线路空';
      if (exclude) {
        try { if (new RegExp(exclude).test(name)) continue; } catch { /* 非法排除正则忽略 */ }
      }
      const n = (seen.get(name) ?? 0) + 1;
      seen.set(name, n);
      lineNames.push(n > 1 ? `${name}${n - 1}` : name);
    }
  }
  // tabs 缺失或选择器失效：退回单线路（站点改版时不至于整个详情空白）
  if (!lineNames.length) lineNames = ['道长在线'];

  // —— 剧集：lists ——
  const listsRule = str(o['lists']).trim();
  if (!listsRule) {
    return { ...fail(title, '二级没有 lists（详情页模板不完整）', cover), meta, ...(summary ? { summary } : {}) };
  }
  const listText = str(o['list_text']).trim() || 'body&&Text';
  const listUrl = str(o['list_url']).trim() || 'a&&href';
  const listPrefix = str(o['list_url_prefix']);
  const tabExt = tabsRule.includes(';') ? (tabsRule.split(';')[1] ?? '') : '';

  const groups: Array<{ flag: string; episodes: JarEpisode[] }> = [];
  for (let i = 0; i < lineNames.length; i += 1) {
    const baseName = lineNames[i]!;
    const ext = tabExt
      ? pdfh(html, tabExt.replaceAll('#idv', baseName).replaceAll('#id', String(i))).trim()
      : '';
    const lineName = ext || baseName;
    const selector = listsRule.replaceAll('#idv', lineName).replaceAll('#id', String(i));
    const episodes: JarEpisode[] = [];
    if (isJson) {
      // JSON 形态：lists 是 JSON 路径，list_text / list_url 是行内字段路径
      for (const row of jsonList(root, selector)) {
        const name = jsonText(jsonGet(row, listText)).trim() || `第${episodes.length + 1}集`;
        const href = jsonText(jsonGet(row, listUrl)).trim();
        if (!href) continue;
        const url = toAbsolute(href, plan.url);
        episodes.push({ flag: lineName, name, url });
      }
    } else {
      for (const el of queryElements(html, selector)) {
        const name = pdfh(el.outerHTML, listText).trim() || `第${episodes.length + 1}集`;
        const href = pdfh(el.outerHTML, listUrl).trim();
        if (!href) continue;
        const combined = listPrefix ? `${listPrefix}${href}` : href;
        const url = /^[a-z][a-z0-9+.-]*:/i.test(combined) ? combined : toAbsolute(combined, plan.url);
        episodes.push({ flag: lineName, name, url });
      }
    }
    if (episodes.length) groups.push({ flag: lineName, episodes });
  }

  if (!groups.length) {
    return {
      ...fail(title, '详情里没有可播放线路（lists 未取到条目）', cover),
      meta, ...(summary ? { summary } : {}), ...(remarks ? { remarks } : {}),
    };
  }
  return {
    title,
    meta,
    groups,
    ...(cover ? { cover } : {}),
    ...(summary ? { summary } : {}),
    ...(remarks ? { remarks } : {}),
  };
}
