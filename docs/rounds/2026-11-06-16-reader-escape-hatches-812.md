# `#812` 阅读视图模式的两个逃生口（设置页入口 + `Ctrl+Shift+M` 强制回滚）

> 用户 2026-11-06 追加要求（原话）：
> 「动画只在阅读界面有入口 → 更多 → 样式 → 动画；设置页没有留入口；已通过另一本书，内容只有两页的
> 一个章节，进入了更多/样式/动画进行了更改，已回到滚动」
> 「P0 附加：设置页增加阅读模式/动画入口；阅读页加速捷键强制回滚，必须放全局 keydown、
> 优先级高于菜单与覆盖层，不依赖任何可能已被冻住的层」
> 「即使根因没完全消除，也必须能用逃生口回到滚动，且重启后不再自动卡死」

---

## 1. 问题：唯一的出口长在「可能已经坏掉的那一层」上

`viewMode`（滚动 / 分页）的唯一入口是阅读页标题栏 `⋯ 更多 → 样式 → 动画`。这条链路有三个前提：

1. 标题栏可见且**可点**（`#806` D8 会在 3 秒后把整条标题栏 `inert` + `pointer-events:none`）；
2. 「更多」菜单能打开（依赖同一层的事件）；
3. 正文区没有把主线程占满（`#811` M2 时正是占满了）。

任一条不成立 ⇒ 用户**没有任何办法**退出分页，只能像用户那样「换一本只有两页的书」赌一次能响应。
⇒ 出口必须**独立于阅读页的 DOM 层**，并且**能落盘**（否则重启又回到卡死状态）。

---

## 2. 逃生口 A：设置页入口（`SettingsView.vue`）

「设置 → 阅读」新增两行，与阅读页样式面板**走同一条数据路径**（不存在第二份真相）：

| 控件 | 绑定 | 落盘 |
|---|---|---|
| `阅读视图模式`（`<select data-reader-view-mode>`） | `reader.setViewMode('scroll' \| 'paged')` | `saveReaderViewMode` → `localStorage['yuedu-reader-view-mode:v1']` |
| `翻页动画`（`<select data-reader-page-anim>`，仅分页时显示） | `reader.patchReadStyle({ pageAnim })` | 阅读样式（与阅读页「动画」同一个字段） |

为什么放在**设置页**：它是独立路由（`#/settings`），**不叠在阅读浮层上**，
即使阅读浮层完全冻住，用户也能从侧栏进设置改回来；改完重开书即生效。

★ 归一化纪律：`<select>` 给的是字符串，`viewMode` 是白名单联合类型 ⇒
在脚本层判 `v === 'paged' ? 'paged' : 'scroll'`，不把 DOM 字符串直接断言成 `ReaderViewMode`。

---

## 3. 逃生口 B：`Ctrl+Shift+M`（全局捕获阶段）

```ts
window.addEventListener('keydown', onForceScrollKey, true);   // 捕获阶段
```

- **捕获阶段**：比 `onKey`（`window` 冒泡）与所有菜单自己的 keydown 都先跑，
  处理完 `stopPropagation()` ⇒ 谁也拦不住、也不会被当成普通阅读按键（不会翻页/换章）。
- **不依赖任何可见层**：键盘事件不走命中测试 —— `inert`、`pointer-events:none`、
  `opacity:0`、被遮罩盖住的按钮，全都挡不住它。
- 只做三件确定的事（都同步执行，不排队等 rAF —— 冻结时 rAF 可能排不上）：
  1. `stopAutoScroll()`（D9 与分页语义不兼容）；
  2. `revealHead()`：清掉 D8 的收起定时器 + `headHidden=false`（出口自己不能隐身）；
  3. `r.setViewMode('scroll')`（内部 `saveReaderViewMode` **落盘** ⇒ 重启后仍是滚动），
     随后**同步**调用 `applyPagedMetrics()` 清掉 inline `column-width/column-gap/overflow-x`。
- 幂等：本来就在滚动模式时，等于只做「露标题栏 + 清残留」，不会误伤。

为什么不是「连按 Esc」：Esc 已被 `#459` 的层级栈占用（一次只退一层，且阅读层可能不是最上层）。
新组合键不抢任何既有快捷键。

---

## 4. 验收（已实测）

| 操作 | 读数 | 结论 |
|---|---|---|
| 阅读态（`viewMode=paged`、`se-body.se-paged`）派发 `Ctrl+Shift+M` | `viewMode: "scroll"`；`.se-body` 类名去掉 `se-paged`；inline `column-width` 清空；`.se-paged-nav` 消失 | ✅ 端到端可用 |
| 设置页选「分页」 | `localStorage['yuedu-reader-view-mode:v1'] = 'paged'`；「翻页动画」下拉随之出现 | ✅ 持久化 |
| 设置页改回「滚动」 | 同上键值回到 `scroll` ⇒ 重启不会自动进入分页 | ✅ |
