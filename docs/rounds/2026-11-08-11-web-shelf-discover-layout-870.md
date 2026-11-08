# 2026-11-08-11 · #870 书架 / 发现页同口径布局（左栏 · 卡片 · 分组口径 · 分区线）

**任务来源**：用户 2026-11-08 对两页并排对比后的四条口径 + 发现页视觉细化。
**提交**：`0e610b2`（`ShelfView.vue` / `DiscoverView.vue`，+67/−22）。
**未重启 3000**；bundle 已于当天 23:45 重建并重启（见 `-12-pack-816`）。

## 1. 书架（`ShelfView.vue`）

| 项 | 结果 |
|-|-|
| 分组列表居中 | `.bs-body` 改 `scrollbar-gutter: stable both-edges` —— 左右各留 16px 槽，分组行不再「左贴、右留白」 |
| 左栏宽度 | `230px → 245px`，与发现页左栏 **逐值对齐** |
| 卡片网格 | `minmax(118px,1fr)/gap16 → minmax(128px,1fr)/gap14`；封面 2:3 ⇒ 实测 **160×240**，与发现页卡片同口径 |
| 分组过滤口径 | **「全部分组」只显示未分组书**：`SHELF_ALL` 与 `SHELF_UNGROUPED` 共用同一过滤；计数联动 `reader.ungroupedCount`；空态文案改为「都归好组了，从左侧选一个分组查看」 |

## 2. 发现页（`DiscoverView.vue`）

| 项 | 结果 |
|-|-|
| 页高 | `.disc-page` 高度改成与书架同一个式子 `min(92vh, calc(100vh - 92px))`；加 `grid-template-rows: minmax(0,1fr)`（缺它时隐式行是 `auto`，源列表曾把左栏撑到 2.9 万 px）。左栏 `max-height` 由 `100vh-110px` 收到 `100%` ⇒ 两页左栏同高（实测右栏 **768px**） |
| 右栏外框 | `.right-col` 增加 `card` 类（**12px 圆角外边框**）+ `padding: 14px 16px`，与书架 `.bs-main` 同口径 |
| 分类条 | 只在本页覆盖 `:deep(.cat-scroller .cs-track) { border: 0 }`，**不动** `SearchView` 的同一组件 |
| 分区线 | 标题区 → 组件区、组件区 → 分类条、分类条 → 内容区各加一条 `.right-sep`（1px / `--border` / 10px 上下距）；后两条按 `hasToolbar` / `showCatZone` 条件渲染，避免空分区留悬空线 |

## 3. 窄窗口（≤1100px）

- 已把 `.disc-page` 改成上下两段确定行高：`min(300px,40vh) minmax(0,1fr)`，并让右栏 `height:auto; min-height:0`。
- 目的：修「右栏被源列表 max-content 顶出视口 ⇒ 内容区高度 0」。**但今日未在真实窄窗口实测** ⇒ backlog 仍保留该项（不按已修转述）。

## 4. 验收与遗留

- Web 单测 **701 通过 / 1 失败**（`esc-layer.test.ts` 既有红，见 `-10-lyrics`）。
- build ✅；dist 已含 `both-edges`、`245px`、窄窗 `grid-template-rows` ⇒ 产物与源码一致。
- 未测：真实窄窗口（≤1100px）布局、超宽屏 4K 下卡片列数、触屏滚动条槽表现。
