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
 * 一律以 `available:false` 返回，由前端静默忽略——绝不能影响播放。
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

/** 节目单来源：显式配置（lives[].epg / 清单头）或内置默认（51zmt） */
export type EpgMode = 'configured' | 'default';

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

/**
 * `#914` 内置默认节目单（AVBox 同款）：纯 txt 清单没有 `lives[].epg`、也没有
 * `x-tvg-url` 时，按频道名向 51zmt 查询当天的 JSON 节目单。
 *
 * 这是 App 端「平台直播」能显示节目单的真实来源，不是从配置推导出来的。
 */
export const DEFAULT_EPG_TEMPLATE = 'http://epg.51zmt.top:8000/api/diyp/?ch={name}&date={date}';
export const DEFAULT_EPG_TTL_MS = 6 * 60 * 60 * 1000;
export const DEFAULT_EPG_FAIL_TTL_MS = 5 * 60 * 1000;
export const DEFAULT_EPG_MAX_CHANNELS = 300;
export const DEFAULT_EPG_CONCURRENCY = 8;
export const DEFAULT_EPG_TIMEOUT_MS = 5_000;
export const DEFAULT_EPG_BUDGET_MS = 15_000;

/** `YYYY-MM-DD`（固定 GMT+8；节目单日期与电视台所在时区一致） */
export function gmt8DayText(now = Date.now()): string {
  return new Date(now + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function gmt8DayStartMs(dayText: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayText);
  if (!m) return Date.now();
  return Date.UTC(Number(m[1] ?? ''), Number(m[2] ?? '') - 1, Number(m[3] ?? '')) - 8 * 60 * 60 * 1000;
}

/** 51zmt JSON 的 `start`/`end`：`HH:mm` 或 `yyyy-MM-dd HH:mm(:ss)`，按 GMT+8 */
function parseEpgClockTime(dayText: string, raw: string): number | undefined {
  const text = String(raw ?? '').trim();
  if (!text) return undefined;
  const full = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (full) {
    const y = Number(full[1] ?? '');
    const mo = Number(full[2] ?? '');
    const d = Number(full[3] ?? '');
    const h = Number(full[4] ?? '');
    const mi = Number(full[5] ?? '');
    const sec = Number(full[6] ?? '0');
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || sec > 59) return undefined;
    const check = new Date(Date.UTC(y, mo - 1, d));
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
      return undefined;
    }
    return Date.UTC(y, mo - 1, d, h, mi, sec) - 8 * 60 * 60 * 1000;
  }
  const hm = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (!hm) return undefined;
  const h = Number(hm[1] ?? '');
  const mi = Number(hm[2] ?? '');
  const sec = Number(hm[3] ?? '0');
  if (h > 23 || mi > 59 || sec > 59) return undefined;
  return gmt8DayStartMs(dayText) + h * 3_600_000 + mi * 60_000 + sec * 1_000;
}

/** 51zmt 的标题带 ` --免费使用` 水印；部分频道整份都是「暂未提供」占位 */
export function cleanEpgTitle(raw: string): string {
  return String(raw ?? '').replace(/\s*-{2,}\s*免费使用/g, '').trim();
}

function isUnavailableEpgText(text: string): boolean {
  return text.includes('未提供') || text.includes('暂无');
}

function findJsonEpgArray(obj: Record<string, unknown>): unknown[] | undefined {
  for (const key of ['epg_data', 'data', 'list']) {
    const v = obj[key];
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const nested = v as Record<string, unknown>;
      for (const nestedKey of ['epg_data', 'list']) {
        const arr = nested[nestedKey];
        if (Array.isArray(arr)) return arr;
      }
    }
  }
  return undefined;
}

export interface JsonEpgParseResult {
  channelName: string;
  programs: EpgProgram[];
}

/**
 * 解析 51zmt 的 JSON 节目单。`channel_name` 为「未提供」时整份丢弃——
 * 这时接口仍会返回 24 条「精彩节目-暂未提供节目预告信息」占位，不能当成真节目。
 */
