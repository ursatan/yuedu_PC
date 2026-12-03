/**
 * `#923` 直播回看地址构造 / 本机偏好校验。
 *
 * 这两块最容易「看起来有、实际拼错」：回看地址错一个占位符就是死链；收藏键不分源
 * 就会串台。抽成纯函数后用单测锁住。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildCatchupUrl, catchupDayCount } from '../src/utils/live-catchup';
import {
  LIVE_TIMEOUT_DEFAULT_SEC,
  LIVE_TIMEOUT_MAX_SEC,
  liveChannelKey,
  liveFavoritesKey,
  normalizeFavoriteKeys,
  normalizeLiveMergeChannels,
  normalizeLiveTimeoutSec,
} from '../src/utils/live-prefs';

/** 2026-12-02 20:00:00 本地时间（测试只关心换算关系，不依赖具体时区） */
const START = new Date(2026, 11, 2, 20, 0, 0).getTime();
const STOP = START + 30 * 60 * 1000;

test('回看：无 catchup 信息 → 不生成地址（纯 txt 隐藏入口）', () => {
  assert.equal(buildCatchupUrl('https://cdn.test/1.m3u8', undefined, START, STOP), undefined);
});

test('回看：没有模板时按通用 start/end 秒追加，已有查询串用 &', () => {
  const plain = buildCatchupUrl('https://cdn.test/1.m3u8', { type: 'append' }, START, STOP);
  assert.equal(plain, `https://cdn.test/1.m3u8?start=${Math.floor(START / 1000)}&end=${Math.floor(STOP / 1000)}`);
  const withQuery = buildCatchupUrl('https://cdn.test/play?token=x', { type: 'append' }, START, STOP);
  assert.equal(withQuery, `https://cdn.test/play?token=x&start=${Math.floor(START / 1000)}&end=${Math.floor(STOP / 1000)}`);
});

test('回看：catchup-source 模板支持 {utc}/{utcend}/{start}/{end}/{duration} 与 ${} 写法', () => {
  const utc = buildCatchupUrl(
    'https://cdn.test/1.m3u8',
    { type: 'append', source: 'https://cdn.test/t/{utc}/{utcend}.m3u8' },
    START,
    STOP,
  );
  assert.equal(utc, `https://cdn.test/t/${Math.floor(START / 1000)}/${Math.floor(STOP / 1000)}.m3u8`);

  const dashed = buildCatchupUrl(
    'https://cdn.test/1.m3u8',
    { type: 'shift', source: 'https://cdn.test/s/${start}/${end}/${duration}/x.m3u8' },
    START,
    STOP,
  );
  assert.match(dashed ?? '', /^https:\/\/cdn\.test\/s\/\d{14}\/\d{14}\/1800\/x\.m3u8$/);
});

test('回看：#931 真实 catchup-source 是查询串片段时挂到直播地址（已有 ? 用 &）', () => {
  const zsdc = buildCatchupUrl(
    'https://cdn.test/live/1.m3u8',
    { type: 'append', source: '?playseek={utc:YmdHMS}-{utcend:YmdHMS}' },
    START,
    STOP,
  );
  assert.match(zsdc ?? '', /^https:\/\/cdn\.test\/live\/1\.m3u8\?playseek=\d{14}-\d{14}$/);

  const phenix = buildCatchupUrl(
    'http://101.35.240.114:88/phenix.php?id=fhzw',
    { type: 'append', source: '?playseek=${(b)yyyyMMddHHmmss}-${(e)yyyyMMddHHmmss}' },
    START,
    STOP,
  );
  assert.match(phenix ?? '', /^http:\/\/101\.35\.240\.114:88\/phenix\.php\?id=fhzw&playseek=\d{14}-\d{14}$/);
});

test('回看：#931 相对路径模板按基础地址解析', () => {
  const url = buildCatchupUrl(
    'https://cdn.test/live/1.m3u8',
    { type: 'append', source: '/catchup/{utc}.m3u8' },
    START,
    STOP,
  );
  assert.equal(url, `https://cdn.test/catchup/${Math.floor(START / 1000)}.m3u8`);
});

test('回看：correction 秒级修正；非法时间/非 http(s) 模板返回 undefined', () => {
  const corrected = buildCatchupUrl(
    'https://cdn.test/1.m3u8',
    { type: 'append', correction: -60 },
    START,
    STOP,
  );
  assert.equal(corrected, `https://cdn.test/1.m3u8?start=${Math.floor(START / 1000) - 60}&end=${Math.floor(STOP / 1000) - 60}`);
  assert.equal(buildCatchupUrl('https://cdn.test/1.m3u8', { type: 'append' }, STOP, START), undefined);
  assert.equal(buildCatchupUrl('https://cdn.test/1.m3u8', { source: 'rtmp://x/{utc}' }, START, STOP), undefined);
});

test('回看：天数缺失时至少给两天，超过 30 天夹回 30', () => {
  assert.equal(catchupDayCount(undefined), 2);
  assert.equal(catchupDayCount({}), 2);
  assert.equal(catchupDayCount({ days: 1 }), 2);
  assert.equal(catchupDayCount({ days: 7 }), 7);
  assert.equal(catchupDayCount({ days: 999 }), 30);
});

test('超时偏好：默认 15 秒、0 合法、非法回落默认、超上限夹回', () => {
  assert.equal(LIVE_TIMEOUT_DEFAULT_SEC, 15);
  assert.equal(normalizeLiveTimeoutSec(null), 15);
  assert.equal(normalizeLiveTimeoutSec(''), 15);
  assert.equal(normalizeLiveTimeoutSec('abc'), 15);
  assert.equal(normalizeLiveTimeoutSec(0), 0);
  assert.equal(normalizeLiveTimeoutSec('20'), 20);
  assert.equal(normalizeLiveTimeoutSec(-5), 0);
  assert.equal(normalizeLiveTimeoutSec(9999), LIVE_TIMEOUT_MAX_SEC);
});

test('归并偏好：默认开启，只有明确的关闭值才关', () => {
  assert.equal(normalizeLiveMergeChannels(null), true);
  assert.equal(normalizeLiveMergeChannels(''), true);
  assert.equal(normalizeLiveMergeChannels('1'), true);
  assert.equal(normalizeLiveMergeChannels('true'), true);
  assert.equal(normalizeLiveMergeChannels('0'), false);
  assert.equal(normalizeLiveMergeChannels('false'), false);
  assert.equal(normalizeLiveMergeChannels('OFF'), false);
});

test('收藏：按源隔离的键名 + 收藏键校验（去重/去非字符串/限量）', () => {
  assert.equal(liveFavoritesKey('live-abc'), 'yuedu-live-favorites:live-abc');
  assert.equal(liveFavoritesKey(''), 'yuedu-live-favorites:');
  assert.equal(liveChannelKey({ name: 'CCTV-1', url: 'https://cdn.test/1.m3u8' }), 'CCTV-1\u0000https://cdn.test/1.m3u8');
  assert.deepEqual(normalizeFavoriteKeys(['a', 'a', 1, null, ' b ', '']), ['a', 'b']);
  assert.deepEqual(normalizeFavoriteKeys('not-array'), []);
  assert.equal(normalizeFavoriteKeys(Array.from({ length: 6000 }, (_, i) => `k${i}`)).length, 5000);
});
