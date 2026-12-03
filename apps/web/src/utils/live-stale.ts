/**
 * `#933` 直播清单**停更**检测（纯逻辑，无 IO，便于单测）。
 *
 * ## 为什么需要它
 * 实测 `iptv4` 的 CCTV13：上游清单 `MEDIA-SEQUENCE` 不前进、`PROGRAM-DATE-TIME` 停在
 * 2023-01-19，播放器播完固定 3 个分片后缓冲耗尽，hls.js 只报**非 fatal** 的
 * `bufferStalledError`，界面永久转圈，用户完全不知道是「这条线路的清单已经死了」。
 * 这里用两个独立判据把这种「假直播」认出来：
 *  ① **滚动窗口不动**：连续多次刷新拿到的 `MEDIA-SEQUENCE` / 分片列表完全一致；
 *  ② **节目时间明显落后**：最后一片的 `PROGRAM-DATE-TIME` 比当前时间早太多。
 *
 * ## 不误伤正常直播
 *  · 判据 ① 要求**至少 3 次成功刷新**且跨过 `max(15s, 3×TARGETDURATION)`：
 *    正常滑窗每 `TARGETDURATION` 就会前进，不会满足；网络慢时清单请求本身就少，
 *    「没观察到变化」不会被当成「停更」。
 *  · 判据 ② 只认**明显**落后：带时区的 `PROGRAM-DATE-TIME` 允许 6 小时容差；
 *    不带时区的按本地时间解析（与 hls.js `Date.parse` 行为一致），时区歧义可能造成
 *    最多十几小时的偏差，故给 24 小时容差。CCTV13 落后 1,414 天，两种口径都能命中。
 *  · 只检查 `live === true` 的清单；回看/点播清单带 `#EXT-X-ENDLIST`，不参与。
 */

export interface LivePlaylistSample {
  /** 是否直播清单（hls.js `details.live`） */
  live: boolean;
  /** `#EXT-X-MEDIA-SEQUENCE`（hls.js 的 `startSN`） */
  mediaSequence: number;
  /** 当前窗口里的分片数 */
  fragmentCount: number;
  /** 最后一片地址（分片列表变化的补充判据） */
  lastFragmentUrl: string;
  /** 最后一片的 `PROGRAM-DATE-TIME`（epoch ms）；没有则为 null */
  programDateTime: number | null;
  /** 清单原文里的 `PROGRAM-DATE-TIME` 是否带明确时区（Z / ±hh:mm） */
  programDateTimeHasZone: boolean;
  /** `#EXT-X-TARGETDURATION`（秒） */
  targetDuration: number;
}

/** 观察状态：签名、最后一次变化时间、连续未变化的刷新次数 */
export interface LiveStaleState {
  signature: string;
  changedAt: number;
  unchanged: number;
}

export type LiveStaleReason = 'sequence' | 'pdt';

/** 连续 3 次刷新都拿到同一份清单才怀疑停更（第 1 次只记基线） */
export const STALE_SEQUENCE_MIN_UNCHANGED = 2;
/** 观察窗口下限：跨不到 15 秒不判，避免把一次慢刷新当成停更 */
export const STALE_SEQUENCE_MIN_MS = 15_000;
/** 观察窗口 = 3 个 TARGETDURATION（滑动窗口正常会在这一窗口内前进） */
export const STALE_SEQUENCE_TARGET_FACTOR = 3;
/** 带明确时区的节目时间容差：6 小时（正常直播应在分钟级） */
export const STALE_PDT_LAG_ZONE_MS = 6 * 60 * 60 * 1000;
/** 不带时区的节目时间容差：24 小时（避开本地时区解析歧义） */
export const STALE_PDT_LAG_MS = 24 * 60 * 60 * 1000;

/** 清单签名：序号 / 窗口分片数 / 最后一片地址任一变化都算「在更新」 */
export function livePlaylistSignature(s: LivePlaylistSample): string {
  return `${s.mediaSequence}|${s.fragmentCount}|${s.lastFragmentUrl}`;
}

/**
 * 吃进一次清单快照，返回新的观察状态与判定结果。
 *
 * 调用方每次 `LEVEL_LOADED` 调一次；`reason` 一旦非空就应该提示/换线，
 * 并用 `staleReported` 之类的标记保证同一条线路只报一次。
 */
export function observeLivePlaylist(
  prev: LiveStaleState | null,
  sample: LivePlaylistSample,
  now: number,
): { state: LiveStaleState | null; reason: LiveStaleReason | null } {
  if (!sample.live || sample.fragmentCount <= 0) {
    return { state: prev, reason: null };
  }

  const signature = livePlaylistSignature(sample);
  const state: LiveStaleState =
    !prev || prev.signature !== signature
      ? { signature, changedAt: now, unchanged: 0 }
      : { ...prev, unchanged: prev.unchanged + 1 };

  // ① 节目时间明显落后：一次就能定性，不必等窗口
  if (sample.programDateTime !== null && Number.isFinite(sample.programDateTime)) {
    const limit = sample.programDateTimeHasZone ? STALE_PDT_LAG_ZONE_MS : STALE_PDT_LAG_MS;
    if (now - sample.programDateTime > limit) {
      return { state, reason: 'pdt' };
    }
  }

  // ② 滚动窗口连续不动：次数与时长**同时**满足才判，网络慢/刷新少不会误伤
  const expectedMs = Math.max(
    STALE_SEQUENCE_MIN_MS,
    STALE_SEQUENCE_TARGET_FACTOR * Math.max(1, sample.targetDuration) * 1000,
  );
  if (state.unchanged >= STALE_SEQUENCE_MIN_UNCHANGED && now - state.changedAt >= expectedMs) {
    return { state, reason: 'sequence' };
  }

  return { state, reason: null };
}
