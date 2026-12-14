/**
 * `#914` 直播播放列表解析（m3u / txt / JSON 三种来源）。
 *
 * TVBox 的 `lives[].url` 指向的不是频道本身，而是一份**频道清单**：
 *  · `.m3u` / `.m3u8` —— `#EXTM3U` + `#EXTINF:-1 group-title="…" tvg-logo="…",频道名` + 地址；
 *  · `.txt` —— TVBox/CatVod 的「分组,#genre#」+「频道名,地址」两段式；
 *  · `.json` —— 频道分组对象（见 `parseJsonPlaylist`），JSON 源的 `type` 仍可能写 0，
 *    因此**必须按内容嗅探**，不能信 `type` 字段。
 *
 * 这里只做**纯文本 → 频道分组**的解析（可单测），网络抓取在路由层。
 * 只保留 http(s) 地址：rtmp/rtsp 浏览器与 hls.js 都放不了，收进来只会变成死频道。
 */

/**
 * 回看（catchup / timeshift）能力。**清单明确写了才存在**：
 * txt 两段式没有任何字段，绝不凭空生成（否则前端会露出一个必然失败的回看入口）。
 */
export interface LiveCatchup {
  /** 回看协议：`append` / `default` / `shift` …（缺省按 `append` 处理） */
  type: string;
  /** `catchup-source` 模板，占位符见 Web 端 `buildCatchupUrl` */
  source?: string;
  /** 可回看天数（`catchup-days` / `timeshift`） */
  days?: number;
  /** 秒级修正（`catchup-correction`） */
  correction?: number;
}

export interface LiveChannel {
  name: string;
  /** 主线路（= `urls[0]`，保留单地址兼容旧数据/旧前端） */
  url: string;
  /**
   * 同一频道的多条线路：播放默认第一条，失败按顺序切换。
   * 只有一条地址时省略（`url` 已足够），由消费方 `urls ?? [url]` 兜底。
   */
  urls?: string[];
  logo?: string;
  /** m3u 的 `tvg-id`：EPG 匹配的首选键（txt 清单没有） */
  tvgId?: string;
  /** m3u 的 `tvg-name` / JSON 的 `tvgName`：EPG 按名称匹配的辅助键 */
  tvgName?: string;
  /**
   * `#932` 频道级 `http-user-agent`（部分源用 UA 做回看/防盗链校验）。
   *
   * 实测 `ipv4` 的凤凰回看：带 `iPhone` UA 返回 200 VOD 清单，默认 UA 一律 404；
   * 旧解析只认源级 `ua`，把这些频道判成「回看不可用」。播放时优先取本字段。
   */
  ua?: string;
  /** 回看信息；清单没写时为 undefined（前端据此隐藏回看入口） */
  catchup?: LiveCatchup;
}

export interface LiveGroup {
  name: string;
  channels: LiveChannel[];
}

