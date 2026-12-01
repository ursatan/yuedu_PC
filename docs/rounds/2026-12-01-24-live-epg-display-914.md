# 2026-12-01-24 · #914 直播：lives EPG 字段兼容 + 播放区 EPG 信息面板 / 左栏对齐

> 用户本次要求：① 源管理导入 TVBox 配置时 `lives` 里的 EPG（`epg` / `epgUrl`）必须识别并保留；② 直播页播放区高度收一些、在播放区加入参考截图的 EPG 信息，左栏收窄到与「影视发现页」一致；③ 回报当前播放器组件与代理档位，不换播放器。约定：不重建 dist、不重启 3000，用临时 dev 端口自查；不 push / amend / 不用 `git add -A`（只显式路径）。

## 1. 交付范围

| 层 | 改动 |
|---|---|
| 引擎 `engine-tvbox` | `normalizeLives` 读 EPG 时按 `epg` → `epgUrl` → `epgurl` 兜底（`epg` 优先），统一落到 `TvBoxLive.epg` |
| 服务端 `live-store` | `normalizeRecord` 同样兼容 `epgUrl` / `epgurl`（旧数据 / 手工编辑 / 备份恢复都能读回）；`applyImported` 仍「导入有值才覆盖」，二次导入不清空 |
| Web `LiveView.vue` | 左栏 `320px → 245px`（与 `DiscoverView` 的 `.disc-page` 左栏 245px 对齐）；播放区 `flex:1` 改为定高 `clamp(240px, 56vh, 520px)`；播放区下方新增 `.epg-panel`：频道名 + 「正在播出 · 时段」+ 大号节目标题 / 简介 + 「下一档：标题 · 时段」，无 EPG 时给中性提示 |
| 测试 | `model.test.ts` 新增 1 条（epgUrl / epgurl / epg 优先）；`importer-tvbox.test.ts` 新增 1 条（lives EPG 字段带出）；`live-store.test.ts` 新增 1 条（读回统一成 `epg`、二次导入不清空） |

## 2. 播放器与代理档位（核实结论，未改动）

- 组件：`apps/web/src/components/MediaPlayer.vue` —— **Artplayer 5 + hls.js 1.7**，非裸 `<video>`、非 xgplayer。
- 代理档位（`attempt`）：**0 全直连 → 1 列表走代理 → 2 全经代理**（HLS 相对地址会按代理 URL 补绝对基址）。
- 直播页 `<MediaPlayer prefer-proxy>` ⇒ 从**第 2 档（全代理）**起步；点播仍从直连档起步、失败逐级升级。本轮**没有换播放器、没有改档位逻辑**。

## 3. 显示口径

- EPG 数据仍来自 `POST /api/live/epg/:id`（当前 / 下一档），不新增接口、不落盘；缺失/超时/解析失败照旧静默降级，绝不写 `err`、不影响播放。
- 参考截图里的「整日节目时间轴（红色播放进度线 + 多档节目块）」**本轮未做**：现有接口只回当前/下一档，做时间轴需要扩接口返回节目窗口，留作 backlog。
- 播放区收高后，MediaPlayer 仍按父容器 `clientWidth/clientHeight` 自适应（`#684` 行为不变）。

## 4. 自查（隔离端口，未触碰 dist / 3000）

```text
static: 127.0.0.1:3113（临时 live.m3u + 动态生成 XMLTV）
server: PORT=3112 YUEDU_DATA_DIR=tmp/live-layout-selftest-data
web:    vite --port 5193，YUEDU_API_PROXY=http://127.0.0.1:3112
```

- `GET /api/live/sources`：数据文件故意写 `epgUrl`，接口返回已归一为 `epg` ⇒ **EPG 字段兼容端到端生效**。
- `GET /api/live/playlist/live-selftest`：2 频道（`CCTV-1 综合` tvgId=cctv1、`湖南卫视`）。
- `POST /api/live/epg/live-selftest`：`available:true`，CCTV-1 当前「新闻30分」+ 下一档「今日说法」（含 desc）。
- 浏览器（临时 5193）：`/live` 正常加载；点开频道后播放区下方出现 EPG 面板，显示「正在播出: 新闻30分」「下一档：今日说法」。左栏像素宽度因环境 429 限流未能截图量测，按代码为 245px（与发现页同一数值）。
- 测试：`engine-tvbox` model 15 条、`facade` importer-tvbox 19 条、`server` live-* 24 条、`web` 全量全过；`pnpm -r typecheck`、`pnpm check:docs` 通过。

## 5. 边界与下一步

1. 用户需重打 bundle 后在 3000 用真实源验收：EPG 面板样式、换台、播放区高度。
2. 截图式整日节目时间轴（需接口返回当前频道节目窗口）未做，已挂回 `#914`。
3. 失败/未匹配时面板显示「暂无当前节目信息」，不做重试按钮（与静默降级口径一致）。
