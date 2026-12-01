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
}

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
  for (const list of programs.values()) {
    list.sort((a, b) => a.start - b.start);
    for (let i = 0; i < list.length; i += 1) {
      const p = list[i];
      if (!p || p.stop > p.start) continue;
      const next = list[i + 1];
      p.stop = next && next.start > p.start ? next.start : p.start + DEFAULT_PROGRAM_MS;
    }
  }
  return { channels, programs };
}

export function normalizeChannelName(name: string): string {
  // NFKC 抹平全角/半角，小写 + 去空白；不做「CCTV-1 → CCTV1」这类激进归一，避免误配
  return String(name ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

function slotAt(list: readonly EpgProgram[] | undefined, now: number): EpgSlot | null {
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
  };
}

/** 与播放清单顺序一一对应：匹配不到给 null */
export function matchEpg(
  guide: EpgGuide,
  channels: readonly EpgChannelKey[],
  now = Date.now(),
): Array<EpgSlot | null> {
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
    return slotAt(guide.programs.get(id), now);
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
}

export interface EpgLookupMiss {
  available: false;
  reason: string;
}

export type EpgLookup = EpgLookupHit | EpgLookupMiss;

export interface EpgService {
  lookup(sourceId: string, url: string, channels: readonly EpgChannelKey[], now?: number): Promise<EpgLookup>;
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

export function createEpgService(options: EpgServiceOptions = {}): EpgService {
  const ttlMs = options.ttlMs ?? EPG_TTL_MS;
  const failTtlMs = options.failTtlMs ?? EPG_FAIL_TTL_MS;
  const hits = new Map<string, { at: number; url: string; guide: EpgGuide }>();
  const fails = new Map<string, { at: number; url: string; reason: string }>();

  return {
    async lookup(sourceId, url, channels, now = Date.now()) {
      const target = String(url ?? '').trim();
      if (!/^https?:\/\//i.test(target)) return { available: false, reason: '没有配置 EPG 地址' };

      const hit = hits.get(sourceId);
      if (hit && hit.url === target && now - hit.at < ttlMs) {
        return {
          available: true,
          items: matchEpg(hit.guide, channels, now),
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
          items: matchEpg(guide, channels, now),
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
    invalidate(sourceId) {
      hits.delete(sourceId);
      fails.delete(sourceId);
    },
  };
}
