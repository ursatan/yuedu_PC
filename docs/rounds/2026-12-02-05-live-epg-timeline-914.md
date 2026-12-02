# 2026-12-02-05 · #914 直播 EPG 整日节目时间轴

> 承接 `rounds/2026-12-02-03`：EPG 只回「当前/下一档」，直播页看不到一整天的编排。
> 约定：临时端口自查，不重启 3000、不重建 dist；不 push / 不 amend / 不用 `git add -A`。

## 1. 服务端：EPG 接口扩出当天完整节目

| 层 | 改动 |
|---|---|
| `apps/server/src/live-epg.ts` | `EpgSlot` 增 `programs?: EpgProgram[]`；`matchEpg` / `slotAt` 增 `includePrograms` 选项；`EpgLookupOptions` 随 `lookup` / `lookupDefault` 透传 |
| 缓存语义 | 完全复用原缓存：显式节目单 30min、内置 51zmt 成功 6h / 失败 5min；`invalidate` 不变。`programs` 只是把已解析的当天列表随槽位带出，不额外抓取 |
| 路由 `apps/server/src/index.ts` | `POST /api/live/epg/:id` 新增可选 `schedule:true`；为 true 时 `items[i].programs` 带当天完整节目。`mode/matched/fallbackFrom` 语义不变；显式失败仍回退内置 51zmt |
| 内置 51zmt | JSON 解析出的当天 `programs` 原样带出（含跨天补 24h、去 ` --免费使用` 水印、`未提供` 占位丢弃），时间轴与「当前/下一档」同源 |

为什么用可选开关而不是默认全量：一次换台可能匹配几百个频道，默认把每台整日节目都塞进响应会让 payload 膨胀十几倍；时间轴只服务当前频道，单独带 `schedule` 更省。

## 2. 上游异常：204 / 空响应准确降级

- `fetchXmltvText` 遇 `HTTP 204` 直接抛「EPG 响应为空（HTTP 204）」——204 是 2xx，`res.ok` 为真，旧逻辑会当成空内容继续，最后误报「未匹配到频道」。
- 200 但 body 为空同样记为 `EPG 响应为空`，不再计入「未匹配」。
- 最终提示区分：`内置节目单（51zmt）请求失败：EPG 响应为空（HTTP 204）`；仍是 `available:false`，前端静默降级，不影响播放。

## 3. Web：EPG 面板整日时间轴

| 位置 | 改动 |
|---|---|
| `apps/web/src/api.ts` | `LiveEpgSlot` 增 `programs?`；`getLiveEpg` 第 4 参 `{ schedule }`，只在需要时发 `schedule:true` |
| `LiveView.vue` | `watch(current)` 拉当前频道整日列表（单独一个频道请求，服务端命中缓存）；`timeline` 按 `start` 升序展示 |
| 高亮 / 当前时间 | `isNowProgram` 高亮「正在播」；row 底部进度条按已播百分比指示当前时间；now 落在空档时插入「现在 HH:MM」标线 |
| 滚动 | 时间轴 `max-height:180px; overflow-y:auto`，默认滚到「正在播」；播放区 `flex:none`，不被挤压 |
| 刷新 | `nowTs` 每 30s 前进一次，长时观看高亮不漂；换台用 `timelineSeq` 丢弃迟到响应 |

节目单缺失、时间轴请求失败一律静默：面板仍显示原有「当前/下一档」，不新增错误提示。

## 4. 自查（临时端口，未碰 3000 / dist）

```text
fixture: 127.0.0.1:4137（m3u 头 url-tvg + 动态 XMLTV：上一档 / 正在播 / 下一档）
server:  PORT=3137 YUEDU_DATA_DIR=tmp/live-914-timeline-data
```

- playlist：`total=1`，`epg=http://127.0.0.1:4137/epg.xml`。
- 默认 EPG：`available=true mode=configured now=正在播的节目 next=下一档节目`，**无 `programs`**。
- `schedule:true`：`available=true mode=configured matched=1`，`programs=3` 且按 `start` 升序（上一档 → 正在播 → 下一档）。
- 单测已锁 204 / 空响应：`available:false` 且 reason 含 `HTTP 204` / `响应为空`。

## 5. 测试与收尾

- `live-epg.test.ts` 新增 3 条：`schedule` 附带整日列表（XMLTV）、51zmt 整日列表、204/空响应准确降级；该文件 16 条全过。
- `@yuedu/server` / `@yuedu/web` typecheck 通过；`pnpm check:docs` 通过。
- 全量 `@yuedu/server test` 404 条中 403 过；唯一失败是既有的 `login-window` 关窗补读（浏览器进程退出，47s），与本次 EPG 改动无关。

## 6. 边界与下一步

- 时间轴只覆盖当前选中频道；左栏其它频道仍只显示「当前节目」。
- 51zmt 若持续 204，整日列表为空，面板只剩当前/下一档与准确失败原因；需要完整节目单应在源配置补显式 `epg`。
- 需重打 bundle 后在 3000 真机验收：换台时间轴滚动、正在播高亮、上游 204 时的静默降级。
