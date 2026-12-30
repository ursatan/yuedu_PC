/**
 * 回归锁：**封面缩略图**（R98 / D-14 拍板「引入图像依赖」后的落地）。
 *
 * 为什么是这一刀：R96/R97 的取证 —— 判决档首屏 1,188,794 B 里 **547,122 B（46%）是
 * `/api/proxy` 转发的封面原图**（单笔最大 203,780 B），而卡片只显示一两百 CSS px；
 * 上游不提供尺寸变体 ⇒ 只能服务端用 `sharp` 自己缩。
 *
 * 本文件锁三层：
 *   ① `parseCoverThumbWidth` 的边界（越界当没给，不 400）；
 *   ② `thumbCover` 的**拒绝理由**（动图 / 已够小的 webp / 非位图 / 压完不比原图小）——
 *      这些「返回 null 发原图」的分支比「能缩」更危险：写错就是漫画动图只剩第一帧；
 *   ③ 真 app 上跑 `/api/proxy?...&w=360`：`content-type` 变 webp、字节变小、
 *      第二次请求命中缓存（缓存 key 必须带宽度，否则缩略图与原图互相污染）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { COVER_THUMB_MAX_W, COVER_THUMB_MIN_W, parseCoverThumbWidth, thumbCover } from '../cover-thumb';
import { startServerApp, startUpstream } from './helpers/ctx';

test('R98 ① parseCoverThumbWidth：区间内收、越界/非数字一律 null', () => {
  assert.equal(parseCoverThumbWidth('360'), 360);
  assert.equal(parseCoverThumbWidth(360), 360);
  assert.equal(parseCoverThumbWidth(' 480 '), 480);
  assert.equal(parseCoverThumbWidth(String(COVER_THUMB_MIN_W)), COVER_THUMB_MIN_W);
  assert.equal(parseCoverThumbWidth(String(COVER_THUMB_MAX_W)), COVER_THUMB_MAX_W);
  assert.equal(parseCoverThumbWidth(String(COVER_THUMB_MIN_W - 1)), null, '太小 ⇒ 当没给（发原图）');
  assert.equal(parseCoverThumbWidth(String(COVER_THUMB_MAX_W + 1)), null, '太大 ⇒ 当没给');
  assert.equal(parseCoverThumbWidth(''), null);
  assert.equal(parseCoverThumbWidth(undefined), null);
  assert.equal(parseCoverThumbWidth('abc'), null);
  assert.equal(parseCoverThumbWidth('36.5'), null, '只认整数（UI 传的就是整数像素）');
  assert.equal(parseCoverThumbWidth('-360'), null);
});

test('R98 ② thumbCover：能缩的缩成 WebP；动图/非位图/已够小/压不动 一律 null', async () => {
  const jpeg = await sharp({ create: { width: 900, height: 1350, channels: 3, background: '#7799cc' } })
    .jpeg({ quality: 95 })
    .toBuffer();
  const thumb = await thumbCover(jpeg, 360, 'image/jpeg');
  assert.ok(thumb, '大 JPEG 必须缩');
  assert.equal(thumb.type, 'image/webp');
  const meta = await sharp(thumb.buf).metadata();
  assert.equal(meta.width, 360, '宽度按请求值');
  assert.equal(meta.height, 540, '等比：900×1350 → 360×540');
  assert.ok(thumb.buf.length < jpeg.length, `缩完必须更小：${thumb.buf.length} vs ${jpeg.length}`);

  // 原图比请求宽度还小 ⇒ **不放大**（`withoutEnlargement`）：转成 WebP 可以，但宽度保持不变
  const small = await sharp({ create: { width: 200, height: 300, channels: 3, background: '#123' } }).jpeg().toBuffer();
  const smallThumb = await thumbCover(small, 360, 'image/jpeg');
  if (smallThumb) {
    assert.equal((await sharp(smallThumb.buf).metadata()).width, 200, '小图不许被放大');
  }

  // 已是够小的 WebP ⇒ 不再转一次
  const smallWebp = await sharp(small).webp().toBuffer();
  // 注意：smallWebp 比 360 小 ⇒ 命中「已够小」分支
  assert.equal(await thumbCover(smallWebp, 360, 'image/webp'), null);

  // 动图（多帧）：只留首帧等于丢内容 ⇒ 必须原样
  const gif = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#abc' } })
    .gif()
    .toBuffer()
    .catch(() => null);
  if (gif) {
    const animated = await sharp(gif, { animated: true }).gif().toBuffer().catch(() => null);
    if (animated) assert.equal(await thumbCover(animated, 100, 'image/gif'), null, 'GIF 不缩');
  }

  // 非位图 / 坏字节 ⇒ 一律 null（fail-open，发原图）
  assert.equal(await thumbCover(jpeg, 360, 'image/svg+xml'), null, 'SVG 不栅格化');
  assert.equal(await thumbCover(jpeg, 360, 'text/html'), null);
  assert.equal(await thumbCover(Buffer.from('not an image'), 360, 'image/jpeg'), null, '坏字节不能让请求 502');
  assert.equal(await thumbCover(Buffer.alloc(0), 360, 'image/jpeg'), null);
});

test('R98 ④ 开关：`YUEDU_COVER_THUMB=0` ⇒ 带 `w` 也发原图（现场可随时退回，不必改代码）', async () => {
  const jpeg = await sharp({ create: { width: 900, height: 1350, channels: 3, background: '#884466' } })
    .jpeg({ quality: 95 })
    .toBuffer();
  const up = await startUpstream({ '/cover.jpg': { headers: { 'content-type': 'image/jpeg' }, body: jpeg } });
  const srv = await startServerApp();
  const prev = process.env.YUEDU_COVER_THUMB;
  try {
    const q = new URLSearchParams({ u: `${up.origin}/cover.jpg`, sid: 'r98-off', cover: '1', w: '360' });
    const url = `/api/proxy?${q.toString()}`;

    process.env.YUEDU_COVER_THUMB = '0';
    const off = await srv.app.inject({ method: 'GET', url });
    assert.equal(off.headers['content-type'], 'image/jpeg', '关掉后不许转码');
    assert.deepEqual(Buffer.from((off as unknown as { rawPayload: Buffer }).rawPayload), jpeg);

    process.env.YUEDU_COVER_THUMB = '1';
    const on = await srv.app.inject({ method: 'GET', url });
    assert.equal(on.headers['content-type'], 'image/webp', '开着时同一请求必须转码（缓存 key 也随开关不同）');
  } finally {
    if (prev === undefined) delete process.env.YUEDU_COVER_THUMB;
    else process.env.YUEDU_COVER_THUMB = prev;
    await srv.stop();
    await up.close();
  }
});

test('R98 ③ 真 app：`&w=360` 回 WebP 且变小；不带 w 一个字节不动；缓存 key 带宽度', async () => {
  const jpeg = await sharp({ create: { width: 900, height: 1350, channels: 3, background: '#5577aa' } })
    .jpeg({ quality: 95 })
    .toBuffer();
  const up = await startUpstream({
    '/cover.jpg': { headers: { 'content-type': 'image/jpeg' }, body: jpeg },
  });
  const srv = await startServerApp();
  try {
    const url = (w?: number): string => {
      const q = new URLSearchParams({ u: `${up.origin}/cover.jpg`, sid: 'r98-src', cover: '1' });
      if (w) q.set('w', String(w));
      return `/api/proxy?${q.toString()}`;
    };

    const thumbRes = await srv.app.inject({ method: 'GET', url: url(360) });
    assert.equal(thumbRes.statusCode, 200, String(thumbRes.body).slice(0, 200));
    assert.equal(thumbRes.headers['content-type'], 'image/webp', '缩略图统一 WebP');
    assert.equal(thumbRes.headers['x-yuedu-cover-thumb'], '360');
    const thumbBuf = Buffer.from((thumbRes as unknown as { rawPayload: Buffer }).rawPayload);
    assert.ok(thumbBuf.length < jpeg.length, `缩略图必须更小：${thumbBuf.length} vs ${jpeg.length}`);
    assert.equal((await sharp(thumbBuf).metadata()).width, 360);

    // 同一 URL 再来一次 ⇒ 命中缓存（缓存的是缩略图，不是原图）
    // ⚠️ 落盘是 `void cacheStore.put(...)`（写盘不挡回包）⇒ 这里轮询等它变成 hit，不是死等一个固定 sleep
    let again = await srv.app.inject({ method: 'GET', url: url(360) });
    for (let i = 0; i < 20 && again.headers['x-yuedu-cover-cache'] !== 'hit'; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      again = await srv.app.inject({ method: 'GET', url: url(360) });
    }
    assert.equal(again.headers['x-yuedu-cover-cache'], 'hit', '第二次必须吃缓存');
    assert.equal(again.headers['content-type'], 'image/webp');
    assert.deepEqual(Buffer.from((again as unknown as { rawPayload: Buffer }).rawPayload), thumbBuf);

    // 不带 w ⇒ 原始字节（缓存 key 不同：原图与缩略图不能互相污染）
    const plain = await srv.app.inject({ method: 'GET', url: url() });
    assert.equal(plain.headers['content-type'], 'image/jpeg');
    assert.equal(plain.headers['x-yuedu-cover-thumb'], undefined);
    assert.deepEqual(Buffer.from((plain as unknown as { rawPayload: Buffer }).rawPayload), jpeg, '不传 w 必须原样');
  } finally {
    await srv.stop();
    await up.close();
  }
});
