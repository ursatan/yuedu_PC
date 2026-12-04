/**
 * jar spider 的 detail / play 解析（`#891`）
 *
 * ## 数据形态（catvod 约定）
 * ```
 * detailContent(["id"]) →
 *   {"list":[{"vod_id","vod_name","vod_pic","vod_content","vod_year","vod_area","vod_actor",
 *             "vod_play_from":"flag1$$$flag2","vod_play_url":"第1集$url1#第2集$url2$$$第1集$url3"}]}
 * playerContent(flag, url, vipFlags) →
 *   {"parse":0,"url":"https://cdn/x.m3u8","header":{"Referer":"…"}}
 *   {"parse":1,"playUrl":"https://jx/?url=…","url":"…"}   ← 需要外部解析接口
 * ```
 *
 * ## 两个必须处理的历史包袱
 * 1. **分隔符不统一**：`$$$` 分线路、`#` 分集、`$` 分「名称/地址」；
 *    但也有源只给 `#` 不给 `$$$`，或名称里带 `$`。这里按「先从右切断 url」处理。
 * 2. **`parse>0` 意味着要外部解析接口**：本仓立场是不内置、不预置（见 NOTICE），
 *    因此解析出来但**明确拒绝**，让用户自备直链 —— 不能悄悄接一个公共接口。
 */
import type { UnifiedChapter, UnifiedDetail } from '@yuedu/core';

import { pickVod, type CatvodVod } from './response';

export interface JarEpisode {
  /** 线路标识（`vod_play_from` 的一项） */
  flag: string;
  name: string;
  url: string;
}

export interface JarDetail {
  vod?: CatvodVod;
  title: string;
  cover?: string;
  summary?: string;
  remarks?: string;
  meta: Record<string, string>;
  groups: Array<{ flag: string; episodes: JarEpisode[] }>;
  reason?: string;
}

function str(v: unknown): string {
  if (v === undefined || v === null) return '';
  return String(v).trim();
}

/**
 * 拆「名称$地址」。
 *
 * 用**最后一个** `$` 切：有些站点剧集名里带 `$`（如 `第1集$特别篇$http://…`），
 * 从左切会把地址切坏。
 */
function splitNameUrl(seg: string): { name: string; url: string } {
  const t = seg.trim();
  const i = t.lastIndexOf('$');
  if (i < 0) return { name: '', url: t };
  return { name: t.slice(0, i).trim(), url: t.slice(i + 1).trim() };
}

/** 解析 `vod_play_from` / `vod_play_url` 成线路分组 */
export function parsePlayGroups(playFrom: string, playUrl: string): Array<{ flag: string; episodes: JarEpisode[] }> {
  const froms = playFrom.split('$$$').map((s) => s.trim()).filter(Boolean);
  const urlGroups = playUrl.split('$$$');

  // 没有 from 时用「线路1」占位，保持结构一致
  const flags = froms.length ? froms : urlGroups.map((_, i) => `线路${i + 1}`);
  const out: Array<{ flag: string; episodes: JarEpisode[] }> = [];

  urlGroups.forEach((group, gi) => {
    const flag = flags[gi] ?? `线路${gi + 1}`;
    const episodes: JarEpisode[] = [];
    for (const seg of group.split('#')) {
      if (!seg.trim()) continue;
      const { name, url } = splitNameUrl(seg);
      if (!url) continue;
      episodes.push({ flag, name: name || `第${episodes.length + 1}集`, url });
    }
    if (episodes.length) out.push({ flag, episodes });
  });
  return out;
}

