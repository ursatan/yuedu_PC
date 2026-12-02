/**
 * `#914` 直播播放列表解析（m3u / txt 两种来源）。
 *
 * TVBox 的 `lives[].url` 指向的不是频道本身，而是一份**频道清单**：
 *  · `.m3u` / `.m3u8` —— `#EXTM3U` + `#EXTINF:-1 group-title="…" tvg-logo="…",频道名` + 地址；
 *  · `.txt` —— TVBox/CatVod 的「分组,#genre#」+「频道名,地址」两段式。
 *
 * 这里只做**纯文本 → 频道分组**的解析（可单测），网络抓取在路由层。
 * 只保留 http(s) 地址：rtmp/rtsp 浏览器与 hls.js 都放不了，收进来只会变成死频道。
 */

export interface LiveChannel {
  name: string;
  url: string;
  logo?: string;
  /** m3u 的 `tvg-id`：EPG 匹配的首选键（txt 清单没有） */
  tvgId?: string;
}

export interface LiveGroup {
  name: string;
  channels: LiveChannel[];
}

export interface LivePlaylist {
  format: 'm3u' | 'txt';
  groups: LiveGroup[];
  /** 解析出的频道总数（去重后） */
  total: number;
  /**
   * `#EXTM3U` 头部自带的节目单地址（`x-tvg-url` / `url-tvg`）。
   *
   * `#914`：真实源（如 Guovin 的 result.m3u）EPG 不在 `lives[].epg`，而在清单头；
   * txt 清单没有这个字段。页面/接口用它作为 `source.epg` 缺失时的兜底。
   */
  epg?: string;
}

/** 单份清单的频道上限：恶意/超长清单不能把界面和服务端内存拖死 */
const MAX_CHANNELS = 20000;
const DEFAULT_GROUP = '未分组';

function isHttpUrl(s: string): boolean {
  return /^https?:\/\//i.test(s);
}

/** 相对地址按清单地址补全（上游清单里偶有相对分片/频道地址） */
function absolutize(raw: string, base?: string): string {
  const s = raw.trim();
  if (!s || /^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return s;
  if (!base) return s;
  try {
    return new URL(s, base).toString();
  } catch {
    return s;
  }
}

/** 按首次出现顺序分组；同名分组合并，组内按 url 去重 */
class GroupBag {
  private groups = new Map<string, LiveGroup>();
  private seen = new Set<string>();
  private count = 0;

  add(groupName: string, channel: LiveChannel): void {
    if (this.count >= MAX_CHANNELS) return;
    const g = (groupName || DEFAULT_GROUP).trim() || DEFAULT_GROUP;
    const key = `${g}\u0000${channel.url}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.count += 1;
    let bucket = this.groups.get(g);
    if (!bucket) {
      bucket = { name: g, channels: [] };
      this.groups.set(g, bucket);
    }
    bucket.channels.push(channel);
  }

  result(): { groups: LiveGroup[]; total: number } {
    return { groups: [...this.groups.values()], total: this.count };
  }
}

/** 取 `#EXTINF` 行尾的频道名：属性之后的第一个**引号外**逗号，其后即名称 */
function channelNameOf(line: string): string {
  let inQuote = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      inQuote = !inQuote;
      continue;
    }
    if (ch === ',' && !inQuote) return line.slice(i + 1).trim();
  }
  return '';
}

function attrOf(line: string, name: string): string {
  const re = new RegExp(`(?:^|[\\s,])${name}="([^"]*)"`, 'i');
  const m = re.exec(line);
  return m?.[1]?.trim() ?? '';
}

/**
 * `#EXTM3U` 头部的 EPG 地址。三种写法在真实清单里都出现过：
 * `x-tvg-url`（Guovin 等主流生成器）、`url-tvg`（老版 m3u 扩展）、`tvg-url`。
 * 值可能是逗号/空格分隔的多个地址，只取第一个 http(s) 的。
 */
function headerEpgOf(headerLine: string): string | undefined {
  for (const key of ['x-tvg-url', 'url-tvg', 'tvg-url']) {
    const raw = attrOf(headerLine, key);
    if (!raw) continue;
    const first = raw.split(/[\s,;]+/).find(isHttpUrl);
    if (first) return first;
  }
  return undefined;
}

function parseM3u(text: string, base?: string): { groups: LiveGroup[]; total: number } {
  const bag = new GroupBag();
  let group = DEFAULT_GROUP;
  let pending: { name: string; logo?: string; tvgId?: string; group: string } | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^#EXTM3U/i.test(line)) continue;
    if (/^#EXTINF/i.test(line)) {
      const g = attrOf(line, 'group-title');
      group = g || group;
      const logo = attrOf(line, 'tvg-logo');
      const tvgId = attrOf(line, 'tvg-id');
      const name = channelNameOf(line);
      pending = { name, ...(logo ? { logo } : {}), ...(tvgId ? { tvgId } : {}), group };
      continue;
    }
    if (/^#EXTGRP:/i.test(line)) {
      group = line.slice(line.indexOf(':') + 1).trim() || group;
      if (pending) pending.group = group;
      continue;
    }
    if (line.startsWith('#')) continue;
    const url = absolutize(line, base);
    if (!isHttpUrl(url)) continue;
    const name = pending?.name || url.split('/').pop()?.split('?')[0] || '未命名频道';
    bag.add(pending?.group || group, {
      name,
      url,
      ...(pending?.logo ? { logo: pending.logo } : {}),
      ...(pending?.tvgId ? { tvgId: pending.tvgId } : {}),
    });
    pending = null;
  }
  return bag.result();
}

function parseTxt(text: string, base?: string): { groups: LiveGroup[]; total: number } {
  const bag = new GroupBag();
  let group = DEFAULT_GROUP;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const genre = /^(.*?)\s*,\s*#genre#\s*$/i.exec(line);
    if (genre) {
      group = (genre[1] ?? '').trim() || DEFAULT_GROUP;
      continue;
    }
    if (line.startsWith('#')) continue;
    const idx = line.indexOf(',');
    if (idx <= 0) continue;
    const name = line.slice(0, idx).trim();
    const url = absolutize(line.slice(idx + 1).trim(), base);
    if (!name || !isHttpUrl(url)) continue;
    bag.add(group, { name, url });
  }
  return bag.result();
}

/**
 * 解析一份直播清单。`baseUrl` 用于补全相对地址（通常传清单自身的最终 URL）。
 * 判据：`#EXTM3U` 起头 / 含 `#EXTINF` ⇒ m3u；否则按 txt 两段式解析。
 */
export function parseLivePlaylist(text: string, baseUrl?: string): LivePlaylist {
  const body = String(text ?? '').replace(/^\uFEFF/, '');
  const isM3u = /^\s*#EXTM3U\b/i.test(body) || /^\s*#EXTINF\b/im.test(body);
  const parsed = isM3u ? parseM3u(body, baseUrl) : parseTxt(body, baseUrl);
  // `#914` EPG 藏在清单头部时（真实源很常见）带出来；没有就保持缺省
  const header = isM3u ? /^[ \t]*#EXTM3U([^\r\n]*)/im.exec(body) : null;
  const epg = header ? headerEpgOf(header[1] ?? '') : undefined;
  return { format: isM3u ? 'm3u' : 'txt', ...parsed, ...(epg ? { epg } : {}) };
}
