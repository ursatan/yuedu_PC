/**
 * 直播回看（catchup / timeshift）地址构造。
 *
 * 服务端只解析清单里**确实写了**的回看字段（`live-playlist.ts` 的 `LiveCatchup`），
 * 这里负责把它们套成可播放地址。纯 txt 清单没有这些字段 ⇒ `catchup` 为 undefined，
 * 页面不会出现回看入口（不造数据）。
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
 * `{utc:YmdHMS}` / `${(b)yyyyMMddHHmmss}` 这类格式串。
 *
 * 两套写法并存（本轮实测源里都有）：
 *   · `YmdHMS`：单字母年/月/日/时/分/秒，连写 14 位；
 *   · `yyyyMMddHHmmss`：Java 风格，`MM` 是月、`mm` 是分。
 * 长 token 先匹配，避免 `MM` 被当成分钟。
 */
function formatLocal(ts: number, fmt: string): string {
  const d = new Date(ts);
  return fmt.replace(/yyyy|MM|dd|HH|mm|ss|Y|m|d|H|M|S/g, (token) => {
    switch (token) {
      case 'yyyy':
      case 'Y':
        return String(d.getFullYear());
      case 'MM':
        return pad2(d.getMonth() + 1);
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

function tokenValue(token: string, startTs: number, stopTs: number): string | undefined {
  const colon = token.indexOf(':');
  if (colon >= 0) {
    const name = token.slice(0, colon);
    const fmt = token.slice(colon + 1);
    const basis = /end|stop/i.test(name) ? stopTs : startTs;
    return fmt ? formatLocal(basis, fmt) : undefined;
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
  if (/^https?:\/\//i.test(template)) return template;
  if (template.startsWith('?')) {
    const noHash = base.split('#')[0] ?? base;
    const sep = noHash.includes('?') ? '&' : '?';
    return `${noHash}${sep}${template.slice(1)}`;
  }
  try {
    const url = new URL(template, base).toString();
    return /^https?:\/\//i.test(url) ? url : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 用节目的起止时间构造回看地址。
 *
 * - 有 `source` 模板：替换 `{utc}` / `{utcend}` / `{start}` / `{end}` / `{duration}` 等占位符
 *   （同时接受 `${...}` 写法）；支持 `{utc:YmdHMS}` 与 `${(b)yyyyMMddHHmmss}`；
 *   未知占位符原样保留，交给上游服务判断。
 * - 模板是 `?query` / 相对路径时挂到 `baseUrl`（基础地址已有查询串则用 `&`）。
 * - 没模板：按最通用的 `?start=<秒>&end=<秒>` 追加（已有查询串时用 `&`）。
 * - 基础地址不是 http(s) 或结果不合法 ⇒ 返回 undefined，页面提示而不是硬播。
 */
export function buildCatchupUrl(
  baseUrl: string,
  info: LiveCatchupInfo | undefined,
  startTs: number,
  stopTs: number,
): string | undefined {
  if (!info) return undefined;
  const base = String(baseUrl ?? '').trim();
  if (!/^https?:\/\//i.test(base)) return undefined;
  if (!Number.isFinite(startTs) || !Number.isFinite(stopTs) || stopTs <= startTs) return undefined;

  const correctionMs = (info.correction ?? 0) * 1000;
  const start = startTs + correctionMs;
  const stop = stopTs + correctionMs;

  const template = String(info.source ?? '').trim();
  if (template) {
    const url = template
      // `${(b)yyyyMMddHHmmss}` / `${(e)...}`：b=节目开始，e=节目结束
      .replace(/\$?\{\(([be])\)([^{}]+)\}/g, (whole, side: string, fmt: string) =>
        formatLocal(side === 'b' ? start : stop, fmt) || whole,
      )
      .replace(/\$?\{([A-Za-z][^{}]*)\}/g, (whole, token: string) => tokenValue(token, start, stop) ?? whole);
    return resolveCatchupTemplate(base, url);
  }

  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}start=${Math.floor(start / 1000)}&end=${Math.floor(stop / 1000)}`;
}

/** 可回看日期数量：清单没写天数时至少给「今天 + 昨天」两天（有 catchup 才调用） */
export function catchupDayCount(info: LiveCatchupInfo | undefined): number {
  const n = Number(info?.days);
  if (!Number.isFinite(n) || n <= 0) return 2;
  return Math.max(2, Math.min(30, Math.floor(n)));
}
