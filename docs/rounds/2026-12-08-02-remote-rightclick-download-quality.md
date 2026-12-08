# 2026-12-08 · 远程浏览器：右键 / 下载回传 / 弱网降档 + 动态取页兜底（#973/#974/#975）

## 1. 右键菜单（#973）

canvas 增加 `@contextmenu.prevent="remoteRightClick"`：把命中点按 **right button** 转发
（`Input.dispatchMouseEvent` 的 `button: 'right'`），页面自己的右键菜单因此能弹。

## 2. 文件下载回传（#973）

- 后端：`openSession` 时 `Browser.setDownloadBehavior({ behavior:'allow', downloadPath: <data>/remote-download/<id>, eventsEnabled:true })`；
- `GET /api/remote-browser/downloads` 列目录（跳过 `.crdownload`，最近 20 个）；
- `GET /api/remote-browser/download?id&name` 流式回传（只允许该会话下载目录里的文件名，防目录穿越）；
- 前端：每 2 秒拉一次列表，底部出现 `⬇ 文件名 12KB`，点一下浏览器下载。

**实测**：data 页 `<a download>` 点击 → `files: [{"name":"probe.txt","size":14}]` → 取回 `HTTP 200`、内容 `hello-download` ✅

## 3. 弱网降档 / 卡顿（#975）

- 后端 `POST /api/remote-browser/quality {level:'hd'|'sd'}`：
  `hd` = 1280×800 / q80；`sd` = 960×600 / q62；切换时重设 `Emulation.setDeviceMetricsOverride` 并**重启 screencast**；
- 前端工具条「画质·高清 / 画质·流畅」一键切，切换后清 `lastFrameSeq` 强制重绘。

**实测**：同页 hd 帧 **86,272B** → sd 帧 **49,916B**（-42%）✅

## 4. 「动态取页」失败兜底（#974）

`SiteCustomizeDialog.loadRenderedSource()` 失败时**自动退静态取页**（`/api/proxy?u=…&sid=…`），
并在 `htmlErr` 里明确写「这是原始响应，不是渲染后 DOM」。根因（无头被挑战页拦 / 无可用 Chromium）待用户复现确认。

## 5. 门禁

server/web typecheck 0 · 前端构建 49s · `web-dist` 已同步、bundle 已重建。

## 6. 仍未做

- **远程播放音频**（`#973` 剩余项）：需要在服务端采音（WebRTC/`--use-fake-device-for-media-stream`）再推给前端，工作量远大于画面流，暂挂；
- WebSocket 推帧（`#975` 可选）；
- `#976` 段评字段对齐（最低优先级）。
