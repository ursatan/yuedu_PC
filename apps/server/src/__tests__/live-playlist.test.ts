/**
 * `#914` 直播清单解析：m3u / txt 两套格式 + 分组 + 相对地址 + 去重。
 *
 * 锁这些点是因为它们都来自真实清单的形态差异，任何一条判错都会让
 * 用户看到「频道为空 / 分组全挤在一起 / 同名频道重复几十遍」。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { detectLivePlaylistKind, liveChannelNameKey, mergeLivePlaylist, parseLivePlaylist } from '../live-playlist';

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
  assert.equal(r.skipped, 1, '被跳过的非 http 线路要计数，导入后如实提示用户');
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

test('JSON：数组形态 `name + channel[]`，`urls[]` 保留多线路（首条兼容 url）', () => {
  const text = JSON.stringify([
    {
      name: '央视',
      channel: [
        {
          name: 'CCTV-1',
          urls: ['https://cdn.test/1a.m3u8', 'https://cdn.test/1b.m3u8'],
          logo: 'https://img.test/1.png',
          tvgId: 'cctv1',
          tvgName: 'CCTV1',
        },
        { name: 'CCTV-2', url: 'https://cdn.test/2.m3u8' },
      ],
    },
  ]);
  const r = parseLivePlaylist(text, 'https://cdn.test/list/live.json');
  assert.equal(r.format, 'json', 'JSON 源 type 可能仍写 0，必须按内容识别');
  assert.equal(r.total, 2);
  assert.equal(r.groups[0]?.name, '央视');
  const cctv1 = r.groups[0]?.channels[0];
  assert.equal(cctv1?.name, 'CCTV-1');
  assert.equal(cctv1?.url, 'https://cdn.test/1a.m3u8', '单 url 字段兼容为第一条线路');
  assert.deepEqual(cctv1?.urls, ['https://cdn.test/1a.m3u8', 'https://cdn.test/1b.m3u8']);
  assert.equal(cctv1?.logo, 'https://img.test/1.png');
  assert.equal(cctv1?.tvgId, 'cctv1');
  assert.equal(cctv1?.tvgName, 'CCTV1');
  assert.equal(r.groups[0]?.channels[1]?.urls, undefined, '只有一条地址时不重复存 urls');
});

test('JSON：对象形态 `group + channels[]`，相对地址按清单地址补全', () => {
  const r = parseLivePlaylist(
    JSON.stringify({
      group: '卫视',
      channels: [{ name: '湖南卫视', urls: ['seg/hn.m3u8'], logo: 'https://img.test/hn.png' }],
    }),
    'https://cdn.test/list/live.json',
  );
  assert.equal(r.format, 'json');
  assert.equal(r.groups[0]?.name, '卫视');
  assert.equal(r.groups[0]?.channels[0]?.url, 'https://cdn.test/list/seg/hn.m3u8');
  assert.equal(r.groups[0]?.channels[0]?.logo, 'https://img.test/hn.png');
});

test('JSON：`groups` / `lives` 包装形态都认', () => {
  const groups = parseLivePlaylist(
    JSON.stringify({
      groups: [{ name: '央视', channel: [{ name: 'CCTV-1', urls: ['https://cdn.test/1.m3u8'] }] }],
    }),
  );
  assert.equal(groups.format, 'json');
  assert.equal(groups.total, 1);
  assert.equal(groups.groups[0]?.name, '央视');

  const lives = parseLivePlaylist(
    JSON.stringify({
      lives: [{ group: '地方', channels: [{ name: '北京卫视', urls: ['https://cdn.test/bj.m3u8'] }] }],
    }),
  );
  assert.equal(lives.format, 'json');
  assert.equal(lives.total, 1);
  assert.equal(lives.groups[0]?.name, '地方');
  assert.equal(lives.groups[0]?.channels[0]?.name, '北京卫视');
});

test('JSON：包装数组里直接放频道时落到「未分组」；非 http(s) 线路丢弃', () => {
  const r = parseLivePlaylist(
    JSON.stringify({
      lives: [
        { name: 'CCTV-1', urls: ['rtmp://live.test/x', 'https://cdn.test/1.m3u8', 'https://cdn.test/1b.m3u8'] },
        { name: '坏频道', urls: ['rtmp://live.test/y'] },
      ],
    }),
  );
  assert.equal(r.format, 'json');
  assert.equal(r.total, 1, 'rtmp 放不了，收进来只会是死频道');
  assert.equal(r.groups[0]?.name, '未分组');
  assert.deepEqual(r.groups[0]?.channels[0]?.urls, ['https://cdn.test/1.m3u8', 'https://cdn.test/1b.m3u8']);
});

test('JSON：`channel` 写成对象也兼容；无 name 时用 tvgName', () => {
  const r = parseLivePlaylist(
    JSON.stringify({
      group: '央视',
      channel: { tvgName: 'CCTV-1', urls: ['https://cdn.test/1.m3u8'], 'tvg-id': 'cctv1' },
    }),
  );
  assert.equal(r.format, 'json');
  assert.equal(r.groups[0]?.channels[0]?.name, 'CCTV-1');
  assert.equal(r.groups[0]?.channels[0]?.tvgId, 'cctv1');
});

test('JSON：格式损坏时按空 JSON 清单返回，不误当 txt', () => {
  const r = parseLivePlaylist('{"groups": [');
  assert.equal(r.format, 'json');
  assert.equal(r.total, 0);
});

test('m3u：catchup / catchup-source / catchup-days / timeshift 带出回看信息', () => {
  const text = [
    '#EXTM3U',
    '#EXTINF:-1 group-title="央视" catchup="append" catchup-days="7" catchup-source="https://cdn.test/t/{utc}/{utcend}.m3u8",CCTV-1',
    'https://cdn.test/1.m3u8',
    '#EXTINF:-1 group-title="央视" timeshift="2",CCTV-2',
    'https://cdn.test/2.m3u8',
    '#EXTINF:-1 group-title="央视",CCTV-3',
    'https://cdn.test/3.m3u8',
  ].join('\n');
  const r = parseLivePlaylist(text);
  const [cctv1, cctv2, cctv3] = r.groups[0]!.channels;
  assert.deepEqual(cctv1?.catchup, {
    type: 'append',
    source: 'https://cdn.test/t/{utc}/{utcend}.m3u8',
    days: 7,
  });
  assert.deepEqual(cctv2?.catchup, { type: 'append', days: 2 }, '只有 timeshift 也视为可回看');
  assert.equal(cctv3?.catchup, undefined, '没有回看字段就不生成入口');
});

test('m3u：catchup-correction 允许 0/负数；catchup-days 优先于 timeshift', () => {
  const r = parseLivePlaylist(
    [
      '#EXTM3U',
      '#EXTINF:-1 catchup="shift" catchup-days="3" timeshift="9" catchup-correction="-60",CCTV-1',
      'https://cdn.test/1.m3u8',
    ].join('\n'),
  );
  assert.deepEqual(r.groups[0]?.channels[0]?.catchup, { type: 'shift', days: 3, correction: -60 });
});

test('JSON：catchup 字符串 / 对象与平铺 timeshift 三种写法', () => {
  const r = parseLivePlaylist(
    JSON.stringify({
      group: '央视',
      channel: [
        {
          name: 'CCTV-1',
          urls: ['https://cdn.test/1.m3u8'],
          catchup: { type: 'append', source: 'https://cdn.test/c/{utc}', days: 5 },
        },
        { name: 'CCTV-2', urls: ['https://cdn.test/2.m3u8'], catchup: 'default' },
        { name: 'CCTV-3', urls: ['https://cdn.test/3.m3u8'], timeshift: 3 },
        { name: 'CCTV-4', urls: ['https://cdn.test/4.m3u8'], catchupSource: 'https://cdn.test/{start}' },
      ],
    }),
  );
  const [c1, c2, c3, c4] = r.groups[0]!.channels;
  assert.deepEqual(c1?.catchup, { type: 'append', source: 'https://cdn.test/c/{utc}', days: 5 });
  assert.deepEqual(c2?.catchup, { type: 'default' });
  assert.deepEqual(c3?.catchup, { type: 'append', days: 3 });
  assert.deepEqual(c4?.catchup, { type: 'append', source: 'https://cdn.test/{start}' });
});

test('txt：两段式不带任何回看字段（前端据此隐藏入口）', () => {
  const r = parseLivePlaylist(['央视频道,#genre#', 'CCTV-1,https://cdn.test/1.m3u8'].join('\n'));
  assert.equal(r.groups[0]?.channels[0]?.catchup, undefined);
});

test('归并：同组同名合并为多线路，地址去重保序，显示名/台标取首条非空', () => {
  const text = [
    '#EXTM3U',
    '#EXTINF:-1 group-title="📺央视频道",CCTV-1',
    'https://cdn.test/1a.m3u8',
    '#EXTINF:-1 group-title="📺央视频道" tvg-logo="https://img.test/cctv1.png",ＣＣＴＶ－１',
    'https://cdn.test/1b.m3u8',
    '#EXTINF:-1 group-title="📺央视频道",cctv-1',
    'https://cdn.test/1c.m3u8',
    '#EXTINF:-1 group-title="📺央视频道",CCTV-2',
    'https://cdn.test/2.m3u8',
    '#EXTINF:-1 group-title="卫视",CCTV-1',
    'https://cdn.test/hn.m3u8',
  ].join('\n');
  const raw = parseLivePlaylist(text);
  assert.equal(raw.total, 5, '解析层保持原始条目，缓存/关闭归并时都用它');
  assert.equal(raw.groups[0]?.channels.length, 4);

  const merged = mergeLivePlaylist(raw);
  assert.equal(merged.total, 3);
  assert.equal(raw.groups[0]?.channels.length, 4, '归并不修改原始清单');

  const cctv1 = merged.groups[0]?.channels[0];
  assert.equal(cctv1?.name, 'CCTV-1', '显示名保留第一条原始写法');
  assert.equal(cctv1?.url, 'https://cdn.test/1a.m3u8', '主线路 = 第一条地址');
  assert.deepEqual(
    cctv1?.urls,
    ['https://cdn.test/1a.m3u8', 'https://cdn.test/1b.m3u8', 'https://cdn.test/1c.m3u8'],
    '线路按清单原顺序收集',
  );
  assert.equal(cctv1?.logo, 'https://img.test/cctv1.png', '台标取第一条非空');
  assert.deepEqual(merged.groups[0]?.channels.map((c) => c.name), ['CCTV-1', 'CCTV-2'], '组内保留首次出现顺序');
  assert.equal(merged.groups[1]?.name, '卫视');
  assert.equal(merged.groups[1]?.channels[0]?.urls, undefined, '跨分组不合并，单线路不写 urls');
});

test('归并：JSON 已有 urls[] 时按原顺序拼接并跨条目去重', () => {
  const raw = parseLivePlaylist(
    JSON.stringify({
      group: '央视',
      channels: [
        { name: 'CCTV-1', urls: ['https://cdn.test/a.m3u8', 'https://cdn.test/b.m3u8'] },
        { name: 'CCTV-1', urls: ['https://cdn.test/b.m3u8', 'https://cdn.test/c.m3u8'], logo: 'https://img.test/1.png' },
        { name: 'CCTV-1', url: 'https://cdn.test/a.m3u8' },
      ],
    }),
  );
  const merged = mergeLivePlaylist(raw);
  const cctv1 = merged.groups[0]?.channels[0];
  assert.equal(merged.groups[0]?.channels.length, 1);
  assert.deepEqual(cctv1?.urls, [
    'https://cdn.test/a.m3u8',
    'https://cdn.test/b.m3u8',
    'https://cdn.test/c.m3u8',
  ]);
  assert.equal(cctv1?.url, 'https://cdn.test/a.m3u8');
  assert.equal(cctv1?.logo, 'https://img.test/1.png');
});

test('归并：名称归一仅抹平空白/全半角/大小写，不改动其他字符', () => {
  assert.equal(liveChannelNameKey('ＣＣＴＶ－１'), liveChannelNameKey('cctv-1'));
  assert.equal(liveChannelNameKey(' CCTV-1 '), liveChannelNameKey('CCTV - 1'));
  assert.notEqual(liveChannelNameKey('CCTV-1'), liveChannelNameKey('CCTV-1综合'), '不同名称不合并');
});

test('`#931` 内容嗅探：XMLTV / 网页必须先被拒绝，不能当 txt 凑出乱码频道', () => {
  const epg = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<tv generator-info-name="Tak">',
    '  <channel id="cctv1"><display-name>央视</display-name></channel>',
    '  <programme start="20261201120000 +0800" channel="cctv1"><title>新闻</title></programme>',
    '</tv>',
  ].join('\n');
  assert.equal(detectLivePlaylistKind(epg), 'xmltv');
  assert.equal(detectLivePlaylistKind('<!DOCTYPE tv SYSTEM "xmltv.dtd"><tv />'), 'xmltv');
  assert.equal(detectLivePlaylistKind('<!DOCTYPE html><html><body>404</body></html>'), 'html');
  assert.equal(detectLivePlaylistKind('{"groups":[{"name":"央视","channel":[]}]}'), 'json');
  assert.equal(detectLivePlaylistKind('#EXTM3U\n#EXTINF:-1,CCTV-1\nhttps://x/1.m3u8'), 'm3u');
  assert.equal(detectLivePlaylistKind('央视频道,#genre#\nCCTV-1,https://x/1.m3u8'), 'txt');
  assert.equal(detectLivePlaylistKind('随便一段没有频道结构的文字'), 'unknown');
});

test('`#932` m3u 频道级 http-user-agent 带出并在归并时补齐', () => {
  const raw = parseLivePlaylist(
    [
      '#EXTM3U',
      '#EXTINF:-1 group-title="APTV专享" http-user-agent="iPhone" catchup="append" catchup-source="?playseek=${(b)yyyyMMddHHmmss}-${(e)yyyyMMddHHmmss}",凤凰中文台',
      'http://101.35.240.114:88/phenix.php?id=fhzw',
      '#EXTINF:-1 group-title="APTV专享",凤凰中文台',
      'http://101.35.240.114:88/live.php?id=fhzw2',
      '#EXTINF:-1 group-title="APTV专享",凤凰资讯台',
      'http://101.35.240.114:88/phenix.php?id=fhzx',
    ].join('\n'),
  );
  assert.equal(raw.groups[0]?.channels[0]?.ua, 'iPhone', '回看地址按频道 UA 校验，不能丢');
  assert.equal(raw.groups[0]?.channels[2]?.ua, undefined);

  const merged = mergeLivePlaylist(raw);
  const zh = merged.groups[0]?.channels[0];
  assert.equal(merged.groups[0]?.channels.length, 2);
  assert.equal(zh?.ua, 'iPhone', '合并后保留首条非空 UA');
  assert.deepEqual(zh?.urls, ['http://101.35.240.114:88/phenix.php?id=fhzw', 'http://101.35.240.114:88/live.php?id=fhzw2']);
});

test('`#932` JSON 频道的 ua / httpUserAgent 也带出', () => {
  const r = parseLivePlaylist(
    JSON.stringify({
      group: 'APTV专享',
      channels: [
        { name: '凤凰中文台', urls: ['http://cdn.test/fhzw.m3u8'], 'http-user-agent': 'iPhone' },
        { name: '凤凰资讯台', urls: ['http://cdn.test/fhzx.m3u8'], httpUserAgent: 'AptvPlayer-UA' },
      ],
    }),
  );
  assert.equal(r.groups[0]?.channels[0]?.ua, 'iPhone');
  assert.equal(r.groups[0]?.channels[1]?.ua, 'AptvPlayer-UA');
});

test('`#931` 真实形态：90% 是 rtsp 的 m3u 只留 http 并给出跳过数', () => {
  const text = [
    '#EXTM3U x-tvg-url="https://epg.test/t.xml.gz"',
    '#EXTINF:-1 group-title="CCTV",CCTV1',
    'rtsp://182.139.234.40/PLTV/1/2/3.smil',
    '#EXTINF:-1 group-title="CCTV",CCTV2',
    'rtsp://182.139.234.40/PLTV/4/5/6.smil',
    '#EXTINF:-1 group-title="CCTV",CCTV3',
    'http://192.168.100.1:4022/udp/239.94.0.122:5140',
  ].join('\n');
  const r = parseLivePlaylist(text);
  assert.equal(r.total, 1);
  assert.equal(r.skipped, 2);
  assert.equal(r.groups[0]?.channels[0]?.name, 'CCTV3');
});
