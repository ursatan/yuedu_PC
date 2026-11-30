# 2026-11-30 · 07 — 封面防盗链 / 详情封面拉伸 / esc 全屏（#893f/#893g）

## 已修（提交 `d008b62`，前端已构建进 3000）

1. **B 站类内容卡片无封面**：`CoverImage` 加 `referrerpolicy="no-referrer"`。
   B 站封面域名（`i0.hdslb.com` 等）带 Referer 防盗链，浏览器发请求自带来源页被 403；
   手机端 TVBox 正常因为它没有 Referer 概念。刷新即可见封面恢复。
2. **详情封面被右侧信息拉高**（截图）：`.vd-hero` flex 默认 `align-items: stretch`
   ⇒ 右栏简介一长，封面容器被拉到等高，`aspect-ratio` 失效成细长条。
   改 `flex-start` + 封面 `max-height: 255px` 兜底。
3. **播放页网页全屏 esc 退出黑屏且界面残留**：ArtPlayer 的 `fullscreenWeb` 是 CSS 全屏，
   浏览器 `fullscreenchange` 与它内部状态不同步。退出时强制归位并 `resize()`；
   原生全屏同样监听同步。

## 未解（下轮，如实）

- **热播/懂片「没有解析到选集」回归 + 懂片 vod_name=`av_UWT-…`**：
  疑似上游改了接口 / spider 行为随桩修复变化（`super.init` 现在真的执行了）。
  诊断脚本两次被上游卡死（>12 分钟），下次改用直接 HTTP 探针带 UA/header 抓样本。
- **B 站类无法播放**：`player.ts` 已把 `headers['Referer']` 传 `referer` 走服务端代理补头
  （浏览器设不了 Referer）。疑点在 spider `playerContent` 返回的 header 字段名/形态
  与我们 `parseCatvodPlay` 认的 `header` 不一致——需实测一条 B 站播放样本。
- 用户期望的**线路 tab 形态**（CMS 详情页那样点线路切集列表）：卷分节已通，
  tab 化是 VDetailOverlay 的 UI 改造，排在上述通路问题之后。
