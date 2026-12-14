/**
 * 直播横向时间轴的纯计算：刻度、节目状态、时长、日期标签。
 *
 * 抽出来是为了让「30/10 分钟刻度」「已播/正在播/未播」这类口径可被单测锁住，
 * 避免组件里再手写一套容易和 EPG 时间（epoch ms）漂移的判断。
 */

export type EpgProgramStatus = 'past' | 'now' | 'future';

/** 当前时刻与节目的关系（start ≤ now < stop 为正在播） */
export function epgProgramStatus(start: number, stop: number, now: number): EpgProgramStatus {
  if (now < start) return 'future';
  if (now >= stop) return 'past';
  return 'now';
}

export function epgStatusText(status: EpgProgramStatus): string {
  if (status === 'now') return '正在播';
  return status === 'past' ? '已播' : '未播';
}

/** 节目时长文案（分钟；非法/倒置时间按 0 处理） */
export function epgDurationText(start: number, stop: number): string {
  const minutes = Math.max(0, Math.round((stop - start) / 60000));
  return `${minutes} 分钟`;
}

export interface TimelineTick {
  /** 距 00:00 的分钟数 */
  minute: number;
  /** 横向像素位置 */
  left: number;
  /** 30 分钟主刻度（带文字） */
  major: boolean;
  /** 整点刻度（更强的视觉强调） */
  hour: boolean;
  /** 主刻度文字 HH:MM */
  label: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * 一整天（00:00~24:00）的刻度：默认每 10 分钟一个次刻度，30 分钟一个主刻度，
 * 整点额外强调。24:00 也保留，作为右边界。
 */
export function buildTimelineTicks(pxPerMinute: number, stepMin = 10): TimelineTick[] {
  const step = Number.isFinite(stepMin) && stepMin > 0 ? Math.floor(stepMin) : 10;
  const out: TimelineTick[] = [];
  for (let minute = 0; minute <= 1440; minute += step) {
    out.push({
      minute,
      left: minute * pxPerMinute,
      major: minute % 30 === 0,
      hour: minute % 60 === 0,
      label: `${pad2(Math.floor(minute / 60))}:${pad2(minute % 60)}`,
    });
  }
  return out;
}

/** `#929` 时间轴重拉前的位置与选中态快照（同一频道换线/刷新时沿用） */
export interface TimelineViewSnapshot {
  scrollLeft: number;
  follow: boolean;
  selectedStart: number;
  selectedTitle: string;
}

/**
 * `#929` 在重拉后的节目列表里按「开始时间 + 标题」找回同一档节目。
 * 节目块的 key 带下标，重拉后可能变化，不能用 key 直接复用；开始时间足够定位。
 */
export function findTimelineProgram<T extends { start: number; title: string }>(
  programs: readonly T[],
  snapshot: Pick<TimelineViewSnapshot, 'selectedStart' | 'selectedTitle'>,
): T | undefined {
  if (!snapshot.selectedStart) return undefined;
  return programs.find((p) => p.start === snapshot.selectedStart && p.title === snapshot.selectedTitle);
}

/** 节目日期标签：今天 / 昨天 / M月D日（回看提示与回看列表共用） */
export function epgDayLabel(startTs: number, nowTs: number = Date.now()): string {
  const dayStart = (ts: number): number => {
    const d = new Date(ts);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  };
  const diff = Math.round((dayStart(nowTs) - dayStart(startTs)) / 86400000);
  if (diff === 0) return '今天';
  if (diff === 1) return '昨天';
  const d = new Date(startTs);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
