/**
 * `#914` 直播 EPG（XMLTV）抓取、解析与匹配。
 *
 * TVBox `lives[].epg` 指向一份 XMLTV 节目单，真实源里常见 `.xml.gz`：
 *  · 抓取：服务端带源 UA、20s 超时、大小上限，gzip 按魔数兜底解压；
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

/**
 * 频道名 / id 归一：NFKC 抹平全角半角，小写，并去掉**不承载语义的分隔符**。
 *
 * 真实语料里同一个台至少有这几种写法：`CCTV-1 综合` / `CCTV1` / `CCTV-1` / `CCTV 1` /
 * `CCTV1综合`。只去空白不够，连字符/下划线/点/间隔号也必须一起抹平，否则
 * 「CCTV1综合」永远匹配不上 `CCTV-1 综合`。中文与数字保留，避免把不同频道并到一起。
 */
export function normalizeChannelName(name: string): string {
  return String(name ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\-_·—–.]+/g, '');
}

/** CCTV 核心号：`cctv1综合` / `cctv-1` / `中央1套` → `cctv1`；仅作**无歧义**时的补充别名 */
function cctvCoreKey(normalized: string): string | undefined {
  const m = /^(?:cctv|央视|中央)(\d{1,2})(\+)?/.exec(normalized);
  if (!m) return undefined;
  return `cctv${Number(m[1])}${m[2] ? '+' : ''}`;
}

/** 一个名字可命中的键：原归一键 +（必要时）CCTV 核心号 */
function channelAliasKeys(name: string): { base: string; core?: string } {
  const base = normalizeChannelName(name);
  if (!base) return { base: '' };
  const core = cctvCoreKey(base);
  return core && core !== base ? { base, core } : { base };
}

interface GuideIndex {
  /** 归一后的 channel id → 原始 id（id 冲突时丢弃，避免把两个台当成一个） */
  byId: Map<string, string>;
  /** 归一后的 display-name → 候选 id（同名多路信号在真实 EPG 里很常见） */
  byExactName: Map<string, string[]>;
  /** 无歧义的 CCTV 核心号（`cctv1`）；有歧义（如 CCTV4 美洲/欧洲）时不存在 */
  byCore: Map<string, string>;
}

function addUnique(map: Map<string, string>, ambiguous: Set<string>, key: string, id: string): void {
  if (!key || ambiguous.has(key)) return;
  const prev = map.get(key);
  if (prev !== undefined && prev !== id) {
    ambiguous.add(key);
    map.delete(key);
    return;
  }
  map.set(key, id);
}

function buildGuideIndex(guide: EpgGuide): GuideIndex {
  const byId = new Map<string, string>();
  const byExactName = new Map<string, string[]>();
  const byCore = new Map<string, string>();
  const ambiguousId = new Set<string>();
  const ambiguousCore = new Set<string>();
  for (const ch of guide.channels) {
    addUnique(byId, ambiguousId, normalizeChannelName(ch.id), ch.id);
    for (const name of ch.names) {
      const keys = channelAliasKeys(name);
      if (!keys.base) continue;
      const list = byExactName.get(keys.base);
      if (list) {
        if (!list.includes(ch.id)) list.push(ch.id);
      } else {
        byExactName.set(keys.base, [ch.id]);
      }
      if (keys.core) addUnique(byCore, ambiguousCore, keys.core, ch.id);
    }
  }
  // 有些节目单只有 <programme channel="…"> 没有 <channel> 声明：id 仍可按 tvg-id 精确命中
  for (const id of guide.programs.keys()) addUnique(byId, ambiguousId, normalizeChannelName(id), id);
  return { byId, byExactName, byCore };
}

/**
 * 同名多路信号（epg.pw 一个「CCTV-1 综合」就有 SD/HD 两路）时选节目最全的那一路；
 * 这样至少能出节目单，而不是整片空白。节目数相同则按文件里的先后顺序。
 */
function pickProgramChannel(guide: EpgGuide, ids: readonly string[] | undefined): string | undefined {
  let best: string | undefined;
  let bestCount = -1;
  for (const id of ids ?? []) {
    const list = guide.programs.get(id);
    if (!list || !list.length) continue;
    if (list.length > bestCount) {
      best = id;
      bestCount = list.length;
    }
  }
  return best;
}

