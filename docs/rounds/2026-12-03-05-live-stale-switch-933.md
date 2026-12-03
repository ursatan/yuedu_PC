# `#933` 直播清单停更检测与自动换线

> 本轮按用户要求：**3000 未重启、未重建 dist**；自查用临时服务端 `3101` + 临时 Vite `5199`。
> 真实频道：`iptv4` 的 CCTV13 / CGTN，以及 `平台直播` 的 CCTV1综合。
> 多线路换线用**真实上游**临时拼了一个两线路频道（CCTV13 停更线 + CGTN 正常线），跑完已删除。
> 未 push、未 amend、未 `git add -A`。

## 1. 现场与根因

`#932` 已实测：`iptv4` 的 CCTV13 上游清单 `MEDIA-SEQUENCE` 不前进、
`PROGRAM-DATE-TIME` 停在 **2023-01-19**（落后 1,414 天），分片固定 3 条。
播放器播完 3×8s 后缓冲耗尽，hls.js 只报**非 fatal** 的 `bufferStalledError`，
界面永久转圈，用户看不到原因。

本轮把它拆成两个可观测判据：

| 判据 | 数据来源 | 判定 |
|-|-|-|
| 滚动窗口不动 | hls.js `LEVEL_LOADED` 的 `details.startSN` / `fragments` | 连续 3 次成功刷新签名相同，且跨过 `max(15s, 3×TARGETDURATION)` |
| 节目时间落后 | 最后一片的 `PROGRAM-DATE-TIME`（`rawProgramDateTime` 判断有无时区） | 带时区落后 >6h；不带时区落后 >24h（避开本地时区解析歧义） |

## 2. 改动

### 2.1 新增纯逻辑 `apps/web/src/utils/live-stale.ts`

- `livePlaylistSignature()`：`MEDIA-SEQUENCE | 分片数 | 最后一片地址`；
- `observeLivePlaylist()`：每次 `LEVEL_LOADED` 喂一次快照，返回新状态与 `sequence` / `pdt` 原因；
- 只观察 `live === true` 且分片数 >0 的媒体清单（回看/点播带 `#EXT-X-ENDLIST`，`live=false`）；
- 观察窗口下限 15s、且至少 3 次成功刷新才判序号停更 —— 网络慢/刷新少不会误伤；
- 分片数 0 的空窗口直接跳过，不清掉已有观察状态。

### 2.2 `apps/web/src/components/MediaPlayer.vue`

- 新增 `stale` 事件；`LEVEL_LOADED` 里组装快照并调用判据；
- 判定后：`hls.stopLoad()`、隐藏 Artplayer 加载层、显示 `.mp-err`、只上报一次；
- 新增 `.mp-root` 包装层：**Artplayer 会把自己的模板 `innerHTML` 写进容器**，
  若容器就是 Vue 根节点，会把 `v-if` 锚点/错误浮层清掉，之后 `errMsg` 一更新就
  `insertBefore` 抛错（本轮实测到的 Vue 异常）。现在 `.mp-shell` 只做 Artplayer 容器，
  `.mp-err` 是它的兄弟层，提示能稳定渲染。
- 直播 CSS 选择器从 `.mp-shell.is-live/.is-stale` 移到 `.mp-root`；`is-stale` 时隐藏转圈。

### 2.3 `apps/web/src/views/LiveView.vue`

- 新增 `@stale="onPlayerStale"`；
- `autoSwitchLine()` 增加 `stale` 原因，沿用既有「记忆线路回退 → 顺序找未试线路 → 全部试完报错」；
- 三种原因文案与颜色分开：

| 原因 | 文案 | 颜色 |
|-|-|-|
| 播放失败 | `线路播放失败，已自动切换（n/N）` | 红 `--red` |
| 超时/无数据 | `线路 15s 超时/无数据，已自动切换（n/N）` | 橙 `--orange` |
| 清单停更 | `该线路清单已停止更新，可能是失效直播，已自动切换（n/N）` | 琥珀 `--warning` |
| 手动/记忆 | `已切换到线路（n/N）` / `已按记忆从线路…起播` | 灰 `--muted` |

- 单线路：只显示停更提示，不启动换线计时（`armLineTimer` 对单线路本就返回）；
  MediaPlayer 同时停掉加载层，不再永久转圈。
- 全部线路都停更：`全部 N 条线路清单均已停止更新，可能是失效直播`。

## 3. 测试

新增 `apps/web/tests/live-stale-933.test.ts`，**12 通过 / 0 失败**：

- CCTV13 形态（同序号连续 3 次、跨 24s）判 `sequence`；
- 正常滑窗序号持续前进，60 次刷新永不判；
- 只收到 1~2 次清单不判；
- TD=2 时 12s 不判（15s 下限）；TD=10 时 24s 不判、30s 才判；
- 中间前进过一次会重新计时；
- `live=false` 不参与；空窗口不判；
- PDT 停在 2023 第一次刷新即判；带时区 7h 判、无时区 7h 不判、无时区 25h 判；
- 正常直播 PDT 落后 30s 不判。

## 4. 真机自查（临时 3101 + 5199）

| 场景 | 结果 |
|-|-|
| **CCTV13**（`iptv4`，单线路） | 起播 ~5s 内出现 `该线路清单已停止更新（节目时间明显落后），可能是失效直播`，`line-notice is-stale`，`.mp-err` 同文案，`.art-loading` 计算样式 `display:none`；分片仍能播完已缓冲的 3 条（t→23.9s），之后停住但**不转圈** |
| **多线路停更→换线**（临时源：CCTV13 + CGTN） | 第一线路判停更后自动切到 `2/2`，提示 `该线路清单已停止更新，可能是失效直播，已自动切换（2/2）`，随后 CGTN 正常播放 50s |
| **CGTN**（`iptv4`） | 130s：t→107.7s，0 条停更提示、0 异常；第 65s 附近因分片慢出现一次缓冲（spinner 短暂 `flex`），**未被误判停更** |
| **平台直播 CCTV1综合** | 130s：t→131.1s，`paused=false`、`readyState=4`，0 条停更提示、0 异常 |

临时源 `#933测试`（`live-a5aa15c0774027e8`）验证后已 DELETE，源列表回到 11 条。
3101 / 5199 已关闭；3000（pid 8012）全程未动、未重启、未重建 dist。

## 5. 收尾

- `pnpm typecheck`（全部工作区）：通过。
- `pnpm --filter @yuedu/web test`：**776 通过 / 0 失败**（含本轮新增 12 条）。
- `pnpm check:docs`：超标 0（`backlog.md` 已压回 7,500 以内）。
- backlog：删除 `#933`；新增 `#936`（RTSP/RTMP 支持评估，见下）。

## 6. 关于 RTSP / RTMP

浏览器（Chromium）**不能直接播放** `rtsp://` / `rtmp://`，现有直播清单解析也按设计跳过非 HTTP 频道
（`#932` 实测 `iptv` 源有 148 条 RTSP 被跳过）。要支持，需要在服务端用 ffmpeg 把
RTSP/RTMP 拉流转封装成 HLS（按需启动、短时切片），再交给现有播放器；涉及桌面端 ffmpeg 打包、
端口/进程回收与延迟调优，单独立项 `#936`，本轮未实现。
