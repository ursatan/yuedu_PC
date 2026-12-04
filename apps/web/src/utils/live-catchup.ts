/**
 * 直播回看（catchup / timeshift）地址构造。
 *
 * 服务端只解析清单里**确实写了**的回看字段（`live-playlist.ts` 的 `LiveCatchup`），
 * 这里负责把它们套成可播放地址。纯 txt 清单没有这些字段 ⇒ `catchup` 为 undefined，
 * 页面不会出现回看入口（不造数据）。
 *
 * 模板语法来自真实清单，常见两套并存：
 *  · Kodi / PVR IPTV Simple：`{start}` / `{end}` / `{utc}` / `{utcend}` / `{utc:YmdHMS}` /
 *    `{Y}{m}{d}{H}{M}` 等；
 *  · APTV / TiviMate（Java SimpleDateFormat）：`${(b)yyyyMMddHHmmss}` /
 *    `${(e)yyyyMMddHHmmss}`，格式里可以带时区（`Z` / `X` / `XX` / `XXX` / `z`）。
 *
 * 这里同时接受两种写法；**构造失败时返回具体是哪一段解析不了**，页面原样提示。
 */

/** 与服务端 `LiveCatchup` 同形；只在这里集中定义前端口径 */
export interface LiveCatchupInfo {
  /** 回看协议：append / default / shift …（缺省 append） */
  type?: string;
  /** `catchup-source` 模板（可含 `{utc}` / `{start}` 等占位符） */
  source?: string;
  /** 可回看天数 */
  days?: number;
  /** 秒级修正 */
  correction?: number;
}

