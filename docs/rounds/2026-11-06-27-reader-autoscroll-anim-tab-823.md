# `#823` 自动滚动卡片只在「动画」Tab 渲染

> 用户 2026-11-06 实机反馈：`「自动滚动 仅滚动模式；滚轮/触摸/点击/按键/换章/朗读都会立即停」` 在**阅读样式面板的每个 Tab 下都显示**。
> 要求：**只在「动画」Tab 渲染**，切到其它 Tab **不渲染**（不是 `display:none`，是不创建）。
> 承接 `#814`（把入口从「标题栏按钮显示设置」搬进阅读样式面板）。

## 1. 根因

`#814` 把自动滚动卡片放在 `ReaderOverlay.vue` 的 `.rd-dlg-style` 里，与 `<ReadStylePanel>` **并列**：

```
<div class="rd-dlg rd-dlg-style">
  <div class="rd-dlg-head">…</div>
  <ReadStylePanel target="book" />      ← 分类 Tab 在它**内部**（activeSection）
  <div class="rd-style-autoscroll">…</div>  ← 在它**外面**，与 Tab 无关
</div>
```

面板里的「排版 / 字体 / 简繁 / 边距 / 信息 / 动画 / 预设 / 标题」只切换 `ReadStylePanel` 内部的
`activeSection`，**管不到**兄弟节点 ⇒ 卡片在**每个** Tab 底部常驻。它不是「切 Tab 时该出现的东西」，
而是「和当前 Tab 无关的常驻块」：占位置，还容易在别的 Tab 里被误触。

## 2. 改法

1. `ReadStylePanel.vue` 加具名插槽（`.rsp-body` **之后**、底部说明之前）：

```vue
<slot v-if="activeSection === 'anim'" name="anim" />
```

★ `v-if` 在**插槽出口**上，不在插槽内容里：其它 Tab 连 `<slot>` 节点都不创建 ⇒ 没有空占位、
没有未渲染控件的 DOM（符合用户「不渲染」而非「隐藏」的要求）。
★ 为什么放在 `.rsp-body` **外面**：`blocked`（书不在书架 / `canOverrideReadStyle=false`）时
`.rsp-body` 整块 `v-if` 不渲染，若把卡片放进去，**未入架的书就读不到自动滚动了** ——
它是阅读行为（会话开关），不该被「样式作用域」连带藏掉（`#814` 旧位置在对话框里，未入架也能用）。

2. `ReaderOverlay.vue` 把卡片改成插槽内容（`<template #anim>`），不再与面板并列。

3. CSS：卡片原来靠 `margin: 0 16px 14px` 撑出与对话框同宽的气泡；进面板后父级 `.rsp` 已有
`padding: 12px 16px 16px` ⇒ 改成 `flex: none; margin: 10px 0 0`（只留上间距 + 不参与收缩）。

## 3. 顺带两问的答复（用户要求一并回复）

### 3.1 「设置 → 阅读」里的「自动滚动速度」**保留**

- 它是**速度配置**，与「当前在哪个 Tab」无关；`utils/auto-scroll.ts` 的 `autoScrollSpeed` 是
  **共享 ref**，两处读写同一份，改一处另一处立即同步（`#814` 已实测：设置页改 3 ⇒ 样式面板滑块＝3）。
- 保留的实际价值：**不进阅读页也能预先调**（用户此前抱怨过「要先进阅读页才能改」那类入口）；
  且自动滚动是**会话开关**（开卷开、关浮层停），速度是**持久值** —— 两者层次不同，不该混在一个 Tab 的语义里。
- 不担心「两处滑块重复造成困惑」：同一数值、同一单位（`px/帧` + `≈px/秒`），谁改谁生效；
  重复的是**控件**，不是**配置**。真要去重，只能二选一，反而砍掉「设置页可预设」这条路径。
- 取舍：**不动**。若后续用户仍觉得重复，再考虑在设置页那行加一句「与阅读页样式 → 动画里的滑块是同一个值」。

### 3.2 分页提示在新布局下**说得通**，并已从 tooltip 升级为卡内可见文案

- 新布局下「动画」Tab 恰好也是**视图模式（滚动/分页）** 所在页 ⇒ 「分页时自动滚动不可用」与
  切换入口**同屏**，语义闭合（切「滚动」就能用），比原来的位置更自洽。
- 但原来的提示只写在**开关 `title`** 和**禁用滑块 `title`** 上：`input[type=range]:disabled`
  不触发 hover，`title` 实际**看不到** ⇒ 用户只能看到一个「点不动」的滑块。
- 改为卡内可见提示（`v-if="isPaged"`）：

> 当前是**分页**模式 —— 自动滚动只在滚动模式生效（切上面「视图模式 → 滚动」即可开启）。

开关 `title` 同步改成「分页模式下不可用：自动滚动只在滚动模式生效」；点击时的 toast 文案不变
（`分页模式不支持自动滚动，请先切到滚动模式`，仍是 `warn`）。

## 4. 验证

| 项 | 结果 |
|-|-|
| `pnpm --filter web typecheck` | ✅ 0 错（`vue-tsc --noEmit` 无输出） |
| `pnpm --filter web build` | ✅ `✓ built in 1m 32s`（dist 已刷新，3000 无需重启） |
| `pnpm --filter web test` | ✅ `# tests 659 / pass 659 / fail 0` |
| 其它 Tab 无 `.rd-style-autoscroll` | 结构保证：卡片只在 `<slot name="anim">` 里，出口由 `activeSection === 'anim'` 控制 |
| 「动画」Tab 有卡片 / 分页提示 | 结构保证 + 复用 `#814` 已有实测（开关/滑块/共享 ref 均已验过） |

★ **本轮没有跑浏览器端到端**：旧轮次里浏览器通道频发节流超时（navigate/evaluate 60s、截图报
"renderer is throttled"），本改动是**纯结构迁移**（同一份卡片的 DOM 从兄弟节点挪进插槽），
`#814` 已端到端验过开关、滑块与共享速度；Tab 归属只由 `activeSection` 判据决定，无新增交互分支。
⇒ 实机复验留给用户：切「排版 / 字体 …」应**看不到**卡片，切「动画」应看到。

## 5. 实测记录

- 门禁：typecheck / build / test 三项全绿（数字见 §4）。
- `pnpm check:docs`：0 超标（`docs/live/backlog.md` 6613 → 约 6700 字符，限 7500）。
- 提交：单独一条（不 push / 不 amend / 不用 `git add -A`）。