/** 解析 `detailContent` 返回的 JSON */
export function parseCatvodDetail(raw: string): JarDetail {
  const empty = (reason: string): JarDetail => ({ title: '', meta: {}, groups: [], reason });
  const text = String(raw ?? '').trim();
  if (!text || text === 'null') return empty('spider 返回空结果（详情未实现或站点无数据）');

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return empty(`spider 返回的不是 JSON：${text.slice(0, 80)}`);
  }
  const list = (json && typeof json === 'object' && Array.isArray((json as Record<string, unknown>)['list']))
    ? ((json as Record<string, unknown>)['list'] as unknown[])
    : [];
  const first = list.find((x): x is CatvodVod => !!x && typeof x === 'object' && !Array.isArray(x));
  if (!first) {
    // `#893b` spider 顶层 msg 是**给用户看的原因**——网盘源实测返回
    // `{"list":[],"msg":"该资源暂无可用网盘链接（需夸克/UC/百度）"}`。
    // 此前丢掉 msg，UI 只能显示笼统的「详情列表为空」，用户无从知道要配网盘 cookie。
    const msg = (json && typeof json === 'object' ? String((json as Record<string, unknown>)['msg'] ?? '').trim() : '');
    return empty(msg || '详情列表为空（站点结构可能变了）');
  }

  const p = pickVod(first);
  const meta: Record<string, string> = {};
  for (const [k, label] of [
    ['vod_year', '年份'], ['vod_area', '地区'], ['vod_actor', '主演'],
    ['vod_director', '导演'], ['type_name', '类型'], ['vod_lang', '语言'],
  ] as const) {
    const v = str(first[k]);
    if (v) meta[label] = v;
  }

  const summary = str(first['vod_content']) || str(first['vod_blurb']) || str(first['desc']);
  const groups = parsePlayGroups(str(first['vod_play_from']), str(first['vod_play_url']));

  return {
    vod: first,
    /**
     * `#915` **不要用 id 兜底标题**。
     *
     * 央视类 spider（`cntv` / `dxawi` 同一份脚本）的 `detail(id)` 只回
     * `{vod_id, vod_play_from, vod_play_url}` —— 片名/封面只存在于**列表项**。
     * 旧实现 `p.title || p.id` 把 32 位 hash（guid）当标题，详情页片名位置就是它；
     * 空标题应留给 `toUnifiedDetail` 用列表提示补，最后才退回 id。
     */
    title: p.title,
    ...(p.pic ? { cover: p.pic } : {}),
    ...(summary ? { summary } : {}),
    ...(p.remarks ? { remarks: p.remarks } : {}),
    meta,
    groups,
    ...(groups.length ? {} : { reason: '详情里没有可播放线路（vod_play_url 为空）' }),
  };
}

/**
 * `#899` **「点击换线」这类占位线路排到最后**。
 *
 * 实测（热播 `csp_AppRJ`，片《主角》）：三条线路名分别是
 *   `线路二 (点击换线)` / `线路三 (勿信广告)` / `线路四 (勿信广告)`
 * 而 **第一条根本播不出来**（`{"msg":"播放链接解析失败"}`，178ms 本地即返回），
 * 后两条都是正常 m3u8。默认选第一条 ⇒ 用户点开就说「该源播不了」，
 * 其实换个线路就行 —— 站点自己都在名字里写了「点击换线」。
 *
 * 所以：名字里带「换线 / 失效 / 无效 / 不可用」的线路**稳定**排到末尾
 * （其余保持原顺序，不做任何「哪个线路更好」的猜测）。
 */
const DUD_LINE_RE = /换线|失效|无效|不可用/;

export function orderPlayGroups<T extends { flag: string }>(groups: T[]): T[] {
  const ok: T[] = [];
  const dud: T[] = [];
  for (const g of groups) (DUD_LINE_RE.test(g.flag) ? dud : ok).push(g);
  return [...ok, ...dud];
}

/**
 * `#915` **列表项给详情的兜底展示信息**。
 *
 * 有些 spider 的 `detailContent` 只回主键与播放串（央视 `cntv`/`dxawi` 实测：
 * `detail(id)` 只拼一条 m3u8），片名/封面只存在于 `homeContent`/`categoryContent` 的
 * 列表项。调用方把最近一次列表项的名称/封面传进来，详情缺字段时用它补齐，
 * 避免把 32 位 `vod_id`（hash）当标题、以及详情页无封面。
 */
export interface DetailHint {
  title?: string;
  cover?: string;
}

