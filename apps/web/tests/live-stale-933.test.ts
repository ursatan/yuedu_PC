/**
 * `#933` 停更清单判据的回归锁。
 *
 * 现场：CCTV13 清单 `MEDIA-SEQUENCE` 不动、`PROGRAM-DATE-TIME` 停在 2023-01-19，
 * 播放器播完 3 个固定分片后永久转圈。这里锁住「能认出来」与「不误伤正常直播」两端：
 *  · 正常滑窗（序号持续前进）永远不判停更；
 *  · 同样的清单连续出现 3 次、且跨过 max(15s, 3×TD) 才判；
 *  · 只收到 1~2 次清单（网络慢/刷新少）不判；
 *  · 点播/回看清单（live=false）不参与；
 *  · 节目时间明显落后一眼定性，但给时区解析留足容差。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  observeLivePlaylist,
  STALE_PDT_LAG_MS,
  type LivePlaylistSample,
  type LiveStaleState,
} from '../src/utils/live-stale';

function sample(over: Partial<LivePlaylistSample> = {}): LivePlaylistSample {
  return {
    live: true,
    mediaSequence: 100,
    fragmentCount: 3,
    lastFragmentUrl: 'http://x/3.ts',
    programDateTime: null,
    programDateTimeHasZone: false,
    targetDuration: 8,
    ...over,
  };
}

/** 依次喂入快照，返回最后一次 reason 与终态 */
function feed(
  samples: Array<{ at: number; s: LivePlaylistSample }>,
): { state: LiveStaleState | null; reason: string | null } {
  let state: LiveStaleState | null = null;
  let reason: string | null = null;
  for (const { at, s } of samples) {
    const r = observeLivePlaylist(state, s, at);
    state = r.state;
    reason = r.reason;
  }
  return { state, reason };
}

test('★ CCTV13 形态：同序号/同分片列表连续 3 次、跨 24s ⇒ 判停更', () => {
  const r = feed([
    { at: 0, s: sample({ mediaSequence: 267287238 }) },
    { at: 8_000, s: sample({ mediaSequence: 267287238 }) },
    { at: 16_000, s: sample({ mediaSequence: 267287238 }) },
    { at: 24_000, s: sample({ mediaSequence: 267287238 }) },
  ]);
  assert.equal(r.reason, 'sequence');
});

test('★ 正常滑窗：序号每 TD 前进 ⇒ 永远不判停更', () => {
  let state: LiveStaleState | null = null;
  for (let i = 0; i < 60; i += 1) {
    const r = observeLivePlaylist(
      state,
      sample({ mediaSequence: 100 + i, lastFragmentUrl: `http://x/${i}.ts` }),
      i * 8_000,
    );
    state = r.state;
    assert.equal(r.reason, null, `第 ${i} 次刷新不应判停更`);
  }
});

test('★ 网络慢/刷新少：只成功收到 1~2 次清单不判停更', () => {
  assert.equal(feed([{ at: 0, s: sample() }]).reason, null);
  assert.equal(
    feed([
      { at: 0, s: sample() },
      { at: 40_000, s: sample() },
    ]).reason,
    null,
    '2 次相同清单（只差 1 次未变化）不能判停更',
  );
});

test('★ 次数够了但时长不够：3 次相同、仅跨 12s（TD=2）不判', () => {
  const r = feed([
    { at: 0, s: sample({ targetDuration: 2 }) },
    { at: 6_000, s: sample({ targetDuration: 2 }) },
    { at: 12_000, s: sample({ targetDuration: 2 }) },
  ]);
  assert.equal(r.reason, null, '观察窗口下限 15s 未到');
});

test('★ 时长按 3×TD 放宽：TD=10 时 24s 不判、30s 才判', () => {
  const base = { targetDuration: 10 };
  const early = feed([
    { at: 0, s: sample(base) },
    { at: 8_000, s: sample(base) },
    { at: 16_000, s: sample(base) },
    { at: 24_000, s: sample(base) },
  ]);
  assert.equal(early.reason, null, 'TD=10 时应给到 30s 观察窗口');
  const late = feed([
    { at: 0, s: sample(base) },
    { at: 10_000, s: sample(base) },
    { at: 20_000, s: sample(base) },
    { at: 30_000, s: sample(base) },
  ]);
  assert.equal(late.reason, 'sequence');
});

