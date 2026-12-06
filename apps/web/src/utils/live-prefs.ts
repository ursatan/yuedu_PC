/**
 * 直播页本机偏好（localStorage）：
 *  · 超时自动换线的秒数；
 *  · 频道收藏（**按直播源独立**）。
 *
 * 这些是「这台机器上我怎么看直播」的偏好，不是服务端用户数据；与
 * `discover-view-mode.ts` 同口径：抽成纯函数便于单测，也避免 LiveView 里散落读写。
 */

export const LIVE_TIMEOUT_DEFAULT_SEC = 15;
export const LIVE_TIMEOUT_MAX_SEC = 300;
export const LIVE_TIMEOUT_KEY = 'yuedu-live-line-timeout-sec';

/** 合法化超时秒数：0 = 关闭；非数字/负数落到默认值，超过上限夹回上限 */
export function normalizeLiveTimeoutSec(raw: unknown): number {
  if (raw === '' || raw === null || raw === undefined) return LIVE_TIMEOUT_DEFAULT_SEC;
  const n = Number(raw);
  if (!Number.isFinite(n)) return LIVE_TIMEOUT_DEFAULT_SEC;
  return Math.min(LIVE_TIMEOUT_MAX_SEC, Math.max(0, Math.trunc(n)));
}

export function loadLiveTimeoutSec(): number {
  try {
    return normalizeLiveTimeoutSec(localStorage.getItem(LIVE_TIMEOUT_KEY));
  } catch {
    return LIVE_TIMEOUT_DEFAULT_SEC;
  }
}

export function saveLiveTimeoutSec(sec: number): boolean {
  try {
    localStorage.setItem(LIVE_TIMEOUT_KEY, String(normalizeLiveTimeoutSec(sec)));
    return true;
  } catch {
    return false;
  }
}

/**
 * `#925` 同分组同名频道归并开关（默认开启）。
 *
 * 归并本身在服务端做（要跨条目收集线路），这里只存「这台机器上要不要合并」，
 * 直播页请求 `/api/live/playlist/:id` 时带 `merge=0` 关闭。
 */
export const LIVE_MERGE_KEY = 'yuedu-live-merge-channels';

/** 校验存储值：缺省/空 ⇒ 开启；只有明确的关闭值才关（0/false/off/no） */
export function normalizeLiveMergeChannels(raw: unknown): boolean {
  if (raw === '' || raw === null || raw === undefined) return true;
  const s = String(raw).trim().toLowerCase();
  return !(s === '0' || s === 'false' || s === 'off' || s === 'no');
}

export function loadLiveMergeChannels(): boolean {
  try {
    return normalizeLiveMergeChannels(localStorage.getItem(LIVE_MERGE_KEY));
  } catch {
    return true;
  }
}

export function saveLiveMergeChannels(on: boolean): boolean {
  try {
    localStorage.setItem(LIVE_MERGE_KEY, on ? '1' : '0');
    return true;
  } catch {
    return false;
  }
}

/**
 * 上次选择的直播源：**本机持久化**（不按源隔离，只存一个 id）。
 *
 * 直播页每次打开会优先恢复它；记住的源被删/失效时回退到第一个源，并由页面提示。
 */
export const LIVE_LAST_SOURCE_KEY = 'yuedu-live-last-source';

/** 校验存储值：只接受非空字符串（去首尾空白） */
export function normalizeLiveSourceId(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

export function loadLiveLastSourceId(): string {
  try {
    return normalizeLiveSourceId(localStorage.getItem(LIVE_LAST_SOURCE_KEY));
  } catch {
    return '';
  }
}

export function saveLiveLastSourceId(id: string): boolean {
  try {
    const value = normalizeLiveSourceId(id);
    if (!value) localStorage.removeItem(LIVE_LAST_SOURCE_KEY);
    else localStorage.setItem(LIVE_LAST_SOURCE_KEY, value);
    return true;
  } catch {
    return false;
  }
}

/**
 * 频道线路记忆：**按源隔离**，值是「频道身份键 → 上次播放成功的线路 URL」。
 *
 * 为什么不存下标：清单刷新/归并后线路顺序可能变化，下标会指向另一条线路；
 * 存 URL 则能重新定位，定位不到就回到第一条（见 LiveView 起播逻辑）。
 */
export const LIVE_LINES_PREFIX = 'yuedu-live-lines:';

export function liveLinesKey(sourceId: string): string {
  return `${LIVE_LINES_PREFIX}${sourceId || ''}`;
}

/** 校验 localStorage 里来路不明的线路记忆：只留「非空字符串键 → 非空字符串 URL」，限量 */
export function normalizeLiveLines(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof key !== 'string' || !key.trim()) continue;
    if (typeof value !== 'string' || !value.trim()) continue;
    out[key] = value.trim();
    count += 1;
    if (count >= 5000) break;
  }
  return out;
}

export function loadLiveLines(sourceId: string): Record<string, string> {
  if (!sourceId) return {};
  try {
    return normalizeLiveLines(JSON.parse(localStorage.getItem(liveLinesKey(sourceId)) ?? '{}') as unknown);
  } catch {
    return {};
  }
}

export function saveLiveLines(sourceId: string, lines: Record<string, string>): boolean {
  if (!sourceId) return false;
  try {
    localStorage.setItem(liveLinesKey(sourceId), JSON.stringify(normalizeLiveLines(lines)));
    return true;
  } catch {
    return false;
  }
}

/**
 * 收藏存储键：**按源隔离** —— 不同直播源的频道列表毫不相干，
 * 混存会导致「换了源还看到别的源收藏的频道」。
 */
export const LIVE_FAVORITES_PREFIX = 'yuedu-live-favorites:';

export function liveFavoritesKey(sourceId: string): string {
  return `${LIVE_FAVORITES_PREFIX}${sourceId || ''}`;
}

/** 频道身份键：与 LiveView 的 `chKey` 一致（名称 + 主线路） */
export function liveChannelKey(channel: { name: string; url: string }): string {
  return `${channel.name}\u0000${channel.url}`;
}

/** 校验 localStorage 里来路不明的收藏列表：只留字符串、去重、限量 */
export function normalizeFavoriteKeys(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const key = item.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
    if (out.length >= 5000) break;
  }
  return out;
}

export function loadLiveFavorites(sourceId: string): string[] {
  if (!sourceId) return [];
  try {
    return normalizeFavoriteKeys(JSON.parse(localStorage.getItem(liveFavoritesKey(sourceId)) ?? '[]') as unknown);
  } catch {
    return [];
  }
}

export function saveLiveFavorites(sourceId: string, keys: Iterable<string>): boolean {
  if (!sourceId) return false;
  try {
    localStorage.setItem(liveFavoritesKey(sourceId), JSON.stringify(normalizeFavoriteKeys([...keys])));
    return true;
  } catch {
    return false;
  }
}

/**
 * 用户 2026-12-06：**收藏随直播源删除而删除**。
 * 收藏本来按源隔离（`yuedu-live-favorites:<sourceId>`），但删源时没人清这个键 ⇒
 * 同名/同 id 的源重新导入后会「继承」旧收藏，且计数与实际频道对不上。
 */
export function clearLiveFavorites(sourceId: string): void {
  if (!sourceId) return;
  try {
    localStorage.removeItem(liveFavoritesKey(sourceId));
  } catch {
    /* 隐私模式/配额异常：清不掉不影响主流程 */
  }
}
