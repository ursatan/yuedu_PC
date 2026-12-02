/**
 * `#914` 直播 EPG（XMLTV）抓取、解析与匹配。
 *
 * TVBox `lives[].epg` 指向一份 XMLTV 节目单，真实源里常见 `.xml.gz`：
 *  · 抓取：服务端带源 UA、10s 超时、大小上限，gzip 按魔数兜底解压；
 *  · 解析：`<channel>` 的 `display-name` 建频道别名表，`<programme>` 的
 *    `start/stop` 统一成 epoch ms（带 `+0800` 时区；不写时区按本机时间）；
 *  · 匹配：**tvg-id 优先、频道名其次**，算出「当前 / 下一档」。
 *
 * 整条链路都是**尽力而为**：地址缺失、抓取超时、gz 损坏、XML 没有节目，
 * 一律以 `available:false` 返回，由前端如实提示——绝不能影响播放。
 *
 * `#921` 起**不再内置任何兜底服务**：没有用户启用自定义 EPG 或抓取失败时，
 * 直接返回失败原因，不再静默查询第三方节目单。
 */
import { gunzipSync } from 'node:zlib';

import { decodeText } from '@yuedu/core';

export interface EpgProgram {
  title: string;
  /** epoch ms */
  start: number;
  /** epoch ms；缺失时按下一档起点或 1 小时兜底 */
  stop: number;
  desc?: string;
  category?: string;
}

export interface EpgChannelDef {
  id: string;
  names: string[];
}

export interface EpgGuide {
  channels: EpgChannelDef[];
  /** channel id → 按 start 升序的节目 */
  programs: Map<string, EpgProgram[]>;
}

/** 播放清单里的频道身份：m3u 有 `tvg-id`，txt 只有名字 */
export interface EpgChannelKey {
  name?: string;
  tvgId?: string;
}

export interface EpgSlot {
  now?: EpgProgram;
  next?: EpgProgram;
  /** 当天完整节目（按 start 升序）；仅在请求带 `schedule` 时附带 */
  programs?: EpgProgram[];
}

/** `#914` 整日时间轴：可选附带当天完整节目，默认仍只回当前/下一档 */
export interface EpgLookupOptions {
  includePrograms?: boolean;
}

/** 节目单来源：直播源/清单显式地址（configured）或全局启用的自定义源（custom）；none = 无可用源 */
export type EpgMode = 'configured' | 'custom' | 'none';

const DEFAULT_PROGRAM_MS = 60 * 60 * 1000;

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

export function decodeXmlEntities(s: string): string {
  return String(s ?? '').replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (all, bodyRaw: string) => {
    const body = bodyRaw ?? '';
    if (/^#x/i.test(body)) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? all;
  });
}

function parseAttrs(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const name = m[1];
    if (name) out[name] = decodeXmlEntities(m[2] ?? m[3] ?? '');
  }
  return out;
}

/** 取某标签的文本（第一个）：去 CDATA 壳、剥标签、还原实体 */
function firstText(block: string, tag: string): string {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i');
  const m = re.exec(block);
  if (!m) return '';
  return cleanText(m[1] ?? '');
}

function allTexts(block: string, tag: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(block)) !== null) {
    const text = cleanText(m[1] ?? '');
    if (text) out.push(text);
  }
  return out;
}

function cleanText(raw: string): string {
  let s = raw;
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(s);
  if (cdata) s = cdata[1] ?? '';
  // 先剥标签再还原实体：避免 `&lt;b&gt;` 被当成标签吃掉
  return decodeXmlEntities(s.replace(/<[^>]*>/g, '')).trim();
}

/**
 * XMLTV 时间：`20261201120000 +0800`（秒与空格可省略）。
 * 无时区时按**本机时区**解释——桌面端用户时区与电视台一致的概率最高。
 */
export function parseXmltvTime(raw: string): number | undefined {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?$/.exec(String(raw ?? '').trim());
  if (!m) return undefined;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const h = Number(m[4]);
  const mi = Number(m[5]);
  const sec = Number(m[6] ?? '0');
  const tz = m[7] ?? '';
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || sec > 59) return undefined;
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    return undefined;
  }
  if (tz) {
    const sign = tz.startsWith('-') ? -1 : 1;
    const offsetMin = sign * (Number(tz.slice(1, 3)) * 60 + Number(tz.slice(3, 5)));
    return Date.UTC(y, mo - 1, d, h, mi, sec) - offsetMin * 60_000;
  }
  return new Date(y, mo - 1, d, h, mi, sec).getTime();
}