test('★ 中间只要前进过一次，就重新计时', () => {
  const r = feed([
    { at: 0, s: sample({ mediaSequence: 100 }) },
    { at: 8_000, s: sample({ mediaSequence: 100 }) },
    { at: 16_000, s: sample({ mediaSequence: 101, lastFragmentUrl: 'http://x/4.ts' }) },
    { at: 24_000, s: sample({ mediaSequence: 101, lastFragmentUrl: 'http://x/4.ts' }) },
    { at: 32_000, s: sample({ mediaSequence: 101, lastFragmentUrl: 'http://x/4.ts' }) },
  ]);
  assert.equal(r.reason, null, '最后一次前进在 16s，到 32s 只跨 16s 但只累计 2 次未变化');
  const r2 = observeLivePlaylist(
    r.state,
    sample({ mediaSequence: 101, lastFragmentUrl: 'http://x/4.ts' }),
    40_000,
  );
  assert.equal(r2.reason, 'sequence');
});

test('★ 回看/点播清单（live=false）不参与停更判定', () => {
  const r = feed([
    { at: 0, s: sample({ live: false }) },
    { at: 8_000, s: sample({ live: false }) },
    { at: 16_000, s: sample({ live: false }) },
    { at: 24_000, s: sample({ live: false }) },
  ]);
  assert.equal(r.reason, null);
  assert.equal(r.state, null);
});

test('★ 节目时间停在 2023（CCTV13）⇒ 第一次刷新就判 pdt', () => {
  const now = Date.UTC(2026, 11, 3, 4, 0, 0);
  const r = observeLivePlaylist(
    null,
    sample({ programDateTime: Date.UTC(2023, 0, 19, 2, 42, 28), programDateTimeHasZone: true }),
    now,
  );
  assert.equal(r.reason, 'pdt');
});

test('★ 时区容差：带时区落后 7h ⇒ 判；不带时区落后 7h ⇒ 不判；不带时区落后 25h ⇒ 判', () => {
  const now = Date.UTC(2026, 11, 3, 4, 0, 0);
  assert.equal(
    observeLivePlaylist(null, sample({ programDateTime: now - 7 * 3600_000, programDateTimeHasZone: true }), now).reason,
    'pdt',
  );
  assert.equal(
    observeLivePlaylist(null, sample({ programDateTime: now - 7 * 3600_000, programDateTimeHasZone: false }), now)
      .reason,
    null,
  );
  assert.equal(
    observeLivePlaylist(null, sample({ programDateTime: now - STALE_PDT_LAG_MS - 1000, programDateTimeHasZone: false }), now)
      .reason,
    'pdt',
  );
});

test('★ 正常直播的节目时间只落后几十秒 ⇒ 不判', () => {
  const now = Date.UTC(2026, 11, 3, 4, 0, 0);
  const r = observeLivePlaylist(
    null,
    sample({ programDateTime: now - 30_000, programDateTimeHasZone: true }),
    now,
  );
  assert.equal(r.reason, null);
});

test('★ 空窗口（分片数 0）不判，也不清掉已有观察状态', () => {
  const first = observeLivePlaylist(null, sample(), 0);
  const empty = observeLivePlaylist(first.state, sample({ fragmentCount: 0 }), 60_000);
  assert.equal(empty.reason, null);
  assert.deepEqual(empty.state, first.state);
});

test('★ 没有 PROGRAM-DATE-TIME 的清单走序号判据，不因 pdt 缺失误判', () => {
  const now = Date.UTC(2026, 11, 3, 4, 0, 0);
  const r = observeLivePlaylist(null, sample({ programDateTime: null }), now);
  assert.equal(r.reason, null);
});
