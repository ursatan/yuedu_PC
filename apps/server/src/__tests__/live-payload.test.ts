/**
 * `#931` 直播清单字节解码：gzip（魔数 1f 8b）+ GBK 兜底。
 *
 * 两个用户实测缺陷：
 *  · EPG `.gz` 与「gzip 压缩的直播清单」都必须先解压，否则二进制被当 UTF-8；
 *  · 中文老清单没有 charset 头时，严格 UTF-8 解码失败 → 必须按 GBK 再解，否则频道名全 `�`。
 */
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { test } from 'node:test';

import { decodeLivePayload, decodeLivePayloadBase64, decodeLiveText, gunzipIfNeeded, hasGzipMagic } from '../live-payload';
import { detectLivePlaylistKind, parseLivePlaylist } from '../live-playlist';

const M3U_UTF8 = [
  '#EXTM3U',
  '#EXTINF:-1 group-title="央视",CCTV-1',
  'https://cdn.test/1.m3u8',
].join('\n');

test('gzip 魔数：解压后仍是可解析的 m3u 清单', () => {
  const gz = new Uint8Array(gzipSync(Buffer.from(M3U_UTF8, 'utf8')));
  assert.equal(hasGzipMagic(gz), true);
  const text = decodeLivePayload(gz, 'application/gzip');
  assert.equal(text, M3U_UTF8);
  const p = parseLivePlaylist(text);
  assert.equal(p.format, 'm3u');
  assert.equal(p.total, 1);
  assert.equal(p.groups[0]?.channels[0]?.name, 'CCTV-1');
});

test('gzip：魔数不对时原样返回，不误判', () => {
  const plain = new TextEncoder().encode(M3U_UTF8);
  assert.equal(hasGzipMagic(plain), false);
  assert.equal(gunzipIfNeeded(plain), plain);
});

test('GBK：没有 charset 头时严格 UTF-8 失败，按 GBK 解出中文频道名', () => {
  const prefix = Buffer.from('#EXTM3U\n#EXTINF:-1,', 'ascii');
  const gbkName = Buffer.from([0xd1, 0xeb, 0xca, 0xd3]); // 「央视」
  const suffix = Buffer.from('\nhttps://cdn.test/1.m3u8\n', 'ascii');
  const buf = new Uint8Array(Buffer.concat([prefix, gbkName, suffix]));

  const text = decodeLiveText(buf, 'text/plain');
  assert.match(text, /#EXTM3U/);
  assert.match(text, /央视/, 'GBK 中文必须解对，不能是 �');
  assert.equal(parseLivePlaylist(text).groups[0]?.channels[0]?.name, '央视');
});

test('GBK：响应头显式 charset 时同样按声明解', () => {
  const buf = new Uint8Array(
    Buffer.concat([
      Buffer.from('#EXTM3U\n', 'ascii'),
      Buffer.from([0xd1, 0xeb, 0xca, 0xd3]),
      Buffer.from(',https://cdn.test/1.m3u8\n', 'ascii'),
    ]),
  );
  assert.match(decodeLiveText(buf, 'text/plain; charset=gbk'), /央视/);
});

test('`#931` XMLTV（含 gzip 解压后的 XML）被识别为 EPG，而不是直播清单', () => {
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<tv><channel id="c"><display-name>央视</display-name></channel></tv>';
  const gz = new Uint8Array(gzipSync(Buffer.from(xml, 'utf8')));
  const text = decodeLivePayload(gz, 'application/gzip');
  assert.equal(detectLivePlaylistKind(text), 'xmltv');
});

test('`#935` 本地文件 base64：GBK / gzip 与在线清单走同一解码口径', () => {
  const gbk = Buffer.concat([
    Buffer.from('#EXTM3U\n#EXTINF:-1,', 'ascii'),
    Buffer.from([0xd1, 0xeb, 0xca, 0xd3]), // 「央视」
    Buffer.from('\nhttps://cdn.test/1.m3u8\n', 'ascii'),
  ]);

  const plain = decodeLivePayloadBase64(gbk.toString('base64'));
  assert.match(plain, /央视/, '本地 GBK 文件不能解成 �');

  const gzB64 = gzipSync(gbk).toString('base64');
  const unzipped = decodeLivePayloadBase64(gzB64);
  assert.match(unzipped, /央视/, '本地 gzip 清单必须先解压再解 GBK');
  assert.equal(parseLivePlaylist(unzipped).groups[0]?.channels[0]?.name, '央视');
});