export function parseXmltvGuide(xml: string): EpgGuide {
  const body = String(xml ?? '').replace(/^\uFEFF/, '');
  const channels: EpgChannelDef[] = [];
  const chRe = /<channel\b([^>]*)>([\s\S]*?)<\/channel>/gi;
  let m: RegExpExecArray | null;
  while ((m = chRe.exec(body)) !== null) {
    const id = parseAttrs(m[1] ?? '')['id'] ?? '';
    if (!id) continue;
    channels.push({ id, names: allTexts(m[2] ?? '', 'display-name') });
  }

  const programs = new Map<string, EpgProgram[]>();
  const pgRe = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi;
  while ((m = pgRe.exec(body)) !== null) {
    const attrs = parseAttrs(m[1] ?? '');
    const channelId = attrs['channel'] ?? '';
    const start = parseXmltvTime(attrs['start'] ?? '');
    if (!channelId || start === undefined) continue;
    const inner = m[2] ?? '';
    const title = firstText(inner, 'title');
    if (!title) continue;
    const p: EpgProgram = { title, start, stop: parseXmltvTime(attrs['stop'] ?? '') ?? 0 };
    const desc = firstText(inner, 'desc');
    if (desc) p.desc = desc;
    const category = firstText(inner, 'category');
    if (category) p.category = category;
    const list = programs.get(channelId);
    if (list) list.push(p);
    else programs.set(channelId, [p]);
  }

  // 排序 + 补 stop：缺失/倒挂的按下一档起点，末档给 1 小时
  normalizeProgramList(programs);
  return { channels, programs };
}

function normalizeProgramList(programs: Map<string, EpgProgram[]>): void {
  for (const list of programs.values()) normalizePrograms(list);
}

function normalizePrograms(list: EpgProgram[]): void {
  list.sort((a, b) => a.start - b.start);
  for (let i = 0; i < list.length; i += 1) {
    const p = list[i];
    if (!p || p.stop > p.start) continue;
    const next = list[i + 1];
    p.stop = next && next.start > p.start ? next.start : p.start + DEFAULT_PROGRAM_MS;
  }
}

