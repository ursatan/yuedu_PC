/**
 * HLS 播放列表重写的回归锁（2026-09-25）。
 *
 * ## 为什么必须有
 * 播放列表里可能是**相对地址**，而 hls.js 是相对「它拿到的播放列表 URL」解析的。
 * 播放列表一旦经 `/api/proxy`（**CORS 决定它必须经**：实测直连 `Failed to fetch`），
 * 相对地址就会被解析成 `/api/proxy?u=…/seg1.ts` 这种垃圾地址 ⇒ 整条流放不出来，
 * 而错误信息只显示 `no supported source`，完全指不到原因。
 *
 * 所以代理在回传前把相对地址补成绝对。这里锁住四类行：
 *   ① 裸地址行（分片 / 子播放列表）  ② `#EXT-X-KEY` 的 `URI="…"`（AES-128 密钥）
 *   ③ `#EXT-X-MAP` 的 `URI="…"`（初始化段）  ④ 已是绝对的地址**不得被改动**
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { startServerApp, startUpstream } from './helpers/ctx';
import {
  hlsPlaylistBase,
  hlsPlaylistCacheControl,
  isHlsPlaylist,
  isShortLivedUrl,
  looksLikeHlsBody,
  rewriteHlsPlaylist,
} from '../hls';

const BASE = 'https://mdcmai4.test/api/v1/m3u8/proxy?path=jpg%2F2026%2Fx.m3u8';

test('① 裸地址行：相对分片补成绝对（否则会被解析到代理路径下）', () => {
  const out = rewriteHlsPlaylist('#EXTM3U\nseg1.ts\n', 'https://cdn.test/hls/main.m3u8');
  assert.match(out, /https:\/\/cdn\.test\/hls\/seg1\.ts/, '相对分片必须补成绝对上游地址');
});

test('② #EXT-X-KEY 的 URI 必须补成绝对（AES-128 密钥在另一个域名上）', () => {
  const src = '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="enc/key",IV=0x00\n';
  const out = rewriteHlsPlaylist(src, BASE);
  assert.match(out, /URI="https:\/\/mdcmai4\.test\/api\/v1\/m3u8\/enc\/key"/, 'key 的相对 URI 必须补基址');
  assert.match(out, /IV=0x00/, '同一行其它参数必须原样保留');
});

test('② 绝对 URI 不得被改写（幂等）', () => {
  const src = '#EXT-X-KEY:METHOD=AES-128,URI="https://gwbe.test/enc/key"\n';
  assert.equal(rewriteHlsPlaylist(src, BASE), src, '已是绝对的地址原样保留');
});

test('③ 子播放列表（master m3u8 指向子列表）同样补基址', () => {
  const src = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\n720p/index.m3u8\n';
  const out = rewriteHlsPlaylist(src, 'https://cdn.test/master.m3u8');
  assert.match(out, /https:\/\/cdn\.test\/720p\/index\.m3u8/);
});

test('多域名混合（本仓真实形态）：绝对分片保留、相对 key 补基址', () => {
  const src = [
    '#EXTM3U',
    '#EXT-X-KEY:METHOD=AES-128,URI="/api/resource-pool/m3u8/enc/key"',
    '#EXTINF:4.1,',
    'https://acfan.test/x/seg0.ts?auth_key=1',
  ].join('\n');
  const out = rewriteHlsPlaylist(src, BASE);
  assert.match(out, /URI="https:\/\/mdcmai4\.test\/api\/resource-pool\/m3u8\/enc\/key"/);
  assert.match(out, /https:\/\/acfan\.test\/x\/seg0\.ts\?auth_key=1/);
  assert.ok(!out.includes(`${BASE}/https`), '不得把绝对地址二次拼接（会产生畸形 URL）');
});

test('识别：pathname 里没有 m3u8、只有 query 带（麻豆形态）也要认出', () => {
  assert.equal(isHlsPlaylist('application/octet-stream', 'https://mdcmai4.test/api/v1/m3u8/proxy?path=x.m3u8'), true);
  assert.equal(isHlsPlaylist('application/vnd.apple.mpegurl', 'https://x.test/whatever'), true);
  assert.equal(isHlsPlaylist('image/png', 'https://x.test/a.png'), false);
});

/**
 * `#432` 实体判据：URL 含 `.m3u8` **不等于**实体是播放列表。
 *
 * 91视频（2026-10-13 实测）：正文页里播放器 iframe 的地址是
 * `…/t2player.html?url=https://…/xxx.m3u8` —— `isHlsPlaylist` 粗筛命中，旧实现把
 * 这个 **HTML 页**逐行当分片地址改写（`https://host/%3Chtml%3E…`）并以
 * `application/vnd.apple.mpegurl` 回传 ⇒ hls.js `manifestParsingError`。
 * 现在重写前必须过 `looksLikeHlsBody`，不通过就原样回传（type 也不改）。
 */
test('实体判据：真清单通过（含 BOM/前导空行），HTML 播放器页不通过', () => {
  assert.equal(looksLikeHlsBody('#EXTM3U\n#EXTINF:4.1,\nseg0.ts\n'), true);
  assert.equal(looksLikeHlsBody('\uFEFF\n\n#EXTM3U\n'), true, 'BOM + 前导空行也算');
  assert.equal(looksLikeHlsBody('<!doctype html><html><head><title>t2player</title>'), false);
  assert.equal(looksLikeHlsBody('  \n<html>'), false);
  assert.equal(looksLikeHlsBody(''), false);
});