/** 映射成统一详情：每集一条 chapter，`payload` 带 flag+url 供 play 使用 */
export function toUnifiedDetail(d: JarDetail, id: string, hint?: DetailHint): UnifiedDetail {
  const chapters: UnifiedChapter[] = [];
  const groups = orderPlayGroups(d.groups);
  const multi = groups.length > 1;
  for (const g of groups) {
    /**
     * `#893e` **多线路按「卷」分节**，不再摊平。
     *
     * 用户实测（懂片等）：30 条线路 × 每条 30 集，摊平成 900 个
     * 「线路名 · 第N集」——UI 实际上只有一张平铺列表，线路维度丢失。
     * 契约里现成的 `isVolume`（卷标题行，分节展示、不可点击）正好承载线路：
     * 每条线路前插一行卷标题，集名保持干净（不再重复线路前缀）。
     */
    if (multi) {
      chapters.push({ title: g.flag, payload: null, isVolume: true, order: chapters.length });
    }
    for (const ep of g.episodes) {
      chapters.push({
        title: ep.name,
        payload: { flag: g.flag, url: ep.url },
        order: chapters.length,
      });
    }
  }
  const detail: UnifiedDetail = {
    id,
    kind: 'video',
    title: d.title || hint?.title || id,
    meta: d.meta,
    chapters,
    raw: d.vod,
  };
  const cover = d.cover || hint?.cover;
  if (cover) detail.cover = cover;
  if (d.summary) detail.summary = d.summary;
  if (d.remarks) detail.subtitle = d.remarks;
  if (!chapters.length) detail.tocError = d.reason ?? '没有解析到剧集';
  return detail;
}

export interface CatvodPlay {
  url?: string;
  headers?: Record<string, string>;
  /** true = 需要外部解析接口（jx）。本仓不内置，调用方应拒绝 */
  needParse: boolean;
  reason?: string;
}


/**
 * `#906` **拆掉 spider 自带的本地代理**。
 *
 * 夸克系 spider（至臻/快映/玩偶…）转存成功后，`playerContent` 返回的不是 CDN 直链，而是
 * **它自己进程里 NanoHTTPD 的地址**：
 * ```
 * http://127.0.0.1:7778/?url=https%3A%2F%2Fdl-c-zb-u.drive.quark.cn%2F…
 * ```
 * 那是 App 端（同一进程内起了 HTTP 服务）才成立的形态。我们的 JVM 是独立进程、端口也常被
 * 并发的 worker 抢掉，把它交给播放器就是「点了没反应」。
 *
 * 好在**真正的签名直链就在 `url` 参数里**（`auth_key` 已带），直接解出来就能播。
 * 只认「本机回环 + 有 url 参数」这一种形态，其余一律原样返回（不猜）。
 */