/** 按「tvg-id 优先、频道名其次」解析出有节目数据的 channel id */
function resolveChannelId(guide: EpgGuide, index: GuideIndex, ch: EpgChannelKey): string | undefined {
  const tvgId = String(ch.tvgId ?? '').trim();
  if (tvgId) {
    const keys = channelAliasKeys(tvgId);
    const id =
      index.byId.get(keys.base) ??
      pickProgramChannel(guide, index.byExactName.get(keys.base)) ??
      (keys.core ? index.byCore.get(keys.core) : undefined);
    if (id && guide.programs.has(id)) return id;
  }
  const keys = channelAliasKeys(ch.name ?? '');
  return (
    pickProgramChannel(guide, index.byExactName.get(keys.base)) ??
    index.byId.get(keys.base) ??
    (keys.core ? index.byCore.get(keys.core) : undefined)
  );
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
  const index = buildGuideIndex(guide);
  return channels.map((ch) => {
    const id = resolveChannelId(guide, index, ch);
    if (!id) return null;
    return slotAt(guide.programs.get(id), now, includePrograms);
  });
}

export const XMLTV_DEFAULT_TIMEOUT_MS = 20_000;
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
    const text = decodeText(buf, res.headers.get('content-type') ?? '');
    // 200 但返回的是网页（常见于地址写错/站点改了文件名）：如实说明，不误报「未匹配频道」
    const head = text.replace(/^\uFEFF/, '').trimStart().slice(0, 200).toLowerCase();
    if (head.startsWith('<!doctype html') || head.startsWith('<html')) {
      throw new Error('EPG 地址返回的是网页而不是 XMLTV（请确认地址指向 .xml / .xml.gz 文件）');
    }
    return text;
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
  /** 设置页里启用的自定义 EPG 源（兼容旧调用：只传一条） */
  active?: EpgFallbackSource;
  /** 设置页里**已启用**的自定义 EPG 源，按优先级从高到低；可传多条 */
  actives?: readonly EpgFallbackSource[];
  /** 地址簿里的总条数：用于区分「未添加」与「已添加但未启用」 */
  sourceCount?: number;
}

function uniqueSources(list: readonly EpgFallbackSource[]): EpgFallbackSource[] {
  const seen = new Set<string>();
  const out: EpgFallbackSource[] = [];
  for (const s of list) {
    const url = String(s.url ?? '').trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({ ...s, url });
  }
  return out;
}

/**
 * `#924` EPG 解析顺序（**没有内置兜底、不合并节目单**）：
 *  1. 直播源/清单自带的显式地址（configured）；
 *  2. 显式地址没命中频道或抓取失败时，按用户设定优先级依次尝试**已启用**的自定义源（custom）；
 *     第一个真正匹配到频道的源胜出，`fallbackFrom` 保留上一层的失败原因；
 *  3. 都没有 / 都没有频道 / 都失败 → `available:false` + 可读原因，明确区分
 *     「未添加」「已添加但未启用」「已启用但抓取失败（附原因）」。
 */
export async function resolveEpgLookup(
  service: EpgService,
  input: EpgResolveInput,
  channels: readonly EpgChannelKey[],
  now = Date.now(),
  options: EpgLookupOptions = {},
): Promise<EpgLookup> {
  const primary = String(input.primaryUrl ?? '').trim();
  const actives = uniqueSources(input.actives ?? (input.active ? [input.active] : []))
    .filter((s) => s.url !== primary);
  const sourceCount = input.sourceCount ?? actives.length;
  const failures: string[] = [];
  /** 抓取成功但一个频道都没匹配上的候选：按优先级保留第一个用于兜底返回 */
  let zeroMatch: EpgLookupHit | undefined;

  if (primary) {
    const configured = await service.lookup(input.sourceId, primary, channels, now, options);
    if (configured.available && (configured.matched ?? 0) > 0) {
      return { ...configured, mode: 'configured' };
    }
    if (configured.available) zeroMatch ??= { ...configured, mode: 'configured' };
    else failures.push(`直播源节目单 ${configured.reason}`);
  }

  let lastCustom: EpgLookupMiss | undefined;
  for (const src of actives) {
    const custom = await service.lookup(input.sourceId, src.url, channels, now, options);
    if (custom.available) {
      if ((custom.matched ?? 0) > 0) {
        return {
          ...custom,
          mode: 'custom',
          ...(failures.length ? { fallbackFrom: failures.join('；') } : {}),
        };
      }
      zeroMatch ??= { ...custom, mode: 'custom' };
      continue;
    }
    lastCustom = custom;
    failures.push(`自定义 EPG「${src.name}」${custom.reason}`);
  }

  if (zeroMatch) return zeroMatch;

  let reason: string;
  let mode: EpgMode;
  if (actives.length) {
    mode = 'custom';
    reason = failures.join('；') || (lastCustom?.reason ?? 'EPG 抓取失败');
  } else if (primary) {
    mode = 'configured';
    reason = failures.join('；') || 'EPG 抓取失败';
  } else if (sourceCount > 0) {
    mode = 'none';
    reason = `已添加 ${sourceCount} 个 EPG 源，但都没有启用：请在设置 → EPG 中启用`;
  } else {
    mode = 'none';
    reason = '还没有添加 EPG 源：请在设置 → EPG 中添加并启用';
  }
  return { available: false, mode, reason };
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
