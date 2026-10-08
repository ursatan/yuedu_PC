/**
 * `#352` 正文媒体形态判据 —— **纯字符串谓词、零依赖**（不 import 任何 node / DOM 模块）。
 *
 * 为什么独立成叶子模块：两个调用方的运行环境天差地别 ——
 *  · 服务端引擎（engine-rss 的嗅探门控）从 `@yuedu/core` index 导入没问题；
 *  · **前端**（`apps/web` 的 `html-shell.ts`）如果也从 index 导入，vite 会把整个
 *    core（user-store 的 `node:fs`、net 的 undici…）拉进浏览器 bundle ⇒
 *    rollup `copyFileSync is not exported` 构建失败（2026-10-08 实测）。
 *    ⇒ 前端走**窄子路径** `@yuedu/core/media-shape`（core package.json exports）。
 * 铁律「同一判据写两处必然漂移」：两个环境共用这里这一份。
 */

/** 正文是否**自带 hls.js 播放器**（真的在调用 Hls API，而不是只提了个 m3u8 字样）。
 *
 *  · 引擎嗅探门控：`mediaFromRaw` 提到候选但正文自己就是一页 hls.js 播放器
 *    （如「影视聚合(资源站)」的 ruleDescription）⇒ 它自己能播，**不嗅探**；
 *  · 前端壳层（`html-shell.ts`）：正文调用 Hls API 但没自带库 ⇒ 注入 hls.js 资产。
 */
export function bodyUsesHls(raw: string): boolean {
  return /Hls\.isSupported|new Hls\(|hls\.loadSource/i.test(raw);
}

/** 正文有没有**自带 hls.js 库**（`<script src=…hls…>`；自带就用源的，不重复注入） */
export function bodyHasHlsLib(raw: string): boolean {
  return /<script[^>]*src=[^>]*hls/i.test(raw);
}

/**
 * `#352` **嗅探门控**：正文是否**自带完整的播放通路**（不需要本仓代劳）。
 *
 * 两类「自带播放器」，提得到媒体候选也不能嗅探（否则反而弄坏它）：
 *  · hls.js 播放器页（`bodyUsesHls`）—— 影视聚合(资源站)的 ruleDescription；
 *  · **内嵌 `<iframe>` 播放页** —— AGE动漫的 ruleContent 产出
 *    `<iframe src="https://jx…:8443/m3u8/?url=…">`：播放由托管页完成。
 *    ⚠️ 不挡住它的话，`collectMediaCandidates` 会把 jx **播放页** URL（路径里带 `/m3u8/`）
 *    当成 m3u8 直链抽出来 ⇒ 播放器去 loadSource 一个 HTML 页 ⇒
 *    `manifestParsingError`（用户 2026-10-08 实测「AGE动漫 播放失败」的根因 ——
 *    该源原本不跳播放器时是能正常播的）。
 */
export function bodySelfPlaying(raw: string): boolean {
  return bodyUsesHls(raw) || /<iframe[\s>]/i.test(raw);
}