/** 回看地址构造结果：成功给 `url`，失败给可读的 `error`（页面直接展示） */
export interface CatchupBuildResult {
  url?: string;
  error?: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 本地 `YYYYMMDDHHmmss`（多数 catchup-source 的 `{start}` 口径） */
function compactLocal(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

/** 本地 `YYYY-MM-DD:HH-MM-SS`（部分 Xtream / Flussonic 模板） */
function dashedLocal(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}:${pad2(d.getHours())}-${pad2(d.getMinutes())}-${pad2(d.getSeconds())}`;
}

/**
 * Kodi 风格格式串：`YmdHMS` 单字母、`yyyyMMddHHmmss` 连写。
 *
 * 长 token 先匹配，避免 `MM` 被当成分钟；Kodi 里 `m` = 月、`M` = 分。
 */
function formatKodiLocal(ts: number, fmt: string): string {
  const d = new Date(ts);
  return fmt.replace(/yyyy|MM|dd|HH|mm|ss|Y|m|d|H|M|S/g, (token) => {
    switch (token) {
      case 'yyyy':
      case 'Y':
        return String(d.getFullYear());
      case 'MM':
      case 'm':
        return pad2(d.getMonth() + 1);
      case 'dd':
      case 'd':
        return pad2(d.getDate());
      case 'HH':
      case 'H':
        return pad2(d.getHours());
      case 'mm':
      case 'M':
        return pad2(d.getMinutes());
      case 'ss':
      case 'S':
        return pad2(d.getSeconds());
      default:
        return token;
    }
  });
}

/** 本地时区相对 UTC 的偏移（分钟，东为正） */
function tzOffsetMinutes(ts: number): number {
  return -new Date(ts).getTimezoneOffset();
}

/** Java SimpleDateFormat 的时区片段：Z / X / XX / XXX / z */
function formatTz(ts: number, token: string): string {
  const offset = tzOffsetMinutes(ts);
  const sign = offset >= 0 ? '+' : '-';
  const abs = Math.abs(offset);
  const hh = pad2(Math.floor(abs / 60));
  const mm = pad2(abs % 60);
  switch (token) {
    case 'XXX':
      return `${sign}${hh}:${mm}`;
    case 'XX':
      return `${sign}${hh}${mm}`;
    case 'X':
      return mm === '00' ? `${sign}${hh}` : `${sign}${hh}${mm}`;
    case 'z':
      return `GMT${sign}${hh}${mm === '00' ? '' : `:${mm}`}`;
    case 'Z':
    default:
      return `${sign}${hh}${mm}`;
  }
}

/**
 * Java `SimpleDateFormat` 风格格式串（APTV / TiviMate 的 `${(b)格式}`）。
 *
 * 与 Kodi 的单字母语义不同：这里 `M` = 月、`m` = 分、`S` = 毫秒；
 * 支持 `Z` / `X` / `XX` / `XXX` / `z` 的时区偏移，以及 `'literal'` 原样文本。
 */
function formatJavaLocal(ts: number, fmt: string): string {
  const d = new Date(ts);
  return fmt.replace(
    /'[^']*'|yyyy|yy|MMMM|MMM|MM|M|dd|d|HH|H|hh|h|mm|m|ss|s|SSS|S|XXX|XX|X|Z|z|E/g,
    (token) => {
      if (token.startsWith("'")) return token.slice(1, -1);
      switch (token) {
        case 'yyyy':
          return String(d.getFullYear());
        case 'yy':
          return pad2(d.getFullYear() % 100);
        case 'MMMM':
        case 'MMM':
        case 'MM':
          return pad2(d.getMonth() + 1);
        case 'M':
          return String(d.getMonth() + 1);
        case 'dd':
          return pad2(d.getDate());
        case 'd':
          return String(d.getDate());
        case 'HH':
          return pad2(d.getHours());
        case 'H':
          return String(d.getHours());
        case 'hh':
          return pad2(((d.getHours() + 11) % 12) + 1);
        case 'h':
          return String(((d.getHours() + 11) % 12) + 1);
        case 'mm':
          return pad2(d.getMinutes());
        case 'm':
          return String(d.getMinutes());
        case 'ss':
          return pad2(d.getSeconds());
        case 's':
          return String(d.getSeconds());
        case 'SSS':
          return String(d.getMilliseconds()).padStart(3, '0');
        case 'S':
          return String(d.getMilliseconds());
        case 'XXX':
        case 'XX':
        case 'X':
        case 'Z':
        case 'z':
          return formatTz(ts, token);
        case 'E':
          return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] ?? '';
        default:
          return token;
      }
    },
  );
}

function tokenValue(token: string, startTs: number, stopTs: number): string | undefined {
  const colon = token.indexOf(':');
  if (colon >= 0) {
    const name = token.slice(0, colon);
    const fmt = token.slice(colon + 1);
    const basis = /end|stop/i.test(name) ? stopTs : startTs;
    return fmt ? formatKodiLocal(basis, fmt) : undefined;
  }
  const startSec = Math.floor(startTs / 1000);
  const stopSec = Math.floor(stopTs / 1000);
  const d = new Date(startTs);
  switch (token) {
    case 'utc':
    case 'lutc':
    case 'timestamp':
      return String(startSec);
    case 'utcend':
    case 'lutcend':
    case 'timestampend':
      return String(stopSec);
    case 'start':
      return compactLocal(startTs);
    case 'end':
      return compactLocal(stopTs);
    case 'starttime':
      return dashedLocal(startTs);
    case 'endtime':
      return dashedLocal(stopTs);
    case 'duration':
      return String(Math.max(0, stopSec - startSec));
    case 'Y':
      return String(d.getFullYear());
    case 'm':
      return pad2(d.getMonth() + 1);
    case 'd':
      return pad2(d.getDate());
    case 'H':
      return pad2(d.getHours());
    case 'M':
      return pad2(d.getMinutes());
    case 'S':
      return pad2(d.getSeconds());
    default:
      return undefined;
  }
}

/**
 * 把回看模板拼到基础地址上。
 *
 * 实测 `catchup-source` 并不总是绝对地址：`?playseek=...`（zsdc）和
 * `${(b)yyyy...}`（myIPTV 凤凰）都是**查询串片段**，必须挂到直播地址后面；
 * 直接按绝对 URL 判断会把所有真实回看入口判死（#931 实测）。
 */
function resolveCatchupTemplate(base: string, template: string): string | undefined {
  if (/^https?:\/\//i.test(template)) {
    try {
      const url = new URL(template);
      return /^https?:\/\//i.test(url.toString()) ? url.toString() : undefined;
    } catch {
      return undefined;
    }
  }
  if (template.startsWith('?') || template.startsWith('&')) {
    const noHash = base.split('#')[0] ?? base;
    const sep = noHash.includes('?') ? '&' : '?';
    const query = template.replace(/^[?&]/, '');
    return `${noHash}${sep}${query}`;
  }
  try {
    const url = new URL(template, base).toString();
    return /^https?:\/\//i.test(url) ? url : undefined;
  } catch {
    return undefined;
  }
}

interface TemplateExpansion {
  text: string;
  /** 解析不掉的占位符原文（按出现顺序去重） */
  unresolved: string[];
}

/** 替换两套模板占位符，并记录无法识别的片段（用于具体报错） */
function expandTemplate(template: string, startTs: number, stopTs: number): TemplateExpansion {
  const unresolved: string[] = [];
  let text = template.replace(
    /\$\{\(([be])\)([^{}]*)\}/g,
    (whole, side: string, fmt: string) => {
      if (!fmt) {
        unresolved.push(whole);
        return whole;
      }
      return formatJavaLocal(side === 'b' ? startTs : stopTs, fmt);
    },
  );
  text = text.replace(/\$?\{([A-Za-z][^{}]*)\}/g, (whole, token: string) => {
    const value = tokenValue(token, startTs, stopTs);
    if (value === undefined) {
      unresolved.push(whole);
      return whole;
    }
    return value;
  });
  // 还没被吃掉的 `${...}` / 其它形如 `{...}` 的占位符：明确报出来，不硬拼
  const leftovers = text.match(/\$\{[^}]*\}|\{[^{}\s]*\}/g) ?? [];
  for (const item of leftovers) {
    if (!unresolved.includes(item)) unresolved.push(item);
  }
  return { text, unresolved };
}

function shortTemplate(template: string): string {
  const clean = template.replace(/\s+/g, ' ').trim();
  return clean.length > 180 ? `${clean.slice(0, 177)}…` : clean;
}

/**
 * 用节目的起止时间构造回看地址（带具体失败原因）。
 *
 * - 有 `source` 模板：替换 `${(b)格式}` / `${(e)格式}`（Java 语义，含时区）、
 *   `${start}` / `${end}`、`{utc}` / `{utcend}`、`{utc:YmdHMS}`、`{Y}{m}{d}{H}{M}` 等；
 * - 模板是 `?query` / `&query` / 相对路径时挂到 `baseUrl`（基础地址已有查询串则用 `&`）；
 * - 没模板：按最通用的 `?start=<秒>&end=<秒>` 追加（已有查询串时用 `&`）；
 * - 基础地址不是 http(s)、时间非法、模板有解析不掉的占位符或结果不是 http(s) ⇒ 给 `error`。
 */
export function buildCatchupUrlDetailed(
  baseUrl: string,
  info: LiveCatchupInfo | undefined,
  startTs: number,
  stopTs: number,
): CatchupBuildResult {
  if (!info) return { error: '该频道清单没有回看（catchup）信息' };
  const base = String(baseUrl ?? '').trim();
  if (!/^https?:\/\//i.test(base)) {
    return { error: `直播地址不是 http(s)，无法拼接回看地址（${base || '空地址'}）` };
  }
  if (!Number.isFinite(startTs) || !Number.isFinite(stopTs) || stopTs <= startTs) {
    return { error: '节目起止时间无效，无法生成回看地址' };
  }

  const correctionMs = (info.correction ?? 0) * 1000;
  const start = startTs + correctionMs;
  const stop = stopTs + correctionMs;

  const template = String(info.source ?? '').trim();
  let resolvedUrl: string | undefined;
  if (template) {
    const { text, unresolved } = expandTemplate(template, start, stop);
    if (unresolved.length) {
      return {
        error: `回看模板占位符无法解析：${unresolved.slice(0, 3).join('、')}（模板：${shortTemplate(template)}）`,
      };
    }
    resolvedUrl = resolveCatchupTemplate(base, text);
    if (!resolvedUrl) {
      return { error: `回看模板不是合法的 http(s) 地址（模板：${shortTemplate(template)}）` };
    }
    return { url: resolvedUrl };
  }

  const sep = base.includes('?') ? '&' : '?';
  resolvedUrl = `${base}${sep}start=${Math.floor(start / 1000)}&end=${Math.floor(stop / 1000)}`;
  return { url: resolvedUrl };
}

/** 兼容旧调用：只要成功地址，失败返回 undefined（需要原因时用 `buildCatchupUrlDetailed`） */
export function buildCatchupUrl(
  baseUrl: string,
  info: LiveCatchupInfo | undefined,
  startTs: number,
  stopTs: number,
): string | undefined {
  return buildCatchupUrlDetailed(baseUrl, info, startTs, stopTs).url;
}

/** 可回看日期数量：清单没写天数时至少给「今天 + 昨天」两天（有 catchup 才调用） */
export function catchupDayCount(info: LiveCatchupInfo | undefined): number {
  const n = Number(info?.days);
  if (!Number.isFinite(n) || n <= 0) return 2;
  return Math.max(2, Math.min(30, Math.floor(n)));
}
