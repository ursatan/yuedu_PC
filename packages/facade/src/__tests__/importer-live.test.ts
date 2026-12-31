/**
 * `#920` 直播清单识别：整份 txt / m3u 必须优先判成 `live`，不能落进 maccms 文本清单。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { detectLivePlaylistText, parseImportText } from '../importer';

test('m3u：按内容识别为单个直播源，不产生站点行', () => {
  const text = [
    '#EXTM3U x-tvg-url="https://epg.test/a.gz"',
    '#EXTINF:-1 group-title="央视",CCTV-1',
    'https://cdn.test/cctv1.m3u8',
  ].join('\n');
  const r = parseImportText(text, { sourceLabel: '直播源1303.m3u' });
  assert.equal(r.format, 'live');
  assert.equal(r.live?.format, 'm3u');
  assert.equal(r.live?.name, '直播源1303.m3u');
  assert.equal(r.parsedTotal, 1, '整份清单只算一个直播源');
  assert.equal(r.rows.length, 0, '不能展开成站点行');
});

test('直播 txt：有 #genre# / #group# 时优先于所选 maccms', () => {
  const text = [
    '咪咕频道,#group#',
    '央视,#genre#',
    'CCTV1综合,http://113.98.11.46:3000/608807420',
    'CCTV2财经,http://113.98.11.46:3000/631780532',
  ].join('\n');
  const r = parseImportText(text, { format: 'maccms', sourceLabel: '直播源1320dgtv.txt' });
  assert.equal(r.format, 'live', '内容嗅探优先，别让 1200 条频道变成 1200 条 CMS 站源');
  assert.equal(r.live?.format, 'txt');
  assert.equal(r.format === 'live' ? r.rows.length : -1, 0);
});

test('无分组标记但地址是流媒体时仍判直播；CMS 文本清单保持 maccms', () => {
  assert.equal(
    detectLivePlaylistText(['CCTV1,https://cdn.test/1.m3u8', 'CCTV2,https://cdn.test/2.flv'].join('\n')),
    'txt',
  );
  assert.equal(
    detectLivePlaylistText(['甲站,https://a.test/api.php/provide/vod/', '乙站,https://b.test/api.php/provide/vod/'].join('\n')),
    null,
  );
  const cms = parseImportText('甲站,https://a.test/api.php/provide/vod/\n乙站,https://b.test/api.php/provide/vod/');
  assert.equal(cms.format, 'maccms');
  assert.equal(cms.rows.length, 2);
});
