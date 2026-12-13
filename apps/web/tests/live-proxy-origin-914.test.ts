/**
 * `#914` 直播/HLS 代理地址的 **同源** 回归锁。
 *
 * ## 缺陷背景（2026-12-01 用户实测直播「点频道 30s+ 未播放」）
 *
 * `#702` 为了让一页几十张慢封面不吃满同源 6 条连接，`imgSrc()` 在自检通过后会返回
 * **另一个 host 的绝对地址**（`127.0.0.1:3000` ↔ `localhost:3000`）。这对 `<img>`
 * 无害（图片跨源不要 CORS），但 `MediaPlayer` 用同一个函数给 **hls.js 的 XHR/fetch**
 * 取地址 —— 跨源请求必须带 `Access-Control-Allow-Origin`，而服务端只对白名单 origin
 * 回该头（`cors.ts`）⇒ 代理清单/分片会被自家 CORS 拦掉，直播永远起不来。
 *
 * 修法：媒体/XHR 场景传 `sameOrigin: true`（相对路径 = 同源）；图片仍走换 origin。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { imgSrc, setImageProxyOrigin } from '../src/utils/img';

test('#914 · 媒体代理（sameOrigin）必须是相对 /api/proxy，不吃图片换 origin', () => {
  setImageProxyOrigin('http://localhost:3000');
  try {
    const media = imgSrc('https://cdn.test/live/index.m3u8?x=1', { sameOrigin: true });
    assert.ok(media.startsWith('/api/proxy?'), '媒体代理地址必须同源（相对路径）');
    assert.ok(!media.includes('localhost:3000'), '不得带上图片专用 origin（跨源 XHR 会被 CORS 拦）');
    assert.match(
      media,
      /u=https%3A%2F%2Fcdn\.test%2Flive%2Findex\.m3u8%3Fx%3D1/,
      '原始地址必须完整编码进 u（含 query）',
    );
    // `lives[].ua` 仍要透传
    const withUa = imgSrc('https://cdn.test/a.m3u8', { sameOrigin: true, ua: 'okhttp/3.12.0' });
    assert.match(withUa, /ua=okhttp%2F3\.12\.0/);

    // 对照：<img> 场景（不传 sameOrigin）保持换 origin 的旧行为
    const image = imgSrc('https://cdn.test/cover.jpg');
    assert.ok(image.startsWith('http://localhost:3000/api/proxy?'), '图片仍应换 origin（#702 不回归）');
  } finally {
    setImageProxyOrigin('');
  }
});
