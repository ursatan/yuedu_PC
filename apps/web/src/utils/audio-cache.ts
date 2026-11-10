/**
 * **音频缓存**的前端接线（服务端实现见 `apps/server/src/audio-cache.ts`）。
 *
 * 口径（用户拍板）：
 *  · 播放即后台整章落盘（策略 A：首播不阻塞，下次本地秒开、可离线）；
 *  · 云朵按 `chapterUrl` 查**真实文件**，不再用「正文库里带 media.url」近似；
 *  · P1 不缓存 m3u8：不落假缓存，只提示「流式源不支持离线」。
 *
 * 所有接口都是同源相对地址（音频不走图片代理的另一个 origin）。
 */

export interface AudioCacheChapterRef {
  chapterUrl?: string;
  title?: string;
}

export interface AudioCacheStatus {
  /** 已缓存（按 `chapterUrl`，缺失时回落 `title`） */
  cached: string[];
  /** 流式源（m3u8）：P1 不支持离线 */
  unsupported: string[];
}

export interface AudioCacheBookStat {
  bookKey: string;
  bookUrl: string;
  title: string;
  items: number;
  bytes: number;
}

export interface AudioCacheStats {
  items: number;
  bytes: number;
  books: number;
  maxBytes: number;
  unsupported: number;
  bookList: AudioCacheBookStat[];
}

/** 本地缓存直出地址（未命中返回 404，调用方回落到普通 `/api/proxy` 流式播放） */
export function audioCacheUrl(opts: {
  bookUrl: string;
  chapterUrl: string;
  title?: string;
}): string {
  const p = new URLSearchParams({ bookUrl: opts.bookUrl });
  if (opts.chapterUrl) p.set('chapterUrl', opts.chapterUrl);
  if (opts.title) p.set('title', opts.title);
  return `/api/audio?${p.toString()}`;
}

/** 批量查缓存状态（目录云朵用；一次目录扫描，不逐章打接口） */
export async function fetchAudioCacheStatus(
  bookUrl: string,
  chapters: AudioCacheChapterRef[],
): Promise<AudioCacheStatus> {
  if (!bookUrl || !chapters.length) return { cached: [], unsupported: [] };
  try {
    const r = await fetch('/api/audio/status', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bookUrl, chapters }),
      // 打开书时要等它（毫秒级本地读）；给个上限，接口异常不拖住首播
      signal: AbortSignal.timeout(3000),
    });
    if (!r.ok) return { cached: [], unsupported: [] };
    const data = (await r.json()) as Partial<AudioCacheStatus>;
    return {
      cached: Array.isArray(data.cached) ? data.cached.filter((x): x is string => typeof x === 'string') : [],
      unsupported: Array.isArray(data.unsupported)
        ? data.unsupported.filter((x): x is string => typeof x === 'string')
        : [],
    };
  } catch {
    return { cached: [], unsupported: [] };
  }
}

/**
 * 播放时触发后台整章落盘（**不 await**：首播不等下载）。
 * 服务端按 `bookUrl + chapterUrl` 去重，重复调用不会重复下载。
 */
export function prefetchAudioChapter(opts: {
  sid: string;
  bookUrl: string;
  bookTitle?: string;
  chapterUrl: string;
  chapterTitle?: string;
  payload?: unknown;
  mode?: 'stream' | 'manual';
}): void {
  if (!opts.sid || !opts.bookUrl || !opts.chapterUrl) return;
  try {
    void fetch('/api/audio/prefetch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sid: opts.sid,
        bookUrl: opts.bookUrl,
        ...(opts.bookTitle ? { bookTitle: opts.bookTitle } : {}),
        chapterUrl: opts.chapterUrl,
        ...(opts.chapterTitle ? { chapterTitle: opts.chapterTitle } : {}),
        ...(opts.payload !== undefined ? { payload: opts.payload } : {}),
        mode: opts.mode ?? 'stream',
      }),
    }).catch(() => undefined);
  } catch {
    /* 网络异常不影响播放（缓存只是加速/离线，不是播放前提） */
  }
}

export async function fetchAudioCacheStats(): Promise<AudioCacheStats | null> {
  try {
    const r = await fetch('/api/audio/stats');
    if (!r.ok) return null;
    return (await r.json()) as AudioCacheStats;
  } catch {
    return null;
  }
}

/** 改配额（字节）；服务端按新上限立刻淘汰一次（只淘汰 stream） */
export async function setAudioCacheQuota(maxBytes: number): Promise<AudioCacheStats | null> {
  try {
    const r = await fetch('/api/audio/config', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ maxBytes }),
    });
    if (!r.ok) return null;
    const data = (await r.json()) as { stats?: AudioCacheStats };
    return data.stats ?? null;
  } catch {
    return null;
  }
}

/** 清音频缓存：给 `bookUrl` 只清那一本，不给则全清 */
export async function clearAudioCache(bookUrl?: string): Promise<{ items: number; bytes: number } | null> {
  try {
    const r = await fetch('/api/audio/clear', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(bookUrl ? { bookUrl } : {}),
    });
    if (!r.ok) return null;
    const data = (await r.json()) as { cleared?: { items: number; bytes: number } };
    return data.cleared ?? null;
  } catch {
    return null;
  }
}