/**
 * `#914` **直播重定向的基址缺陷锁**（2026-12-01 用户实测「点频道 30s+ 未播放」）。
 *
 * migu 直播频道：`gslbmgsplive…/index.m3u8` **302** → `hlsztemgsplive…:8080/…/index.m3u8`，
 * 响应体里子清单是相对地址 `01.m3u8?…`。旧接线用**请求 URL** 当基址 ⇒ 子清单指回 gslb 主机，
 * 那台机器回非标准 `HTTP 661` + 空 body（实测）⇒ hls.js 永远拿不到子清单。
 * 修法：基址必须用 `res.url`（跟随重定向后的最终 URL）。
 */
test('#914 直播重定向：基址用最终 URL，相对子清单不得指回 302 前的 gslb 主机', () => {
  const requested = 'http://gslbmgsplive.miguvideo.com/wd_r2/cctv/cctv1hd/1200/index.m3u8?x=1';
  const finalUrl = 'http://hlsztemgsplive.miguvideo.com:8080/wd_r2/cctv/cctv1hd/1200/index.m3u8?x=1';
  const body = '#EXTM3U\n#EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=2084544\n01.m3u8?x=1&encrypt=a\n';

  assert.equal(hlsPlaylistBase(finalUrl, requested), finalUrl, '有最终 URL 时必须用它');
  assert.equal(hlsPlaylistBase(undefined, requested), requested, '缺最终 URL（旧 core）回退请求 URL');
  assert.equal(hlsPlaylistBase('not-a-url', requested), requested, '非法最终 URL 同样回退');

  const out = rewriteHlsPlaylist(body, hlsPlaylistBase(finalUrl, requested));
  assert.ok(
    out.includes('http://hlsztemgsplive.miguvideo.com:8080/wd_r2/cctv/cctv1hd/1200/01.m3u8?x=1&encrypt=a'),
    '相对子清单必须补成最终 CDN 主机上的绝对地址',
  );
  assert.ok(!out.includes('gslbmgsplive'), '不得指回 302 前的 gslb 主机（该主机对子清单回 661 空响应）');
});

/**
 * `#914` **直播清单缓存锁**（2026-12-02 用户实测「直播播十几~三十秒停住」）。
 *
 * migu 直播媒体清单是滑动窗口（实测 4×6s=24s / 10×10s=100s），上游 `max-age=1`。
 * `/api/proxy` 此前一律回 `public, max-age=3600` ⇒ hls.js 刷新清单时命中的是同一份
 * 缓存窗口 ⇒ `MEDIA-SEQUENCE` 不前进，窗口播完即停。播放列表必须 `no-store`；
 * 分片/图片等仍可长缓存（否则会显著放大流量）。
 */
test('#914 播放列表必须 no-store；分片/图片保持长缓存', () => {
  assert.equal(hlsPlaylistCacheControl(true), 'no-store');
  assert.equal(hlsPlaylistCacheControl(false), 'public, max-age=3600');
});

/**
 * `#928` 短时效鉴权地址不缓存：即便是清单，签名过期后也不该复用旧字节。
 */
test('#928 短时效鉴权地址：no-store；普通地址仍长缓存', () => {
  assert.equal(isShortLivedUrl('http://x.test/live.m3u8?auth=test20251009'), true);
  assert.equal(isShortLivedUrl('http://x.test/live.m3u8?jsbt=1&jsbk=2'), true);
  assert.equal(isShortLivedUrl('http://x.test/live.m3u8?timestamp=1&encrypt=abc'), true);
  assert.equal(isShortLivedUrl('http://x.test/live.m3u8?t=1&k=2'), false, '过短键名不得误判');
  assert.equal(isShortLivedUrl('http://x.test/a.ts'), false);
  assert.equal(hlsPlaylistCacheControl(false, 'http://x.test/live.m3u8?token=abc'), 'no-store');
  assert.equal(hlsPlaylistCacheControl(true, 'http://x.test/live.m3u8'), 'no-store');
});

test('#914 接线（行为）：/api/proxy 的 cache-control 按「是否播放列表」分流', async () => {
  // R40：原静态锁是 `readFileSync('src/routes/proxy/get.ts')` + 正则（R41 拆 app.ts 时会假红），
  // 改成「起 app → 打真请求 → 看回包头」，判据仍是「播放列表 no-store / 分片长缓存」。
  const up = await startUpstream({
    '/live.m3u8': {
      headers: { 'content-type': 'application/vnd.apple.mpegurl' },
      body: '#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:1.0,\nseg1.ts\n',
    },
    '/seg1.ts': { headers: { 'content-type': 'video/mp2t' }, body: 'TS-BYTES' },
  });
  const srv = await startServerApp();
  try {
    const playlist = await srv.app.inject({
      method: 'GET',
      url: `/api/proxy?u=${encodeURIComponent(`${up.origin}/live.m3u8`)}`,
    });
    assert.equal(playlist.statusCode, 200, `播放列表应正常回传：${playlist.body.slice(0, 200)}`);
    assert.match(
      String(playlist.headers['cache-control'] ?? ''),
      /no-store/,
      '播放列表必须 no-store（否则清单被缓存后整条流卡在旧地址上）',
    );
    assert.match(playlist.body, /http:\/\/127\.0\.0\.1:\d+\/seg1\.ts/, '相对分片仍要补成绝对地址');

    const segment = await srv.app.inject({
      method: 'GET',
      url: `/api/proxy?u=${encodeURIComponent(`${up.origin}/seg1.ts`)}`,
    });
    assert.equal(segment.statusCode, 200);
    assert.match(
      String(segment.headers['cache-control'] ?? ''),
      /max-age=3600/,
      '分片是长缓存对象，不得跟着播放列表一起 no-store（那会显著放大流量）',
    );
  } finally {
    await srv.stop();
    await up.close();
  }
});
