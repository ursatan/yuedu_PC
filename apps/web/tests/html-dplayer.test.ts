/**
 * `#444` **DPlayer 垫片**的回归锁。
 *
 * ## 为什么需要它（真站取证，91 吃瓜）
 * 站点正文里的播放器是 `<div class="dplayer" data-config='{"video":{"url":"…m3u8…"}}'>`，
 * 由站点自己在**页面末尾**加载的 `player.js` 初始化；而我们只取 `ruleContent` 指定的正文区
 * ⇒ 那些 `<script src>` 不在正文里 ⇒ `.dplayer` 是**空盒**（用户：「正文有播放器代码，
 * 但正文没有渲染，看不懂视频位置」）。垫片就是把 `data-config` 翻译成一个真 `<video>`。
 *
 * 断言的是**注入与否的判据**（字符串级），不是 DOM 行为 —— 行为要真浏览器才跑得起来
 * （与 `html-res-bridge.test.ts` 同口径）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildHtmlDoc, buildDPlayerBridge } from '../src/utils/html-shell';

const OPTS = { origin: 'http://127.0.0.1:3000', sid: 's', hlsAssetUrl: '/assets/hls.min.js' };
const DP = '<div class="dplayer" data-config=\'{"video":{"url":"https://cdn.test/a.m3u8?auth=x","type":"hls"}}\'></div>';

test('壳 · 正文含 `.dplayer[data-config]` ⇒ 注入垫片与 hls.js', () => {
  const doc = buildHtmlDoc(DP, OPTS);
  assert.match(doc, /data-yuedu-dp/, '没有垫片 ⇒ `.dplayer` 保持空盒，用户看不到视频位置');
  assert.match(doc, /yuedu-dplayer-video/);
  assert.match(doc, /min-height:220px/, '即使还没加载也要有可见面积（「看不懂视频位置」的直接修法）');
  assert.match(doc, /hls\.min\.js/, 'config 的 url 是 m3u8 ⇒ 必须带 hls.js（Chromium 无原生 HLS）');
});

test('壳 · 普通正文不注入垫片、也不白拉 hls.js（对偶）', () => {
  const doc = buildHtmlDoc('<p>普通正文，没有播放器容器</p>', OPTS);
  assert.doesNotMatch(doc, /data-yuedu-dp/);
  assert.doesNotMatch(doc, /hls\.min\.js/);
});

test('壳 · dplayer 里是 mp4 ⇒ 注入垫片但不拉 hls.js', () => {
  const raw = '<div class="dplayer" data-config=\'{"video":{"url":"https://cdn.test/a.mp4","type":"normal"}}\'></div>';
  const doc = buildHtmlDoc(raw, OPTS);
  assert.match(doc, /data-yuedu-dp/);
  assert.doesNotMatch(doc, /hls\.min\.js/);
});

test('壳 · 引擎已下发的直链作为兜底注入（`data-config` 被吐坏时仍能放出来）', () => {
  const doc = buildHtmlDoc(DP, { ...OPTS, fallbackMediaUrl: 'https://cdn.test/fb.m3u8' });
  assert.match(doc, /fb\.m3u8/, '兜底地址必须进壳（站点播放器容器的 data-config 可能被引擎吐坏）');
});

test('壳 · 垫片桥自洽：不出现反引号与字面的 script 闭合标签（srcdoc 拼接纪律）', () => {
  const b = buildDPlayerBridge();
  assert.doesNotMatch(b, /`/, '反引号会截断拼接它的模板串');
  assert.doesNotMatch(b, /<\/script/i);
  // 幂等 + 让位于站点自己已渲染的播放器
  assert.match(b, /data-yuedu-dp/);
  assert.match(b, /firstElementChild/, '站点 DPlayer 已渲染（有子元素）时必须让位');
  // `#444` 兜底：引擎把 `data-config` 的双引号吐坏时，仍要从容器文本里刮出媒体直链
  assert.match(b, /JSON\.parse/, '首选仍是正经解析 config');
  assert.match(b, /m3u8\|mp4\|m4v\|flv\|webm\|mkv/, '属性坏掉时的刮取判据（媒体扩展名，与 core media-shape 同口径）');
  assert.match(b, /replace\(\/\\\\\\\/\/g/, 'JSON 的 `\\/` 转义要还原成 `/`');
});
