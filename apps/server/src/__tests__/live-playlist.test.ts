/**
 * `#914` 直播清单解析：m3u / txt 两套格式 + 分组 + 相对地址 + 去重。
 *
 * 锁这些点是因为它们都来自真实清单的形态差异，任何一条判错都会让
 * 用户看到「频道为空 / 分组全挤在一起 / 同名频道重复几十遍」。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseLivePlaylist } from '../live-playlist';

test('m3u：按 group-title 分组、保留 tvg-logo / tvg-id、相对地址补全', () => {
  const text = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="cctv1" tvg-logo="https://img.test/cctv1.png" group-title="央视",CCTV-1',
    'https://cdn.test/cctv1.m3u8',
    '#EXTINF:-1 group-title="央视",CCTV-2',
    'https://cdn.test/cctv2.m3u8',
    '#EXTINF:-1 group-title="卫视",湖南卫视',
    'seg/hn.m3u8',
  ].join('\r\n');
  const r = parseLivePlaylist(text, 'https://cdn.test/list/live.m3u');
  assert.equal(r.format, 'm3u');
  assert.equal(r.total, 3);
  assert.deepEqual(r.groups.map((g) => g.name), ['央视', '卫视']);
  assert.equal(r.groups[0]?.channels.length, 2);
  assert.equal(r.groups[0]?.channels[0]?.name, 'CCTV-1');
  assert.equal(r.groups[0]?.channels[0]?.logo, 'https://img.test/cctv1.png');
  assert.equal(r.groups[0]?.channels[0]?.tvgId, 'cctv1', 'tvg-id 是 EPG 匹配的首选键');
  assert.equal(r.groups[0]?.channels[1]?.tvgId, undefined);
  assert.equal(r.groups[1]?.channels[0]?.url, 'https://cdn.test/list/seg/hn.m3u8');
});

test('m3u：频道名里带逗号不被截断；#EXTGRP 能补分组', () => {
  const named = parseLivePlaylist(
    ['#EXTM3U', '#EXTINF:-1 group-title="央视,综合",CCTV,1', 'https://cdn.test/1.m3u8'].join('\n'),
  );
  assert.equal(named.groups[0]?.name, '央视,综合', '引号内逗号不算分隔');
  assert.equal(named.groups[0]?.channels[0]?.name, 'CCTV,1', '名称按引号外第一个逗号切');

  const regrouped = parseLivePlaylist(
    ['#EXTM3U', '#EXTINF:-1 group-title="央视",CCTV-1', '#EXTGRP:备用', 'https://cdn.test/1.m3u8'].join('\n'),
  );
  assert.equal(regrouped.groups[0]?.name, '备用', '#EXTGRP 应在取地址前覆盖分组');
});

test('m3u：没有 group-title 时落到「未分组」，非 http(s) 地址丢弃', () => {
  const text = [
    '#EXTM3U',
    '#EXTINF:-1,TEST',
    'rtmp://live.test/x',
    '#EXTINF:-1,OK',
    'https://cdn.test/ok.m3u8',
  ].join('\n');
  const r = parseLivePlaylist(text);
  assert.equal(r.total, 1, 'rtmp 放不了，收进来只会是死频道');
  assert.equal(r.groups[0]?.name, '未分组');
  assert.equal(r.groups[0]?.channels[0]?.name, 'OK');
});

test('txt：`分组,#genre#` 两段式，组内按 url 去重', () => {
  const text = [
    '央视频道,#genre#',
    'CCTV-1,https://cdn.test/1.m3u8',
    'CCTV-1,https://cdn.test/1.m3u8',
    'CCTV-2,https://cdn.test/2.m3u8',
    '卫视频道,#genre#',
    '湖南卫视,https://cdn.test/hn.m3u8',
  ].join('\n');
  const r = parseLivePlaylist(`\uFEFF${text}`);
  assert.equal(r.format, 'txt');
  assert.equal(r.total, 3);
  assert.deepEqual(r.groups.map((g) => g.name), ['央视频道', '卫视频道']);
  assert.deepEqual(r.groups[0]?.channels.map((c) => c.name), ['CCTV-1', 'CCTV-2']);
});

test('txt：没有分组标记的通道落到「未分组」，无效行跳过', () => {
  const text = ['频道A,https://cdn.test/a.m3u8', '坏行没有地址', '频道B,not-a-url', '频道C,https://cdn.test/c.m3u8'].join('\n');
  const r = parseLivePlaylist(text);
  assert.equal(r.total, 2);
  assert.equal(r.groups[0]?.name, '未分组');
  assert.deepEqual(r.groups[0]?.channels.map((c) => c.name), ['频道A', '频道C']);
});

test('m3u：头部 x-tvg-url / url-tvg 带出 EPG 地址（`#914`）', () => {
  const x = parseLivePlaylist(
    [
      '#EXTM3U x-tvg-url="https://epg.test/pp.xml"',
      '#EXTINF:-1 group-title="央视",CCTV-1',
      'https://cdn.test/1.m3u8',
    ].join('\n'),
  );
  assert.equal(x.epg, 'https://epg.test/pp.xml');

  const legacy = parseLivePlaylist(
    [
      '#EXTM3U url-tvg="https://epg.test/a.xml,https://epg.test/b.xml"',
      '#EXTINF:-1,CCTV-1',
      'https://cdn.test/1.m3u8',
    ].join('\n'),
  );
  assert.equal(legacy.epg, 'https://epg.test/a.xml', '多地址取第一个 http(s)');

  const noEpg = parseLivePlaylist(['#EXTM3U', '#EXTINF:-1,CCTV-1', 'https://cdn.test/1.m3u8'].join('\n'));
  assert.equal(noEpg.epg, undefined, '头部没写 EPG 时不凭空生成');
});

test('txt：没有清单头 EPG（txt 清单格式本身不带）（`#914`）', () => {
  const r = parseLivePlaylist(['央视频道,#genre#', 'CCTV-1,https://cdn.test/1.m3u8'].join('\n'));
  assert.equal(r.format, 'txt');
  assert.equal(r.epg, undefined);
});

test('空清单不抛错', () => {
  const r = parseLivePlaylist('');
  assert.equal(r.total, 0);
  assert.deepEqual(r.groups, []);
});