export function parseJsonEpg(text: string, now = Date.now()): JsonEpgParseResult | undefined {
  let root: unknown;
  try {
    root = JSON.parse(String(text ?? ''));
  } catch {
    return undefined;
  }
  if (!root || typeof root !== 'object' || Array.isArray(root)) return undefined;
  const obj = root as Record<string, unknown>;
  const channelName = typeof obj['channel_name'] === 'string'
    ? obj['channel_name']
    : typeof obj['channel'] === 'string' ? obj['channel'] : '';
  const dayText = typeof obj['date'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj['date'])
    ? obj['date']
    : gmt8DayText(now);

  const programs: EpgProgram[] = [];
  if (!isUnavailableEpgText(channelName)) {
    const arr = findJsonEpgArray(obj);
    if (arr) {
      for (const raw of arr) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const item = raw as Record<string, unknown>;
        const title = cleanEpgTitle(String(item['title'] ?? item['name'] ?? ''));
        if (!title || isUnavailableEpgText(title)) continue;
        const start = parseEpgClockTime(
          dayText,
          String(item['start'] ?? item['start_time'] ?? item['starttime'] ?? ''),
        );
        if (start === undefined) continue;
        let stop = parseEpgClockTime(
          dayText,
          String(item['end'] ?? item['end_time'] ?? item['endtime'] ?? ''),
        ) ?? 0;
        if (stop > 0 && stop <= start) stop += 24 * 60 * 60 * 1000;
        const p: EpgProgram = { title, start, stop };
        const desc = typeof item['desc'] === 'string' ? cleanEpgTitle(item['desc']) : '';
        if (desc) p.desc = desc;
        const category = typeof item['category'] === 'string' ? cleanEpgTitle(item['category']) : '';
        if (category) p.category = category;
        programs.push(p);
      }
    }
  }
  normalizePrograms(programs);
  return { channelName, programs };
}

/** AVBox 同款频道名归一：`CCTV-1综合` / `cctv1 高清` → `CCTV1`，其它频道保持原名 */
export function normalizeDefaultEpgName(name: string): string {
  const text = String(name ?? '').normalize('NFKC').replace(/⁺/g, '+').trim();
  const compact = text.replace(/[-_\s]/g, '');
  const m = /^(CCTV\d+(?:\+|K)?)(?:[\u4e00-\u9fa5].*|$)/i.exec(compact);
  if (m?.[1]) return m[1].toUpperCase();
  if (/^CCTV/i.test(compact)) return compact.toUpperCase();
  return text;
}

function firstPartBeforeSpace(text: string): string {
  const i = text.indexOf(' ');
  return i < 0 ? text : text.slice(0, i);
}

/** 查询名顺序与 AVBox 一致：归一后的名字 → 空格前归一 → 空格前原文 → 原始名 */
export function defaultEpgQueryNames(channelName: string): string[] {
  const raw = String(channelName ?? '').normalize('NFKC').replace(/⁺/g, '+').trim();
  const first = firstPartBeforeSpace(raw);
  const out: string[] = [];
  const add = (value: string): void => {
    const text = value.trim();
    if (text && !out.includes(text)) out.push(text);
  };
  add(normalizeDefaultEpgName(raw));
  add(normalizeDefaultEpgName(first));
  add(first);
  add(raw);
  return out;
}

export function buildDefaultEpgUrl(template: string, name: string, dayText: string): string {
  const tpl = String(template ?? '').trim() || DEFAULT_EPG_TEMPLATE;
  if (tpl.includes('{name}') || tpl.includes('{date}')) {
    return tpl
      .replace(/\{name\}/g, encodeURIComponent(name))
      .replace(/\{date\}/g, encodeURIComponent(dayText));
  }
  return `${tpl}${tpl.includes('?') ? '&' : '?'}ch=${encodeURIComponent(name)}&date=${encodeURIComponent(dayText)}`;
}

function programsForChannelName(guide: EpgGuide, name: string): EpgProgram[] {
  const target = normalizeDefaultEpgName(name);
  for (const ch of guide.channels) {
    if (normalizeDefaultEpgName(ch.id) === target || ch.names.some((n) => normalizeDefaultEpgName(n) === target)) {
      return guide.programs.get(ch.id) ?? [];
    }
  }
  return [];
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
  if (!nowProgram && !next) return null;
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
  /** 节目单来源：显式配置 / 内置默认 */
  mode?: EpgMode;
  /** 实际匹配到节目的频道数（items 中非 null） */
  matched?: number;
  /** 显式节目单失败后回退到内置节目单时，带出原失败原因 */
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
  /** 没有显式 EPG 地址时，按频道名查询内置 51zmt 节目单 */
  lookupDefault(
    sourceId: string,
    channels: readonly EpgChannelKey[],
    now?: number,
    options?: EpgLookupOptions,
  ): Promise<EpgLookup>;
  invalidate(sourceId: string): void;
}

