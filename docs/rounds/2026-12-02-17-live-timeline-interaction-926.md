# `#926` 直播时间轴交互：选中详情 · 悬停浮层 · 30/10 分钟刻度 · 智能跟随 · 点击回看

日期：2026-12-02（第 17 轮）
关联：`#914`（直播 / IPTV）、`#923`（多天回看）、`#924`（横向时间轴）、`#927`（直播播放修复）

## 1. 用户需求

1. 节目块可点击：进入选中态、平滑滚动到视口居中，面板展示该节目详情（时间、时长、简介/分类，有才显示）。
2. 「回到现在」+ 智能跟随：未手动拖过时，现在红线离开视口自动校正；手动滚动后停止跟随，点按钮回到当前。
3. 自定义悬停浮层替代原生 `title`：时间、时长、简介、分类、播出状态（已播 / 正在播 / 未播）。
4. 时间刻度：30 分钟主刻度 + 10 分钟次刻度，保留整点强调。
5. 点击过去节目直接回看（仅频道有 catchup 时）；回看要有明显提示，并提供「回到直播」。

## 2. 实现

### 2.1 纯函数（新增 `apps/web/src/utils/live-timeline.ts`）

- `buildTimelineTicks(pxPerMinute)`：00:00~24:00 每 10 分钟一个刻度，30 分钟 `major`（带文字），整点 `hour`（更强强调）。
- `epgProgramStatus(start, stop, now)`：`past / now / future`；`epgStatusText` 对应「已播 / 正在播 / 未播」。
- `epgDurationText`：分钟数；`epgDayLabel`：今天 / 昨天 / M月D日。
- 抽离原因：状态边界与刻度密度最容易被手写判断写漂，单测锁住。

### 2.2 时间轴交互（`apps/web/src/views/LiveView.vue`）

| 需求 | 实现 |
|---|---|
| 选中 + 详情 | 点击/回车进入 `selectedKey`；面板生成 `epg-selected`（标题、时间、时长、简介、分类，空字段不渲染）；隐藏「下一档」腾出空间 |
| 平滑居中 | `scrollTimelineTo` 统一夹取滚动范围，`behavior:'smooth'`；700ms 内忽略 scroll 事件，避免程序化滚动被误判为手动 |
| 悬停浮层 | 块上 `mouseenter` 计算 fixed 坐标，显示 `tl-tip`（时间、时长、简介、分类、状态）；移除原生 `:title`；`pointer-events:none` 防闪烁 |
| 30/10 刻度 | `timelineTicks` 145 个刻度（49 主刻度 / 25 整点），主刻度带 `HH:MM` |
| 智能跟随 | `followNow` 默认开；`nowTs` 每 30s 触发 `keepNowVisible`，只在红线离开视口时平滑校正；`scroll` / `wheel` / `pointerdown` / `touchstart` 关跟随 |
| 回到现在 | 按钮恢复跟随、清除选中并平滑滚回现在（约视口 40% 处） |
| 点击回看 | 过去节目且 `current.catchup` 存在 ⇒ `beginReplay`（与弹层共用）；无 catchup 只选中 + 详情 |
| 回看提示 | 播放器与 EPG 之间的 `replay-banner`：「正在回看 21:30–22:00 · 节目标题」+「回到直播」；`exitReplay` 清空回看地址与选中 |

回看地址继续走 `buildCatchupUrl`；回看弹层与时间轴点击共用 `beginReplay(p, dayLabel)`，日期标签由 `epgDayLabel` 生成。

## 3. 临时端口自查（3000 未动 · dist 未重建）

- 隔离数据目录 `tmp/live-926-data`；临时后端 3186、临时 Vite 5186、本机 EPG 夹具 3187。
- 夹具 `tmp/live-926-epg-server.mjs`：`TEST1`（有 catchup）/ `TEST2`（无 catchup），当天 48 档 30 分钟节目；媒体地址故意挂起，避免无头解码干扰 UI。
- 首次自查发现 MediaPlayer `mount()` 中断导致 `watch(current)` 未触发时间轴；`#927` 修复 `controls.remove` 容错并重启临时 Vite 后恢复正常（与本次改动无关）。

DOM 级结果（浏览器实测）：

| 场景 | 结果 |
|---|---|
| 选中频道后时间轴 | `.epg-timeline` 存在，48 个 `.tl-block`，「回到现在」可见 |
| 刻度 | `.tl-tick=145`、`.major=49`、`.hour=25` |
| 悬停 | `.tl-tip` 出现，含「22:00 - 22:30 / 30 分钟 / 分类 · 综艺 / 已播」 |
| 选中 | `.tl-block.selected` 存在，`.epg-selected` 含「21:30 - 22:00 / 30 分钟 / 分类 / 简介」 |
| 回看（TEST1） | `.replay-banner` 显示「正在回看 21:30–22:00」+「回到直播」；点击后横幅消失、频道仍为测试一台 |
| 无 catchup（TEST2） | 点过去节目不出现横幅，`.epg-selected` 正常 |
| 跟随 | 横向滚到 3100 后显示「已暂停跟随」；点「回到现在」恢复「自动跟随当前时刻」，红线回到视口（22:54） |

临时实例已全部停止；3000 未重启。

## 4. 测试与门禁

- 新增 `apps/web/tests/live-timeline.test.ts` 4 条：状态边界、时长、145/49/25 刻度、日期标签。
- `apps/web/tests/live-catchup.test.ts` 原有 8 条 + 新增 4 条共 12 条通过。
- `pnpm --filter @yuedu/web test`：757 条全过。
- `pnpm --filter @yuedu/web typecheck` 通过；`pnpm check:docs` 超标 0。

## 5. 涉及文件

- [live-timeline.ts](../../apps/web/src/utils/live-timeline.ts)
- [LiveView.vue](../../apps/web/src/views/LiveView.vue)
- 测试：[live-timeline.test.ts](../../apps/web/tests/live-timeline.test.ts)
- 自查夹具：`tmp/live-926-epg-server.mjs`、`tmp/live-926-data/`

## 6. 遗留

- 3000 真机验收需重打前端后生效；临时端口自查已验证交互与 DOM 结构。
- 智能跟随的「时间自然流逝导致红线离开视口」只在 30s tick 上触发；手动滚动/回到现在已实测。
