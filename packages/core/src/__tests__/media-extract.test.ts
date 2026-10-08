/**
 * `#346` 媒体直链提取（`content/media-extract.ts`）—— 下沉 core 的唯一实现。
 *
 * 这批断言锁的是**用户实测的两个真实形态**：
 *  ① 麻豆传媒（RSS，`type` 写成 0）：`ruleContent` 产出
 *     `<video src="https://…/index.m3u8" width="100%" controls></video>` ——
 *     必须能抽出 m3u8 直链；此前无一实现 ⇒ 黑屏播放器 0:00。
 *  ② 普通文本正文：**不得**被误判成媒体（防止同一分支把文章正文吞成「无内容」）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  collectMediaCandidates,
  inferPlayFormat,
  mediaFromRaw,
  toMedia,
  parseMediaCandidate,
  unescapeJsUrl,
  bodyUsesHls,
  bodyHasHlsLib,
  bodySelfPlaying,
} from '../content/media-extract';

const MADOU_HTML =
  '<style>iframe{\n\twidth:100%;\n\theight:auto;\n\t}</style>' +
  '<video src="https://m3u8.cdn202608.com/videos/202609/23/6ab3d17a91867c24a41b05b3/b2bd24/index.m3u8" width="100%" height="auto" controls></video>';

test('#346 麻豆形态：<video src="…m3u8"> 能抽出主候选', () => {
  const m = mediaFromRaw(MADOU_HTML, 'https://madoue.life/video/play/1-1-1.html');
  assert.ok(m, '必须产出 media（否则前端仍是黑屏播放器）');
  assert.equal(m!.url, 'https://m3u8.cdn202608.com/videos/202609/23/6ab3d17a91867c24a41b05b3/b2bd24/index.m3u8');
  assert.equal(m!.format, 'm3u8', 'format 必须是 m3u8（播放器据此选 hls.js 内核）');
});

test('#346 裸 m3u8 直链（无标签）也能抽出', () => {
  const m = mediaFromRaw('https://cdn.test/a/b/index.m3u8', 'https://x.test/p/1.html');
  assert.equal(m?.url, 'https://cdn.test/a/b/index.m3u8');
});

test('#346 相对路径按 base 补全为绝对地址', () => {
  const m = mediaFromRaw('<video src="/hls/main.m3u8"></video>', 'https://x.test/play/1.html');
  assert.equal(m?.url, 'https://x.test/hls/main.m3u8');
});

test('#346 query 里带 .m3u8 的代理直链（pathname 无扩展名）仍判 m3u8', () => {
  const u = 'https://mdcmai4.xyz/api/v1/m3u8/proxy?path=%2Fv%2Fx.m3u8';
  assert.equal(inferPlayFormat(u), 'm3u8', 'pathname 判不出时必须回看整串（真实形态）');
});

test('#346 普通文本正文**不得**被当成媒体（防回归）', () => {
  const text = '这是一篇普通文章。\n\n第二段：参考 https://example.com/about 了解更多。';
  assert.equal(mediaFromRaw(text, 'https://x.test/a/1.html'), undefined);
});

test('#346 只有 <img> 的图集正文不误判为媒体', () => {
  const html = '<p>图集</p><img src="https://img.test/a.jpg"><img src="https://img.test/b.jpg">';
  assert.equal(mediaFromRaw(html, 'https://x.test/a/1.html'), undefined);
});

test('#346 播放器 JSON 键 + 反向转义（https:\\/\\/）', () => {
  const raw = 'var player={"url_next":"https:\\/\\/cdn.test\\/v\\/a.m3u8"};';
  const cands = collectMediaCandidates(raw);
  assert.ok(cands.includes('https://cdn.test/v/a.m3u8'), `反向转义后应命中，实得 ${JSON.stringify(cands)}`);
});

test('#346 toMedia 备选去重且不含主候选', () => {
  const m = toMedia('https://a.test/x.m3u8', 'https://a.test/', ['https://a.test/x.m3u8', 'https://b.test/y.mp4']);
  assert.equal(m?.url, 'https://a.test/x.m3u8');
  assert.deepEqual(m?.alternatives, ['https://b.test/y.mp4']);
});

test('#346 parseMediaCandidate 解析 ,{options} 的 headers', () => {
  const p = parseMediaCandidate('https://a.test/x.m3u8,{"headers":{"Referer":"https://a.test/"}}');
  assert.equal(p.url, 'https://a.test/x.m3u8');
  assert.equal(p.headers?.['Referer'], 'https://a.test/');
});

test('#346 unescapeJsUrl 处理 \\u0026 与 \\/', () => {
  assert.equal(unescapeJsUrl('https:\\/\\/a.test\\/x?y\\u0026z=1'), 'https://a.test/x?y&z=1');
});

// ===================== `#352` 嗅探门控判据（bodyUsesHls / bodySelfPlaying） =====================

test('#352 bodyUsesHls：真调用 Hls API 才算，只提 m3u8 字样不算', () => {
  assert.equal(bodyUsesHls('<script>var hls=new Hls();hls.loadSource(u);</script>'), true);
  assert.equal(bodyUsesHls('<script>if(Hls.isSupported()){…}</script>'), true);
  assert.equal(bodyUsesHls('<video src="https://a.test/x.m3u8"></video>'), false, '麻豆形态：只有直链没有播放器');
  assert.equal(bodyUsesHls('https://jx.test/m3u8/?url=x'), false, 'URL 里的 m3u8 字样不等于调用 Hls API');
});

test('#352 bodyHasHlsLib：自带 <script src=…hls…> 才算', () => {
  assert.equal(bodyHasHlsLib('<script src="https://a.test/hls.min.js"></script>'), true);
  assert.equal(bodyHasHlsLib('<script>new Hls()</script>'), false);
});

test('#352 bodySelfPlaying：hls.js 播放器页与内嵌 iframe 播放页都不嗅探', () => {
  // 影视聚合(资源站)形态：整页 hls.js 播放器
  assert.equal(bodySelfPlaying('<script>hls.loadSource(u)</script>'), true);
  // AGE动漫形态：托管播放页 iframe（路径里带 /m3u8/，旧实现误当直链）
  assert.equal(bodySelfPlaying('<iframe src="https://jx.ejtsyc.com:8443/m3u8/?url=x"></iframe>'), true);
  // 麻豆形态：<video src=m3u8>，没有自带播放通路 ⇒ 需要嗅探
  assert.equal(bodySelfPlaying('<video src="https://a.test/x.m3u8" controls></video>'), false);
  assert.equal(bodySelfPlaying('<p>纯文本</p>'), false);
});
