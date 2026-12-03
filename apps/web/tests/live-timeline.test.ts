/**
 * `#926` 直播横向时间轴纯函数：刻度密度、节目状态边界、时长与日期标签。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildTimelineTicks,
  epgDayLabel,
  epgDurationText,
  epgProgramStatus,
  epgStatusText,
  findTimelineProgram,
} from '../src/utils/live-timeline';

const HOUR = 60 * 60 * 1000;

test('节目状态：未开始 / 正在播 / 已播 的边界', () => {
  const start = new Date(2026, 11, 2, 20, 0, 0).getTime();
  const stop = start + HOUR;
  assert.equal(epgProgramStatus(start, stop, start - 1), 'future');
  assert.equal(epgProgramStatus(start, stop, start), 'now');
  assert.equal(epgProgramStatus(start, stop, stop - 1), 'now');
  assert.equal(epgProgramStatus(start, stop, stop), 'past');
  assert.equal(epgStatusText('past'), '已播');
  assert.equal(epgStatusText('now'), '正在播');
  assert.equal(epgStatusText('future'), '未播');
});

test('时长：按分钟四舍五入，倒置时间按 0', () => {
  const start = new Date(2026, 11, 2, 20, 0, 0).getTime();
  assert.equal(epgDurationText(start, start + 30 * 60 * 1000), '30 分钟');
  assert.equal(epgDurationText(start, start + 45 * 60 * 1000 + 30_000), '46 分钟');
  assert.equal(epgDurationText(start, start - 10_000), '0 分钟');
});

test('刻度：一天 145 个 10 分钟刻度，30 分钟主刻度，整点强调且带 HH:MM', () => {
  const ticks = buildTimelineTicks(2);
  assert.equal(ticks.length, 145);
  assert.equal(ticks[0]!.left, 0);
  assert.equal(ticks[0]!.label, '00:00');
  assert.equal(ticks[0]!.hour, true);
  assert.equal(ticks.at(-1)!.minute, 1440);
  assert.equal(ticks.at(-1)!.label, '24:00');
  assert.equal(ticks[1]!.major, false);
  assert.equal(ticks[3]!.major, true, '30 分钟');
  assert.equal(ticks[3]!.hour, false);
  assert.equal(ticks[6]!.hour, true, '60 分钟');
  assert.equal(ticks[6]!.left, 120);
});

test('日期标签：今天 / 昨天 / 更早', () => {
  const now = new Date(2026, 11, 2, 12, 0, 0).getTime();
  assert.equal(epgDayLabel(now, now), '今天');
  assert.equal(epgDayLabel(now - 86400000, now), '昨天');
  assert.equal(epgDayLabel(new Date(2026, 10, 28, 9, 0, 0).getTime(), now), '11月28日');
});

test('`#929` 重拉后按开始时间+标题找回同一档节目；没有选中或已不存在则返回 undefined', () => {
  const programs = [
    { start: 1000, title: '新闻' },
    { start: 2000, title: '电视剧' },
  ];
  assert.deepEqual(findTimelineProgram(programs, { selectedStart: 2000, selectedTitle: '电视剧' }), programs[1]);
  assert.equal(findTimelineProgram(programs, { selectedStart: 2000, selectedTitle: '换了标题' }), undefined);
  assert.equal(findTimelineProgram(programs, { selectedStart: 3000, selectedTitle: '电视剧' }), undefined);
  assert.equal(findTimelineProgram(programs, { selectedStart: 0, selectedTitle: '' }), undefined);
});
