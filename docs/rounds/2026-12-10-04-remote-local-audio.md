# 2026-12-10 · `#973` 方案 B：远程画面 + 本机出声

## 1. 为什么不是「真·远程原声」（复述结论，防以后反复讨论）

Chromium **没有音频流接口**：`Page.startScreencast` 只有画面，DevTools 协议没有音频域。
真采音只能走 ①`chrome.tabCapture`（要装扩展 + 用户手势，服务端无人点）或 ②系统回环
（要 ffmpeg/虚拟声卡，且会把整机声音混进来），并且画面/声音两条流要做时间戳对齐
—— 成本 2~3 天且部署变复杂。⇒ 按用户拍板走 **B**。

## 2. 服务端：`collectMedia(id)` + `GET /api/remote-browser/media`

在远程会话的活动标签里跑一段 `Runtime.evaluate`：

- `video/audio` 的 `currentSrc || src`、`video/audio source[src]`、`window.__yueduMedia`（页内自报）；
- 只收 `http(s)`（`blob:` 本机拿不到，已过滤）；
- 返回 `{ items, pageUrl }`；`items` 为空 = 本页拿不到可播直链（WebAudio/加密流）**如实返回**。

## 3. 前端：工具栏「🔉 本机播」+ 右下播放面板

- 按钮 → 取列表 → 第一条进 `<video controls autoplay>`，其余作为「备选 N」切换；
- 媒体地址经 `/api/proxy?u=…&sid=…&r=pageUrl` 包装（站点多半校验 Referer/UA，直连 403）；
- 面板钉在远程画面右下（`.iab-remote-body` 自带 `position:relative`），不影响画面点击；
- 拿不到直链时只显示提示，不弹空播放器。

## 4. 实测

```
POST /api/remote-browser/open {url: https://www.w3schools.com/html/html5_video.asp} → id rb-1
GET  /api/remote-browser/media?id=rb-1
  → {"ok":true,"items":["…/mov_bbb.mp4","…/mov_bbb.ogg"],
     "pageUrl":"https://www.w3schools.com/html/html5_video.asp"}
```

## 5. 门禁

server typecheck 0 · web typecheck 0 · web 用例 805/805 · 构建 1m7s · `web-dist` 已同步 · bundle 已重建。

## 6. 已知边界

- 只覆盖**可嗅探直链**（HLS/mp4/mp3）；WebAudio 合成音、DRM/加密流拿不到；
- 播的是**本机播放器**，不是远程页自带的播放控件（体验上通常更好：0 延迟）；
- 若之后确实要「远程页面原声」，再评估 A（并明确宿主需 ffmpeg/虚拟声卡）。