export interface LivePlaylist {
  format: 'm3u' | 'txt' | 'json';
  groups: LiveGroup[];
  /** 解析出的频道总数（去重后） */
  total: number;
  /**
   * `#931` 因协议不受支持被跳过的条目数（rtsp / rtmp / udp 等非 http(s)）。
   *
   * 真实清单里存在「整份清单 90% 是 RTSP」的形态（如成都电信 iptv.m3u8）：
   * 只收 http(s) 是既有口径（浏览器/hls.js 放不了），但**不能静默丢** ——
   * 导入结果要如实告诉用户「为什么只有几个频道」，否则看起来像解析 bug。
   */
  skipped?: number;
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

/**
 * `#925` 频道名归一键：全半角、大小写、空白差异不参与同名判定。
 *
 * 只抹平用户明确要求的三类差异（NFKC 抹平全半角，小写，去掉所有空白），
 * **不**像 EPG 匹配那样连字符/点也去掉 —— 归并会直接改变左栏条目，
 * 口径过宽容易把「CCTV-1」之外的近似台名误并成一条。
 */
export function liveChannelNameKey(name: string): string {
  return String(name ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

/** 频道自身线路（`urls[]` 优先，旧数据只有 `url` 时兜底），去空去重且保持原顺序 */
function channelLineUrls(channel: LiveChannel): string[] {
  const list = (channel.urls?.length ? channel.urls : [channel.url]).map((u) => u.trim()).filter(Boolean);
  return [...new Set(list)];
}

/**
 * `#925` 同一份清单、同一分组内**同名频道归并成一条多线路频道**。
 *
 * 规则（用户口径）：
 *  · 只在同组内合并，跨分组不合并；组内保留首次出现位置；
 *  · 名称按 `liveChannelNameKey` 归一后判同名，显示名保留第一条的原始写法；
 *  · 线路按清单原顺序收集，重复地址只留一条；
 *  · 台标取第一条非空（第一条没有就顺延到下一条）；
 *  · 只有一条线路时仍只写 `url`，多线路才写 `urls`（与 `#914` 模型一致）。
 *
 * `parseLivePlaylist` 保持**原始清单**输出（缓存也存原始数据），由路由层按
 * 用户偏好决定是否调用本函数；关掉归并时每个条目独立显示。
 */
export function mergeLivePlaylist(playlist: LivePlaylist): LivePlaylist {
  const groups: LiveGroup[] = [];
  let total = 0;

  for (const group of playlist.groups) {
    const merged: LiveChannel[] = [];
    const byName = new Map<string, LiveChannel>();

    for (const channel of group.channels) {
      const key = liveChannelNameKey(channel.name);
      const hit = key ? byName.get(key) : undefined;
      const urls = channelLineUrls(channel);

      if (!hit) {
        const copy: LiveChannel = { ...channel };
        const first = urls[0] ?? channel.url;
        copy.url = first;
        if (urls.length > 1) copy.urls = urls;
        else delete copy.urls;
        merged.push(copy);
        if (key) byName.set(key, copy);
        total += 1;
        continue;
      }

      const lineUrls = hit.urls ?? [hit.url];
      for (const url of urls) {
        if (!lineUrls.includes(url)) lineUrls.push(url);
      }
      if (lineUrls.length > 1) hit.urls = lineUrls;
      // 台标取第一条非空；其余元信息同样在首条缺失时由后续条目补齐
      if (!hit.logo && channel.logo) hit.logo = channel.logo;
      if (!hit.tvgId && channel.tvgId) hit.tvgId = channel.tvgId;
      if (!hit.tvgName && channel.tvgName) hit.tvgName = channel.tvgName;
      if (!hit.ua && channel.ua) hit.ua = channel.ua;
      if (!hit.catchup && channel.catchup) hit.catchup = channel.catchup;
    }

    groups.push({ name: group.name, channels: merged });
  }

  return { ...playlist, groups, total };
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

/** 正整数字段（`catchup-days` / `timeshift`）；非法/0 视为没写 */
function positiveIntOf(raw: unknown): number | undefined {
  const n = Number(String(raw ?? '').trim());
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
}

/** 秒级修正：允许 0 与负数（部分源的时区差是负的） */
function correctionOf(raw: unknown): number | undefined {
  const s = String(raw ?? '').trim();
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? Math.trunc(n) : undefined;
}

/**
 * 归一化回看信息。**三个字段都没有就返回 undefined** —— 这是「隐藏入口」的唯一判据。
 * 只写了 `timeshift`（真实清单常见）也算有回看能力，按最通用的 append 方式拼地址。
 */
function catchupOf(
  typeRaw: unknown,
  sourceRaw: unknown,
  daysRaw: unknown,
  correctionRaw: unknown,
): LiveCatchup | undefined {
  const type = typeof typeRaw === 'string' ? typeRaw.trim() : '';
  const source = typeof sourceRaw === 'string' ? sourceRaw.trim() : '';
  const days = positiveIntOf(daysRaw);
  const correction = correctionOf(correctionRaw);
  if (!type && !source && days === undefined) return undefined;
  return {
    type: type || 'append',
    ...(source ? { source } : {}),
    ...(days !== undefined ? { days } : {}),
    ...(correction !== undefined ? { correction } : {}),
  };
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

function parseM3u(text: string, base?: string): { groups: LiveGroup[]; total: number; skipped: number } {
  const bag = new GroupBag();
  let skipped = 0;
  let group = DEFAULT_GROUP;
  let pending: {
    name: string;
    logo?: string;
    tvgId?: string;
    tvgName?: string;
    ua?: string;
    catchup?: LiveCatchup;
    group: string;
  } | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^#EXTM3U/i.test(line)) continue;
    if (/^#EXTINF/i.test(line)) {
      const g = attrOf(line, 'group-title');
      group = g || group;
      const logo = attrOf(line, 'tvg-logo');
      const tvgId = attrOf(line, 'tvg-id');
      const tvgName = attrOf(line, 'tvg-name');
      // `#932` 频道级 UA：凤凰回看默认 UA 404，`http-user-agent="iPhone"` 才 200
      const ua = attrOf(line, 'http-user-agent') || attrOf(line, 'http_user_agent');
      const catchup = catchupOf(
        attrOf(line, 'catchup'),
        attrOf(line, 'catchup-source'),
        attrOf(line, 'catchup-days') || attrOf(line, 'timeshift'),
        attrOf(line, 'catchup-correction'),
      );
      const name = channelNameOf(line);
      pending = {
        name,
        ...(logo ? { logo } : {}),
        ...(tvgId ? { tvgId } : {}),
        ...(tvgName ? { tvgName } : {}),
        ...(ua ? { ua } : {}),
        ...(catchup ? { catchup } : {}),
        group,
      };
      continue;
    }
    if (/^#EXTGRP:/i.test(line)) {
      group = line.slice(line.indexOf(':') + 1).trim() || group;
      if (pending) pending.group = group;
      continue;
    }
    if (line.startsWith('#')) continue;
    const url = absolutize(line, base);
    if (!isHttpUrl(url)) {
      skipped += 1;
      pending = null;
      continue;
    }
    const name = pending?.name || url.split('/').pop()?.split('?')[0] || '未命名频道';
    bag.add(pending?.group || group, {
      name,
      url,
      ...(pending?.logo ? { logo: pending.logo } : {}),
      ...(pending?.tvgId ? { tvgId: pending.tvgId } : {}),
      ...(pending?.tvgName ? { tvgName: pending.tvgName } : {}),
      ...(pending?.ua ? { ua: pending.ua } : {}),
      ...(pending?.catchup ? { catchup: pending.catchup } : {}),
    });
    pending = null;
  }
  return { ...bag.result(), skipped };
}

function parseTxt(text: string, base?: string): { groups: LiveGroup[]; total: number; skipped: number } {
  const bag = new GroupBag();
  let skipped = 0;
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
    if (!name) continue;
    if (!isHttpUrl(url)) {
      skipped += 1;
      continue;
    }
    bag.add(group, { name, url });
  }
  return { ...bag.result(), skipped };
}

/**
 * `#914` JSON 清单：真实配置同时存在数组形态、单组对象形态与 `groups`/`lives` 包装形态。
 * JSON 源的 `type` 仍可能写 0（跟 txt 一样），所以解析入口**只看内容**，不看 `type`。
 */
function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

/** 数组原样返回；单个对象也当一个元素的列表（`channel` 偶尔写成对象而不是数组） */
function asList(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  return v && typeof v === 'object' ? [v] : [];
}

function firstStr(...vals: unknown[]): string {
  for (const v of vals) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

/** JSON 频道的线路字段：`urls`（数组/字符串）与 `url`（兼容单地址）都认，去重且只留 http(s) */
function jsonUrlsOf(o: Record<string, unknown>, base?: string): string[] {
  const out: string[] = [];
  const push = (v: unknown): void => {
    if (typeof v === 'string') {
      const u = absolutize(v, base);
      if (isHttpUrl(u)) out.push(u);
      return;
    }
    if (Array.isArray(v)) {
      for (const x of v) push(x);
      return;
    }
    const rec = asRecord(v);
    if (rec) push(rec['url']);
  };
  push(o['urls']);
  push(o['url']);
  return [...new Set(out)];
}

/**
 * JSON 频道的回看字段。真实配置里 `catchup` 可能是字符串（协议名）或对象
 * `{type, source, days}`；也见过平铺的 `catchupSource` / `catchupDays` / `timeshift`。
 * 三处都没有就返回 undefined，前端不显示回看入口。
 */
function jsonCatchupOf(o: Record<string, unknown>): LiveCatchup | undefined {
  const raw = o['catchup'];
  const nested = asRecord(raw);
  return catchupOf(
    typeof raw === 'string' ? raw : firstStr(nested?.['type'], nested?.['mode']),
    firstStr(nested?.['source'], nested?.['url'], o['catchupSource'], o['catchup-source']),
    nested?.['days'] ??
      nested?.['catchupDays'] ??
      o['catchupDays'] ??
      o['catchup-days'] ??
      o['timeshift'] ??
      o['timeShift'],
    nested?.['correction'] ?? o['catchupCorrection'] ?? o['catchup-correction'],
  );
}

function jsonChannelOf(raw: unknown, base?: string): LiveChannel | undefined {
  const o = asRecord(raw);
  if (!o) return undefined;
  const urls = jsonUrlsOf(o, base);
  const first = urls[0];
  if (!first) return undefined;
  const tvgName = firstStr(o['tvgName'], o['tvg_name'], o['tvg-name']);
  const name = firstStr(o['name'], tvgName) || first.split('/').pop()?.split('?')[0] || '未命名频道';
  const logo = firstStr(o['logo'], o['tvgLogo'], o['tvg_logo'], o['tvg-logo']);
  const tvgId = firstStr(o['tvgId'], o['tvg_id'], o['tvg-id']);
  const ua = firstStr(o['http-user-agent'], o['httpUserAgent'], o['http_user_agent'], o['ua']);
  const catchup = jsonCatchupOf(o);
  return {
    name,
    url: first,
    ...(urls.length > 1 ? { urls } : {}),
    ...(logo ? { logo } : {}),
    ...(tvgId ? { tvgId } : {}),
    ...(tvgName ? { tvgName } : {}),
    ...(ua ? { ua } : {}),
    ...(catchup ? { catchup } : {}),
  };
}

/** 一个分组节点：数组形态用 `name + channel[]`，对象形态用 `group + channels[]` */
function addJsonGroup(bag: GroupBag, raw: unknown, base?: string): void {
  const o = asRecord(raw);
  if (!o) return;
  let chans = asList(o['channel']);
  if (!chans.length) chans = asList(o['channels']);
  if (!chans.length) {
    // `{"lives":[{name,urls}]}` 这类直接把频道塞在包装数组里的写法
    const channel = jsonChannelOf(o, base);
    if (channel) bag.add(DEFAULT_GROUP, channel);
    return;
  }
  const group = firstStr(o['group'], o['name'], o['title'], o['groupName']) || DEFAULT_GROUP;
  for (const c of chans) {
    const channel = jsonChannelOf(c, base);
    if (channel) bag.add(group, channel);
  }
}

function parseJsonPlaylist(root: unknown, base?: string): { groups: LiveGroup[]; total: number } {
  const bag = new GroupBag();
  const rec = asRecord(root);
  if (Array.isArray(root)) {
    for (const node of root) addJsonGroup(bag, node, base);
  } else if (rec) {
    const groups = asList(rec['groups']);
    const lives = asList(rec['lives']);
    if (groups.length) {
      for (const node of groups) addJsonGroup(bag, node, base);
    } else if (lives.length) {
      for (const node of lives) addJsonGroup(bag, node, base);
    } else {
      // `{"group":"…","channels":[…]}` 或单频道对象
      addJsonGroup(bag, rec, base);
    }
  }
  return bag.result();
}

/** 内容嗅探：`{` / `[` 起头且 JSON.parse 成功 ⇒ JSON 清单 */
function sniffJson(body: string): { ok: true; value: unknown } | { ok: false; looksJson: boolean } {
  const looksJson = /^\s*[\[{]/.test(body);
  if (!looksJson) return { ok: false, looksJson: false };
  try {
    return { ok: true, value: JSON.parse(body) as unknown };
  } catch {
    return { ok: false, looksJson: true };
  }
}

/**
 * 解析一份直播清单。`baseUrl` 用于补全相对地址（通常传清单自身的最终 URL）。
 * 判据（按内容，不看源 `type`）：
 *  · `{` / `[` 起头且能 JSON.parse ⇒ JSON；
 *  · `#EXTM3U` 起头 / 含 `#EXTINF` ⇒ m3u；
 *  · 其余按 txt 两段式解析。
 */
export function parseLivePlaylist(text: string, baseUrl?: string): LivePlaylist {
  const body = String(text ?? '').replace(/^\uFEFF/, '');
  const json = sniffJson(body);
  if (json.ok) return { format: 'json', skipped: 0, ...parseJsonPlaylist(json.value, baseUrl) };
  // 看起来是 JSON 但解析失败：按空 JSON 清单返回，不能掉进 txt 解析产出假频道
  if (json.looksJson) return { format: 'json', groups: [], total: 0, skipped: 0 };
  const isM3u = /^\s*#EXTM3U\b/i.test(body) || /^\s*#EXTINF\b/im.test(body);
  const parsed = isM3u ? parseM3u(body, baseUrl) : parseTxt(body, baseUrl);
  // `#914` EPG 藏在清单头部时（真实源很常见）带出来；没有就保持缺省
  const header = isM3u ? /^[ \t]*#EXTM3U([^\r\n]*)/im.exec(body) : null;
  const epg = header ? headerEpgOf(header[1] ?? '') : undefined;
  return { format: isM3u ? 'm3u' : 'txt', ...parsed, ...(epg ? { epg } : {}) };
}

/** `#931` 导入前的内容类型（用于把 EPG / 网页 / 非直播 JSON 明确拒绝，而不是当频道写入） */
export type LivePlaylistKind = 'm3u' | 'txt' | 'json' | 'xmltv' | 'html' | 'unknown';

/**
 * 内容类型嗅探（**只看内容，不看扩展名/响应头**）。
 *
 * 为什么要独立于 `parseLivePlaylist`：XMLTV 与乱七八糟的文本喂给 txt 解析器时，
 * 偶尔也能凑出「名称,地址」形态的行 ⇒ 用户会看到一批乱码频道（EPG 被当直播导入）。
 * 导入链路必须先判类型，非直播清单直接拒绝并给出可执行的提示。
 *
 * 判据顺序：
 *  ① XMLTV：前 8KB 出现 `<tv>` / `<programme>`（`<!DOCTYPE tv` 也算）；
 *  ② HTML：`<!doctype html` / `<html` 起头；
 *  ③ JSON：`{` / `[` 起头（能否解析交给 `parseLivePlaylist` 判断）；
 *  ④ m3u：`#EXTM3U` / `#EXTINF`；
 *  ⑤ txt：`#genre#` / `#group#` 分组标记，或至少一行 `名称,http(s)地址`。
 */
export function detectLivePlaylistKind(input: string): LivePlaylistKind {
  const body = String(input ?? '').replace(/^\uFEFF/, '');
  const head = body.slice(0, 8192);
  if (/<!doctype\s+tv\b/i.test(head) || /<\s*(?:tv|programme)\b/i.test(head)) return 'xmltv';
  if (/^\s*<\s*(?:!doctype\s+html|html|head|body)\b/i.test(head)) return 'html';
  if (/^\s*[\[{]/.test(body)) return 'json';
  if (/^[ \t]*#EXTM3U\b/im.test(body) || /^[ \t]*#EXTINF\b/im.test(body)) return 'm3u';
  if (/^[^\r\n#]*,\s*#(?:genre|group)#[ \t]*$/im.test(body)) return 'txt';
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf(',');
    if (idx <= 0) continue;
    if (!line.slice(0, idx).trim()) continue;
    if (isHttpUrl(line.slice(idx + 1).trim())) return 'txt';
  }
  return 'unknown';
}
