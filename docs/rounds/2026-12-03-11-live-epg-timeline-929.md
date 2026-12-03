# 2026-12-03-11 · `#929` 直播换线 EPG 时间轴连续性

> 症状（任务单）：直播页手动上一/下一线路或自动换线后，EPG 横向时间轴的滚动位置与选中态跳变，
> 时间轴跳回起点或不按预期停在当前时刻/当前节目。
>
> 本轮：先复现定位触发源，再加固「同一频道重拉 EPG」时的视图快照恢复，保证换线/刷新后
> 滚动位置、跟随状态、选中节目连续；换台仍回到「现在」。

## 1. 复现与定位

临时 vite `5199` + 本地 fixture（EPG `3187`，2 频道 × 48 档/天；媒体地址挂起，避免解码错误干扰
手动换线观测），CDP 脚本分 `manual` / `auto` / `reload` 三种模式采集
`scrollLeft`、选中标题、跟随文案、线路序号与 EPG 请求数：

- `switchLine` / `autoSwitchLine` 只改 `lineIdx`（播放器换 URL），**不触发 `loadTimeline`**；
  手动上/下线路与自动换线全程 `scrollLeft`、选中、跟随均不变，EPG 请求数不变 → 当前代码换线
  本身不会重排或重建时间轴容器。
- 会重拉 EPG 的只有换台（`watch(current)`）与「刷新列表」。为覆盖任务里「换线需要重拉 EPG」的分支，
  同频道重拉改为保留视图快照。
- 原始 `#929` 记录的 `currentTime ≈ 64150s` 瞬间跳变（随后回落重播）来自 `MediaPlayer :key="activeUrl"`
  整体重建播放器，不是 EPG 横向时间轴；本轮不改播放器重建策略（避免回归 `#927`/`#930`/`#933`），
  真机复核仍挂在原条目。

## 2. 改动

- `apps/web/src/utils/live-timeline.ts`
  - 新增 `TimelineViewSnapshot`：`scrollLeft` / `follow` / `selectedStart` / `selectedTitle`。
  - 新增 `findTimelineProgram`：按「开始时间 + 标题」找回同一档节目——节目块 key 含下标，重拉后
    不可直接复用，开始时间足以定位。
- `apps/web/src/views/LiveView.vue`
  - `timelineChannelKey`：记录时间轴当前对应的频道身份（`chKey`），用于区分「同频道重拉」与「换台」。
  - `captureTimelineView`：重拉前拍快照；时间轴未渲染/无节目时不保留（按换台处理）。
  - `restoreTimelineView`：恢复跟随标志与选中节目；跟随中滚回「现在」，否则回到原 `scrollLeft`
    （`scrollTimelineTo(..., false)`，不触发跟随）。
  - `loadTimeline`：同频道重拉 → 不清选中/悬停/跟随；换台 → 清空选中并回到「现在」。

## 3. 自查（临时端口 `5199` + CDP `9264`，未重启 3000、未重建 dist）

测试源：本地 m3u，`测试一台` 3 线路（同组同名归并）+ `测试二台` 1 线路，
EPG 指向 `http://127.0.0.1:3187/epg.xml`。

| 场景 | 判据 | 结果 |
|-|-|-|
| 手动「下一线路」→「上一线路」 | 线路 `1/3 → 2/3 → 1/3`；`scrollLeft=2343` 不变；选中「测试一台 · 节目 20:30」不变；保持「已暂停跟随」；EPG 请求数 3 不变 | PASS |
| 自动换线（超时 4s） | 线路 `1/3 → 2/3 → 3/3`；`scrollLeft=2343`、选中、跟随全程不变；EPG 请求数不变 | PASS |
| 同频道「刷新列表」（重拉 EPG） | `epgSchedule` 1→2（确已重拉）；`scrollLeft=2343`、选中、已暂停跟随全部保持 | PASS |
| 换台（`测试二台`） | 回到「现在」（`scrollLeft=2423`）、选中清空、恢复「自动跟随当前时刻」 | PASS |

合计 **4 / 4 PASS**。

## 4. 回归保护

- 手动滚动暂停跟随：保留（恢复走 `follow=false` 分支）。
- 点击节目选中并居中：保留。
- 点已播节目进回看：本次未改动相关逻辑。

## 5. 验证

- `pnpm --filter @yuedu/web typecheck`：exit 0。
- `pnpm --filter @yuedu/web test`：**784 pass / 0 fail**（含新增 `#929` 用例）。
- `pnpm check:docs`（docs-size）：exit 0。

## 6. 说明

- 换线不重拉 EPG，所以手动/自动换线的连续性由现有结构保证；本轮加固的是同频道重拉（刷新列表/
  未来可能的重载）后的恢复。
- 播放器 `currentTime` 跳变（原始 `#929` 记录）不在本轮修复范围，需真机复核。
