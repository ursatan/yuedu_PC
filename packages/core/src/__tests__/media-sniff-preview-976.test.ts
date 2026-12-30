/**
 * 用户 2026-12-06（Jable🔞）：嗅探到 **8 秒**的预览片段，正片（1 小时）在 `var hlsUrl`。
 * 这条页面同时含「侧栏相关视频的 `_preview.mp4`」与「正片 `.m3u8`」⇒ 必须让 HLS 排第一。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectMediaCandidates, isPreviewClip } from '../content/media-extract';

const PAGE = `
<div class="video"><video id="v" poster="p.jpg"></video></div>
<script>
  var hlsUrl = 'https://hfd12ac.test/pumpres/43/x/hls/UaJo/63830/63830.m3u8';
  var player = new Playerjs({file: hlsUrl});
</script>
<a href="/videos/22141/"><img src="https://spic1-66.h03a5bb.test/assets-cdn.h68a667.test/contents/videos_screenshots/22000/22141/22141_preview.mp4"></a>
<video src="https://spic1-66.h03a5bb.test/assets-cdn.h68a667.test/contents/videos_screenshots/0/208/208_preview.mp4"></video>
`;

test('isPreviewClip：识别常见的预览片段命名', () => {
  assert.equal(isPreviewClip('https://x/a/22141_preview.mp4'), true);
  assert.equal(isPreviewClip('https://x/preview/clip.mp4'), true);
  assert.equal(isPreviewClip('https://x/63830.m3u8'), false);
});

test('collectMediaCandidates：正片 m3u8 必须排在预览片段之前', () => {
  const out = collectMediaCandidates(PAGE);
  assert.ok(out.length >= 2, `候选应≥2，实际=${JSON.stringify(out)}`);
  assert.match(out[0]!, /\.m3u8$/, `第一条必须是正片 HLS，实际=${out[0]}`);
  assert.ok(out.slice(1).every((u) => isPreviewClip(u)), '其余应是预览（排后面）');
});

test('collectMediaCandidates：MacCMS 多集顺序不能被排序打乱', () => {
  const raw = `tplPlayUrl.innerHTML = \`第01集$https://cdn.x/1/index.m3u8#第02集$https://cdn.x/2/index.m3u8#第03集$https://cdn.x/3/index.m3u8\``;
  const out = collectMediaCandidates(raw);
  assert.equal(out.length, 3, JSON.stringify(out));
  assert.deepEqual(out.map((u) => u.split('/')[3]), ['1', '2', '3'], '集顺序必须保持');
});
