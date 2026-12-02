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

function tokenValue(token: string, startTs: number, stopTs: number): string | undefined {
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
 * 用节目的起止时间构造回看地址。
 *
 * - 有 `source` 模板：替换 `{utc}` / `{utcend}` / `{start}` / `{end}` / `{duration}` 等占位符
 *   （同时接受 `${...}` 写法）；未知占位符原样保留，交给上游服务判断。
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
    const url = template.replace(/\$?\{([A-Za-z]+)\}/g, (whole, token: string) => tokenValue(token, start, stop) ?? whole);
    return /^https?:\/\//i.test(url) ? url : undefined;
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