export interface EpgServiceOptions extends XmltvFetchOptions {
  /** 成功结果缓存时长 */
  ttlMs?: number;
  /** 失败结果缓存时长（别对坏地址反复重试） */
  failTtlMs?: number;
  /** 内置默认节目单缓存时长 */
  defaultTtlMs?: number;
  /** 内置默认节目单失败负缓存时长 */
  defaultFailTtlMs?: number;
  /** 单次自动匹配最多查询多少频道（防止几千频道把上游打爆） */
  defaultMaxChannels?: number;
  /** 内置默认节目单并发数 */
  defaultConcurrency?: number;
  /** 内置默认节目单总预算；超时后未查的频道留 null */
  defaultBudgetMs?: number;
  /** 内置默认节目单地址模板（测试可换） */
  defaultTemplate?: string;
}

export const EPG_TTL_MS = 30 * 60 * 1000;
export const EPG_FAIL_TTL_MS = 60 * 1000;

interface DefaultLoadResult {
  programs: EpgProgram[];
  error?: string;
  sawResponse: boolean;
}

export function createEpgService(options: EpgServiceOptions = {}): EpgService {
  const ttlMs = options.ttlMs ?? EPG_TTL_MS;
  const failTtlMs = options.failTtlMs ?? EPG_FAIL_TTL_MS;
  const hits = new Map<string, { at: number; url: string; guide: EpgGuide }>();
  const fails = new Map<string, { at: number; url: string; reason: string }>();

  const defaultTtlMs = options.defaultTtlMs ?? DEFAULT_EPG_TTL_MS;
  const defaultFailTtlMs = options.defaultFailTtlMs ?? DEFAULT_EPG_FAIL_TTL_MS;
  const defaultMaxChannels = options.defaultMaxChannels ?? DEFAULT_EPG_MAX_CHANNELS;
  const defaultConcurrency = options.defaultConcurrency ?? DEFAULT_EPG_CONCURRENCY;
  const defaultBudgetMs = options.defaultBudgetMs ?? DEFAULT_EPG_BUDGET_MS;
  const defaultTemplate = options.defaultTemplate ?? DEFAULT_EPG_TEMPLATE;
  const defaultHits = new Map<string, { at: number; day: string; programs: EpgProgram[] }>();
  const defaultFails = new Map<string, { at: number; day: string; reason: string }>();
  const defaultInflight = new Map<string, Promise<DefaultLoadResult>>();

  const defaultKey = (sourceId: string, day: string, name: string): string =>
    `${sourceId}\u0000${day}\u0000${name}`;

  const loadDefaultChannel = async (
    sourceId: string,
    name: string,
    day: string,
    now: number,
    deadline: number,
  ): Promise<DefaultLoadResult> => {
    const key = defaultKey(sourceId, day, name);
    const hit = defaultHits.get(key);
    if (hit && hit.day === day && now - hit.at < defaultTtlMs) {
      return { programs: hit.programs, sawResponse: true };
    }
    const fail = defaultFails.get(key);
    if (fail && fail.day === day && now - fail.at < defaultFailTtlMs) {
      return { programs: [], error: fail.reason, sawResponse: true };
    }
    const running = defaultInflight.get(key);
    if (running) return running;

    const pending = (async (): Promise<DefaultLoadResult> => {
      let lastError = '';
      let sawResponse = false;
      for (const queryName of defaultEpgQueryNames(name)) {
        if (Date.now() > deadline) {
          lastError = lastError || '查询超时';
          break;
        }
        const url = buildDefaultEpgUrl(defaultTemplate, queryName, day);
        try {
          const text = await fetchXmltvText(url, {
            ...options,
            timeoutMs: Math.max(
              1_000,
              Math.min(options.timeoutMs ?? DEFAULT_EPG_TIMEOUT_MS, deadline - Date.now()),
            ),
          });
          const trimmed = text.trim();
          if (!trimmed) {
            // 200 但空 body：上游异常，记录下来而不是误报「未匹配到频道」
            lastError = lastError || 'EPG 响应为空';
            continue;
          }
          sawResponse = true;
          let programs: EpgProgram[] = [];
          if (trimmed.startsWith('{')) {
            const parsed = parseJsonEpg(trimmed, now);
            // 「未提供」的响应仍带 24 条占位节目，必须整份丢弃
            if (!parsed || isUnavailableEpgText(parsed.channelName)) continue;
            programs = parsed.programs;
          } else if (trimmed.startsWith('<')) {
            programs = programsForChannelName(parseXmltvGuide(trimmed), name);
          } else {
            continue;
          }
          if (programs.length) {
            defaultHits.set(key, { at: now, day, programs });
            defaultFails.delete(key);
            return { programs, sawResponse };
          }
        } catch (e) {
          lastError = e instanceof Error ? e.message : String(e);
        }
      }
      const reason = lastError && !sawResponse
        ? `内置节目单请求失败：${lastError}`
        : '内置节目单未匹配到频道';
      defaultFails.set(key, { at: now, day, reason });
      return { programs: [], error: reason, sawResponse };
    })();

    defaultInflight.set(key, pending);
    try {
      return await pending;
    } finally {
      defaultInflight.delete(key);
    }
  };

  return {
    async lookup(sourceId, url, channels, now = Date.now(), lookupOptions = {}) {
      const target = String(url ?? '').trim();
      if (!/^https?:\/\//i.test(target)) return { available: false, reason: '没有配置 EPG 地址' };

      const hit = hits.get(sourceId);
      if (hit && hit.url === target && now - hit.at < ttlMs) {
        return {
          available: true,
          items: matchEpg(hit.guide, channels, now, lookupOptions),
          fetchedAt: hit.at,
          cached: true,
        };
      }
      const fail = fails.get(sourceId);
      if (fail && fail.url === target && now - fail.at < failTtlMs) {
        return { available: false, reason: fail.reason };
      }

      try {
        const text = await fetchXmltvText(target, options);
        const guide = parseXmltvGuide(text);
        if (!guide.channels.length && guide.programs.size === 0) throw new Error('EPG 内容为空');
        hits.set(sourceId, { at: now, url: target, guide });
        fails.delete(sourceId);
        return {
          available: true,
          items: matchEpg(guide, channels, now, lookupOptions),
          fetchedAt: now,
          cached: false,
        };
      } catch (e) {
        const timeoutMs = options.timeoutMs ?? XMLTV_DEFAULT_TIMEOUT_MS;
        const reason = e instanceof Error && e.name === 'AbortError'
          ? `EPG 抓取超时（${Math.round(timeoutMs / 1000)}s）`
          : e instanceof Error ? e.message : String(e);
        hits.delete(sourceId);
        fails.set(sourceId, { at: now, url: target, reason });
        return { available: false, reason };
      }
    },
    async lookupDefault(sourceId, channels, now = Date.now(), lookupOptions = {}) {
      if (!channels.length) {
        return { available: false, reason: '没有可查询的频道', mode: 'default' };
      }
      const day = gmt8DayText(now);
      const limit = Math.min(channels.length, Math.max(0, defaultMaxChannels));
      const deadline = Date.now() + defaultBudgetMs;
      const items: Array<EpgSlot | null> = new Array(channels.length).fill(null);
      const stats = { matched: 0, fetchFailures: 0, empty: 0, lastError: '' };
      let cursor = 0;

      const worker = async (): Promise<void> => {
        while (true) {
          const index = cursor;
          cursor += 1;
          if (index >= limit) return;
          const channel = channels[index];
          if (!channel) continue;
          const name = String(channel.name ?? '').trim() || String(channel.tvgId ?? '').trim();
          if (!name) {
            stats.empty += 1;
            continue;
          }
          const result = await loadDefaultChannel(sourceId, name, day, now, deadline);
          if (result.programs.length) {
            const slot = slotAt(result.programs, now, lookupOptions.includePrograms === true);
            if (slot) {
              items[index] = slot;
              stats.matched += 1;
            } else {
              stats.empty += 1;
            }
          } else {
            if (result.error?.includes('请求失败')) stats.fetchFailures += 1;
            else stats.empty += 1;
            if (!stats.lastError && result.error) stats.lastError = result.error;
          }
        }
      };

      const workerCount = Math.min(Math.max(1, defaultConcurrency), Math.max(1, limit));
      await Promise.all(Array.from({ length: workerCount }, () => worker()));

      if (stats.matched > 0) {
        return {
          available: true,
          items,
          fetchedAt: Date.now(),
          cached: false,
          mode: 'default',
          matched: stats.matched,
        };
      }
      const reason = stats.fetchFailures > 0 && stats.empty === 0
        ? stats.lastError.replace(/^内置节目单请求失败：/, '内置节目单（51zmt）请求失败：')
        : `内置节目单（51zmt）未匹配到这些频道${stats.fetchFailures > 0 ? '（部分请求失败）' : ''}`;
      return { available: false, reason, mode: 'default' };
    },
    invalidate(sourceId) {
      hits.delete(sourceId);
      fails.delete(sourceId);
      const prefix = `${sourceId}\u0000`;
      for (const key of defaultHits.keys()) {
        if (key.startsWith(prefix)) defaultHits.delete(key);
      }
      for (const key of defaultFails.keys()) {
        if (key.startsWith(prefix)) defaultFails.delete(key);
      }
    },
  };
}