export function normalizeChannelName(name: string): string {
  // NFKC 抹平全角/半角，小写 + 去空白；不做「CCTV-1 → CCTV1」这类激进归一，避免误配
  return String(name ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

function slotAt(
  list: readonly EpgProgram[] | undefined,
  now: number,
  includePrograms = false,
): EpgSlot | null {
  if (!list || !list.length) return null;
  let nowProgram: EpgProgram | undefined;
  let next: EpgProgram | undefined;
  for (const p of list) {
    if (p.start > now) {
      next = p;
      break;
    }
    if (!nowProgram && now < p.stop) nowProgram = p;
  }
  if (!nowProgram && !next) {
    // 回看场景：当天节目已全部结束（或节目单只有过去日期）时，仍把完整列表带出去，
    // 否则前端拿不到节目就无法按节目回看；只有「不请求节目单」时才等同未匹配。
    return includePrograms ? { programs: list as EpgProgram[] } : null;
  }
  return {
    ...(nowProgram ? { now: nowProgram } : {}),
    ...(next ? { next } : {}),
    ...(includePrograms ? { programs: list as EpgProgram[] } : {}),
  };
}

/** 与播放清单顺序一一对应：匹配不到给 null */
export function matchEpg(
  guide: EpgGuide,
  channels: readonly EpgChannelKey[],
  now = Date.now(),
  options: EpgLookupOptions = {},
): Array<EpgSlot | null> {
  const includePrograms = options.includePrograms === true;
  const byName = new Map<string, string>();
  for (const ch of guide.channels) {
    for (const name of ch.names) {
      const key = normalizeChannelName(name);
      if (key && !byName.has(key)) byName.set(key, ch.id);
    }
  }
  return channels.map((ch) => {
    const tvgId = String(ch.tvgId ?? '').trim();
    let id = tvgId && guide.programs.has(tvgId) ? tvgId : '';
    if (!id) {
      const key = normalizeChannelName(ch.name ?? '');
      if (key) id = byName.get(key) ?? '';
    }
    if (!id) return null;
    return slotAt(guide.programs.get(id), now, includePrograms);
  });
}

export const XMLTV_DEFAULT_TIMEOUT_MS = 10_000;
export const XMLTV_MAX_BYTES = 8 * 1024 * 1024;
export const XMLTV_MAX_DECOMPRESSED_BYTES = 64 * 1024 * 1024;

export interface XmltvFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxDecompressedBytes?: number;
  ua?: string;
  /** 测试注入；生产用全局 fetch */
  fetchImpl?: typeof fetch;
}

/** 抓取并解出 XMLTV 文本；失败抛错（调用方负责静默降级） */
export async function fetchXmltvText(url: string, options: XmltvFetchOptions = {}): Promise<string> {
  const timeoutMs = options.timeoutMs ?? XMLTV_DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? XMLTV_MAX_BYTES;
  const maxDecompressed = options.maxDecompressedBytes ?? XMLTV_MAX_DECOMPRESSED_BYTES;
  const doFetch = options.fetchImpl ?? fetch;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await doFetch(url, {
      headers: {
        'user-agent': options.ua || 'okhttp/3.12.0',
        accept: '*/*',
      },
      redirect: 'follow',
      signal: ac.signal,
    });
    if (!res.ok) throw new Error(`EPG 抓取失败：HTTP ${res.status}`);
    // 204 / 空响应：上游明确表示「今天没有节目单」，不能当成「未匹配频道」
    if (res.status === 204) throw new Error('EPG 响应为空（HTTP 204）');
    // `content-length` 是**线上字节**（可能已被 gzip 压缩）；解压后另按 64MB 上限兜底
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > maxBytes) throw new Error('EPG 文件过大');
    let buf: Uint8Array = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > maxDecompressed) throw new Error('EPG 文件过大');
    // `.xml.gz`：部分站点不带 Content-Encoding，fetch 不会自动解 ⇒ 按 gzip 魔数判断
    if (buf.byteLength > 1 && buf[0] === 0x1f && buf[1] === 0x8b) {
      try {
        buf = gunzipSync(buf, { maxOutputLength: maxDecompressed });
      } catch (e) {
        throw new Error(`EPG 解压失败：${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return decodeText(buf, res.headers.get('content-type') ?? '');
  } finally {
    clearTimeout(timer);
  }
}

export interface EpgLookupHit {
  available: true;
  items: Array<EpgSlot | null>;
  fetchedAt: number;
  cached: boolean;
  /** configured = 直播源/清单地址；custom = 全局启用的自定义源；none = 无可用源 */
  mode?: EpgMode;
  /** 实际匹配到节目的频道数（items 中非 null） */
  matched?: number;
  /** 直播源自带地址失败、回退到全局自定义源时，带出原失败原因 */
  fallbackFrom?: string;
}

export interface EpgLookupMiss {
  available: false;
  reason: string;
  mode?: EpgMode;
}

export type EpgLookup = EpgLookupHit | EpgLookupMiss;

export interface EpgService {
  lookup(
    sourceId: string,
    url: string,
    channels: readonly EpgChannelKey[],
    now?: number,
    options?: EpgLookupOptions,
  ): Promise<EpgLookup>;
  /** 清掉某直播源名下所有地址的缓存 */
  invalidate(sourceId: string): void;
}

export interface EpgServiceOptions extends XmltvFetchOptions {
  /** 成功结果缓存时长 */
  ttlMs?: number;
  /** 失败结果缓存时长（别对坏地址反复重试） */
  failTtlMs?: number;
}

export const EPG_TTL_MS = 30 * 60 * 1000;
export const EPG_FAIL_TTL_MS = 60 * 1000;

/** 回退链里的「全局启用源」最小形状（避免 live-epg 反向依赖 epg-sources） */
export interface EpgFallbackSource {
  id: string;
  name: string;
  url: string;
}

export interface EpgResolveInput {
  /** 直播源 id：仅用于缓存分区 */
  sourceId: string;
  /** `lives[].epg` / 清单头 / 请求体带来的显式地址 */
  primaryUrl?: string;
  /** 设置页里启用的自定义 EPG 源；没有则为空 */
  active?: EpgFallbackSource;
}

/**
 * `#921` EPG 解析顺序（**没有内置兜底**）：
 *  1. 直播源/清单自带的显式地址（configured）；
 *  2. 显式地址抓取失败时，回退到用户在设置页启用的自定义源（custom），
 *     并在 `fallbackFrom` 里保留原失败原因；
 *  3. 都没有或都失败 → `available:false` + 可读原因（mode 指出实际走到的层级）。
 */
export async function resolveEpgLookup(
  service: EpgService,
  input: EpgResolveInput,
  channels: readonly EpgChannelKey[],
  now = Date.now(),
  options: EpgLookupOptions = {},
): Promise<EpgLookup> {
  const primary = String(input.primaryUrl ?? '').trim();
  const active = input.active;
  if (primary) {
    const configured = await service.lookup(input.sourceId, primary, channels, now, options);
    if (configured.available) return { ...configured, mode: 'configured' };
    if (active && active.url !== primary) {
      const custom = await service.lookup(input.sourceId, active.url, channels, now, options);
      if (custom.available) {
        return { ...custom, mode: 'custom', fallbackFrom: configured.reason };
      }
      return {
        ...custom,
        mode: 'custom',
        reason: `${configured.reason}；自定义 EPG「${active.name}」${custom.reason}`,
      };
    }
    return { ...configured, mode: 'configured' };
  }
  if (active) {
    const custom = await service.lookup(input.sourceId, active.url, channels, now, options);
    if (custom.available) return { ...custom, mode: 'custom' };
    return { ...custom, mode: 'custom', reason: `自定义 EPG「${active.name}」${custom.reason}` };
  }
  return {
    available: false,
    mode: 'none',
    reason: '没有可用的 EPG 源：请先在设置 → EPG 中添加并启用自定义节目单',
  };
}

export function createEpgService(options: EpgServiceOptions = {}): EpgService {
  const ttlMs = options.ttlMs ?? EPG_TTL_MS;
  const failTtlMs = options.failTtlMs ?? EPG_FAIL_TTL_MS;
  const hits = new Map<string, { at: number; url: string; guide: EpgGuide }>();
  const fails = new Map<string, { at: number; url: string; reason: string }>();

  /** 缓存按「源 + 地址」分区：同一源的主地址与回退地址互不覆盖 */
  const cacheKey = (sourceId: string, url: string): string => `${sourceId}\u0000${url}`;

  const hitOf = (
    guide: EpgGuide,
    channels: readonly EpgChannelKey[],
    now: number,
    lookupOptions: EpgLookupOptions,
    fetchedAt: number,
    cached: boolean,
  ): EpgLookupHit => {
    const items = matchEpg(guide, channels, now, lookupOptions);
    return {
      available: true,
      items,
      fetchedAt,
      cached,
      matched: items.reduce((n, slot) => (slot ? n + 1 : n), 0),
    };
  };

  return {
    async lookup(sourceId, url, channels, now = Date.now(), lookupOptions = {}) {
      const target = String(url ?? '').trim();
      if (!/^https?:\/\//i.test(target)) return { available: false, reason: '没有配置 EPG 地址' };
      const key = cacheKey(sourceId, target);

      const hit = hits.get(key);
      if (hit && now - hit.at < ttlMs) {
        return hitOf(hit.guide, channels, now, lookupOptions, hit.at, true);
      }
      const fail = fails.get(key);
      if (fail && now - fail.at < failTtlMs) {
        return { available: false, reason: fail.reason };
      }

      try {
        const text = await fetchXmltvText(target, options);
        const guide = parseXmltvGuide(text);
        if (!guide.channels.length && guide.programs.size === 0) throw new Error('EPG 内容为空');
        hits.set(key, { at: now, url: target, guide });
        fails.delete(key);
        return hitOf(guide, channels, now, lookupOptions, now, false);
      } catch (e) {
        const timeoutMs = options.timeoutMs ?? XMLTV_DEFAULT_TIMEOUT_MS;
        const reason = e instanceof Error && e.name === 'AbortError'
          ? `EPG 抓取超时（${Math.round(timeoutMs / 1000)}s）`
          : e instanceof Error ? e.message : String(e);
        hits.delete(key);
        fails.set(key, { at: now, url: target, reason });
        return { available: false, reason };
      }
    },
    invalidate(sourceId) {
      const prefix = `${sourceId}\u0000`;
      for (const key of [...hits.keys()]) {
        if (key.startsWith(prefix)) hits.delete(key);
      }
      for (const key of [...fails.keys()]) {
        if (key.startsWith(prefix)) fails.delete(key);
      }
    },
  };
}