export function unwrapSpiderLocalProxy(rawUrl: string): string {
  let cur = String(rawUrl ?? '').trim();
  for (let i = 0; i < 3; i += 1) {
    let u: URL;
    try {
      u = new URL(cur);
    } catch {
      return cur;
    }
    const loopback = /^(127\.0\.0\.1|localhost|\[::1\]|0\.0\.0\.0)$/i.test(u.hostname);
    if (!loopback) return cur;
    /**
     * 形态 B（`#945` wexguard 系）：`http://127.0.0.1:9978/proxy?do=X&domain=<b64>&path=<b64>&ck=…&type=…`
     * —— 也是「spider 自己起的代理」，但它把真地址拆成两段 base64。
     * 实测（2026-12-04）：解出的 `http://chw.ycblhs.com/vod/m3u8/…/index3.m3u8` **200 m3u8**
     * （带 Referer 反而 403），所以只要还原，不需要那个代理进程。
     */
    const domainB64 = u.searchParams.get('domain');
    const pathB64 = u.searchParams.get('path');
    if (domainB64 && pathB64) {
      try {
        const domain = Buffer.from(domainB64, 'base64').toString('utf8').trim().replace(/\/+$/, '');
        const path = Buffer.from(pathB64, 'base64').toString('utf8').trim();
        if (/^https?:\/\//i.test(domain) && path.startsWith('/')) {
          cur = `${domain}${path}`;
          continue;
        }
      } catch {
        /* 解不出来就按原样返回 */
      }
    }
    const inner = u.searchParams.get('url');
    if (!inner || !/^https?:\/\//i.test(inner)) return cur;
    cur = inner.trim();
  }
  return cur;
}

/**
 * `#941` 把 `proxy://do=bili&…` 改写成**本仓的本地代理路由**。
 *
 * TVBox 原约定是 `http://127.0.0.1:<ProxyOrigin.b>/proxy?do=…`，由 App 进程内的
 * NanoHTTPD 调 spider 的静态 `proxy(Map)`。我们的 sidecar 是独立 JVM，没有这个 HTTP 服务，
 * 因此在 server 暴露 `/api/tvbox/jar-proxy`（同样按 `do` 分发、回写 status/mime/body），
 * 这里只负责生成**相对地址**（浏览器按页面源解析，hls.js/ffprobe 也能直接用）。
 */
export function rewriteProxyUrl(rawUrl: string, sourceId: string): string {
  const q = String(rawUrl ?? '').trim().replace(/^proxy:\/\//i, '').replace(/^\?/, '');
  const params = new URLSearchParams(q);
  if (sourceId) params.set('sid', sourceId);
  return `/api/tvbox/jar-proxy?${params.toString()}`;
}

/**
 * 取播放响应里的地址字段。
 *
 * `url` 不只可能是字符串：B 站系 spider 实测返回 **`["流畅 360P","proxy://do=bili&…"]`**
 * 这种「清晰度 + 地址」数组。旧实现 `String(array)` 会得到
 * `流畅 360P,proxy://…`，交给播放器就是非法 URL。这里优先取第一个带 scheme 的项，
 * 没有 scheme 时取最后一项（上游约定末项是地址）。
 */
function pickPlayUrl(raw: unknown): string {
  if (typeof raw === 'string') return raw.trim();
  if (!Array.isArray(raw)) return '';
  const strs = raw
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean);
  const withScheme = strs.find((s) => /^[a-z][a-z0-9+.-]*:\/\//i.test(s) || s.startsWith('//'));
  return withScheme ?? strs[strs.length - 1] ?? '';
}

/** 解析 `playerContent` 返回的 JSON */
export function parseCatvodPlay(raw: string): CatvodPlay {
  const text = String(raw ?? '').trim();
  if (!text || text === 'null') return { needParse: false, reason: 'spider 返回空结果（播放未实现或站点无数据）' };

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    // 少数 spider 直接返回直链字符串（不带 JSON 包装）
    if (/^https?:\/\//i.test(text)) return { url: unwrapSpiderLocalProxy(text), needParse: false };
    return { needParse: false, reason: `spider 返回的不是 JSON：${text.slice(0, 80)}` };
  }
  if (typeof json === 'string') {
    return /^https?:\/\//i.test(json)
      ? { url: unwrapSpiderLocalProxy(json), needParse: false }
      : { needParse: false, reason: '播放地址不合法' };
  }
  if (!json || typeof json !== 'object') return { needParse: false, reason: '播放返回的 JSON 不是对象' };

  const o = json as Record<string, unknown>;
  const url = pickPlayUrl(o['url']);
  const playUrl = pickPlayUrl(o['playUrl']);
  const parse = Number(o['parse'] ?? 0);
  /**
   * 播放失败时 spider 常回 `{"list":[],"msg":"请到配置中心配置…cookie！"}`。
   * `msg` 是**给用户看的原因**（缺网盘 cookie / 转存失败），丢掉它 UI 只能显示
   * 笼统的「播放返回里没有 url」，用户无从知道去配置。
   */
  const msg = str(o['msg']);

  let headers: Record<string, string> | undefined;
  const rawHeader = o['header'];
  if (rawHeader && typeof rawHeader === 'object' && !Array.isArray(rawHeader)) {
    headers = {};
    for (const [k, v] of Object.entries(rawHeader as Record<string, unknown>)) headers[k] = String(v);
    if (!Object.keys(headers).length) headers = undefined;
  }

  if (parse > 0) {
    return { needParse: true, ...(url ? { url } : playUrl ? { url: playUrl } : {}), ...(headers ? { headers } : {}), reason: msg || '需要外部解析接口（parse>0）' };
  }
  if (!url) {
    return {
      needParse: false,
      ...(headers ? { headers } : {}),
      reason: msg || (playUrl ? '只有解析地址、没有直链' : '播放返回里没有 url'),
    };
  }
  return { url: unwrapSpiderLocalProxy(url), needParse: false, ...(headers ? { headers } : {}) };
}
