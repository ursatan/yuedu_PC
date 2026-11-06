# `#811` P0：切换「分页」后阅读界面全交互失效 —— 根因锁定与修复

> 用户 2026-11-06 实机复现（两次）：
> ①「阅读界面把『动画』切为『分页』后界面卡死：翻页失效、点标题栏菜单无效、各种交互失效」；
> ②「再次打开应用，点书架书籍，详情页就出现了分页水平滚动条，并直接进入了阅读，所有交互依然失效，
> 无法退出分页、回不到滚动」；最终靠「换一本只有两页的书」才摸进 `更多 → 样式 → 动画` 改回来。
> 并确认：**「动画」入口只在阅读内 `更多 → 样式 → 动画`，设置页没有入口** ⇒ 卡死即无出口。

---

## 1. 结论（先给答案）

**P0 是既有缺陷（`#224` 分页实现本身），与 D8（`#806`）/ D3（`#807`）/ D9（`#808`）无关。**
本轮 D8 的唯一作用是把**唯一的出口**（标题栏里的 `更多 → 样式`）在 3 秒后收进 `inert`，
让「已经卡住」的用户**连最后的逃生入口都看不见**（放大器，不是起因）。

两个独立机制，**两个都必须修**：

| # | 机制 | 引入处 | 后果 |
|---|---|---|---|
| **M1** | `isPaged` 是**用户偏好**，却被直接挂到 `.se-body` 上；而 `.se-body` 同时承载**详情页**与**正文页** | `#224`（既有） | 「偏好=分页 + 打开详情页」⇒ 详情页被套上 `column-width` + `overflow-y:hidden` ⇒ 内容被纵向裁掉、只剩横向滚动条；点书「直接进阅读/交互失效/退不出分页」 |
| **M2** | `onPageScroll` 的**分页分支**里调 `measurePages()`，而 `measurePages()` → `applyPagedMetrics()` 会**无条件**往 `.se-body` 写 `column-width` / `column-gap` | `#224`（既有） | 每次 scroll 事件都触发**多列容器全量重排**；一次重排又派发 scroll ⇒ 自激。长章节容器宽 ≈ 2 万 px，主线程被打满：smooth 翻页推进不了、`turning` 的 300ms 定时器饿死、页码文案却在变 ⇒ 用户看到的「卡死」 |

`#224` 的注释里那句「并 `onPageScroll` / 图片 load 后**重复量**」就是 M2 的来源；
`#251` 把页眉/页脚移出滚动容器后，这条「重复量」早已没有存在理由。

---

## 2. 复现路径（自动化，可重复）

1. `设置 → 阅读 → 阅读视图模式` 选 **分页**（`localStorage['yuedu-reader-view-mode:v1'] = 'paged'`）。
2. `书架 → 点封面`（`[data-shelf-poster]`）进入阅读。
3. `←` / `→` 翻页、点标题栏「更多」、切回滚动。

**关键前置**：偏好必须是 `paged` 且**在详情页阶段就已持久化**（重启后的典型状态）。

---

## 3. 实机证据（DOM 探针，改前）

### 3.1 M1：详情页被套上分页几何（`r.chapter === null`）

```
mask        : "se-mask se-mask-detail"
.se-body    : "se-body se-paged se-paged-0"      ← 详情页也有 se-paged
overflow-y  : hidden
scrollHeight: 852 / clientHeight: 460            ← 详情下半截被裁掉
overflow-x  : auto                               ← 用户看到的「详情页水平滚动条」
detail      : true, chapter: false
```

⇒ 与用户原话「详情页就出现了分页水平滚动条，并直接进入了阅读」**逐字对得上**。

### 3.2 M2：正文页的滚动回调在自激重排

```
.se-body    : "se-body se-paged turning se-paged-0"
inline      : column-width: 886px; column-gap: 886px
scrollWidth : 20410 / clientWidth: 918            ← 约 12 列，容器 2 万 px 宽
.rd-content : rect width ≈ 22150px（上轮复现读数 22150/22182 同量级）
按 →        : 页码 1 / 13 → 2 / 13（curPage 变了），scrollLeft 仍为 0
```

`scrollLeft` 停在 0、页码却在变 ⇒ 翻页指令发出了、位置没落下，
且 `turning` 长时间不清 ⇒ 定时器被饿死。**代码路径**（`onPageScroll` 分页分支）：

```
scroll 事件 → measurePages() → applyPagedMetrics()
            → 无条件 el.style.setProperty('column-width', …) / ('column-gap', …)
            → 多列容器全量重排 → 新的 scroll 事件 → 回到第一行
```

### 3.3 二分法（逐条排除本轮改动）

| 变体 | 操作 | 结果 | 结论 |
|---|---|---|---|
| **D8 关** | 置 `localStorage['yuedu.reader.toolbar.autohide']='0'`（标题栏常显、不 `inert`）后复现 | **仍然卡死** | D8 不是起因 |
| **D9** | 读 `autoScrollOn`（默认 `false`）+ `watch(isPaged)` 停 rAF；复现全程未启动 | 未参与 | D9 不是起因 |
| **D3** | 只在既有 `mousedown/mouseup/scroll/Esc` 里加 `hideCtxMenu()`，**未新增全局监听**；复现未开右键菜单 | 未参与 | D3 不是起因 |
| **宽度 NaN** | `colW = max(1, floor(rect.width - padL - padR))`，实测 886（有限值）；异常的是**重排频率**，不是数值 | 非 NaN | 排除④ |

> 说明：用自动化浏览器复核时该标签页 `document.visibilityState` 一度为 `hidden`
> （`scroll-behavior: smooth` 在隐藏页不推进）⇒ 单看「`scrollLeft` 停在 0」不足以定性。
> 但 M1（详情页 `overflow-y:hidden` + 横向滚动）与 M2（**每次 scroll 都写 inline 列几何**）
> 都是与可见性无关的确定性事实，且用户真机复现与 M1 描述逐字吻合。

---

## 4. 修法

### 4.1 M1：把「偏好」与「真的在阅读」分开

新增判据 `pagedActive = isPaged && !!r.chapter`：

- **模板**的 `se-paged` / `se-paged-host` / `se-paged-${pageAnim}` / 点击翻页 / 页码条 `v-if`
  全部改挂 `pagedActive` ⇒ 详情页**永远**是滚动布局（`overflow-y:auto`，无横向滚动条）。
- **JS** 所有几何/翻页/测量/事件入口（`applyPagedMetrics`、`measurePages`、`remeasureSoon`、
  `gotoPage`、`turnPage`、`flashTurn`、`onPageScroll`、`onPageAreaClick`、`onKey` 的 ←→ 分支、
  `setBodyEl`、`captureAnchor`、`onReaderResize`、`ResizeObserver`、`viewMode` watcher）统一改判 `pagedActive`。
- `watch(() => r.chapter)` 里**同步**补一次 `applyPagedMetrics()`：退回详情页时立刻清 inline，
  不再等 2 帧（否则详情页会闪一下「被列布局裁掉」）。

### 4.2 M2：滚动回调只读不写

- **删掉** `onPageScroll` 分页分支里的 `measurePages()`（只保留 `p = round(scrollLeft/step)+1`）。
  列数只在**明确触发点**重算：换章 / 切模式 / 窗口尺寸变 / 图片加载完。
- `applyPagedMetrics()` 加**幂等短路**：`colW`/`gap` 未变且 inline 已是同值 ⇒ 直接 return
  （不再 `removeProperty` 之外的任何写入）。这是第二道保险。
- 顺带：`viewMode` watcher 两侧判据改 `pagedActive`，详情页切模式只清 inline、不排 `remeasureSoon`。

### 4.3 为什么 `#251` 之后还必须配页眉常显（分页）

分页模式下 `scrolledDown` 只是「翻过页」的代称（`gotoPage` 里 `scrolledDown = n > 1`）。
配合本轮 P1 把 `.rd-tip-off` 改成 `display:none` 后，翻到第 2 页会让 `.se-body` **中途改高度**
⇒ 整篇列重排 ⇒ `scrollLeft` 被冲掉（实测页码 2/11 但 `scrollLeft` 回 0）。
⇒ `headerVisible` 在分页模式下 `0` 档也**常显**（高度稳定 = 列几何稳定）。

---

## 5. 两个逃生口（独立于根因）

1. **设置页 `设置 → 阅读 → 阅读视图模式`**（`SettingsView.vue`）：直接改并持久化，
   与阅读页样式面板走**同一条** `viewMode` / `readStyle.pageAnim` 路径（无第二份真相）。
2. **`Ctrl+Shift+M` 全局捕获快捷键**（`ReaderOverlay.vue`）：
   `window.addEventListener('keydown', …, true)`，捕获阶段优先于 `onKey` 与所有菜单冒泡监听；
   不依赖任何可见层（`inert` / `pointer-events:none` / 遮罩都挡不住键盘）。
   动作：停 D9 自动滚动 → 露标题栏 → `setViewMode('scroll')`（落盘）→ **同步**清 inline 列几何。

⇒ 即使根因未完全消除，也能回到滚动；重启后 `viewMode` 已落盘为 `scroll`，不会自动卡死。

---

## 6. 验证（浏览器自动化，改后）

### 6.1 已实测通过

| 项 | 探针/操作 | 读数 | 判定 |
|---|---|---|---|
| **M1 详情页不再被列布局裁掉** | 偏好 `paged` 持久化后点书架书 → 详情页 | `.se-body` class **只有 `se-body`**（无 `se-paged`）；`scrollWidth === clientWidth === 918` | ✅ 修复 |
| **入口可用** | 设置 → 阅读 → 阅读视图模式 选「分页」 | `localStorage['yuedu-reader-view-mode:v1'] = 'paged'`；切到分页档后「翻页动画」下拉才出现 | ✅ 持久化 |
| **正文页分页几何正确** | 进入阅读 | `se-body se-paged se-paged-0`；`scrollWidth 25726 / clientWidth 918`；页码条 `1 / 15`；步进 1772 | ✅ |
| **列容器真的可横滚** | 把 inline `scroll-behavior` 临时改成 `auto`，`el.scrollLeft = 600` | 立即读回 `600`（写后保持） | ✅ 容器与写入路径都正常 |
| **逃生口 `Ctrl+Shift+M`** | 阅读态派发 keydown | `viewMode: "scroll"`；`.se-body` 去掉 `se-paged`；inline `column-width` 清空；页码条消失 | ✅ 端到端可用 |
| **M2 反馈环已断** | 代码路径 | `onPageScroll` 分页分支**不含任何写操作**（只读 `scrollLeft`）；`applyPagedMetrics` 有幂等短路 | ✅ 静态确认 |

### 6.2 本环境未能量到的一项（写明原因，不当成通过）

「按 `→` 后页面**位移**」这一项在自动化浏览器里量不到：该标签页被 Chromium 判为
**offscreen / renderer throttled**（截图工具直接报 `the browser tab may be offscreen or the renderer is throttled`），
`scroll-behavior: smooth` 的滚动动画**不产生帧** ⇒ `scrollLeft` 停在 0，而 `curPage` 是同步写入的 ⇒ 页码 +1。
现象是「页码变了、画面没动」，与本轮修掉的 M2 表象相同但**成因不同**：

| | M2（已修） | 本环境 |
|---|---|---|
| 主线程 | 被多列重排打满（一次 evaluate 46s、截图失败） | 空闲（10s CPU 采样 delta≈0） |
| 病因 | 每次 scroll 都写 inline 列几何 ⇒ 自激重排 | 无帧 ⇒ smooth 动画不推进 |

**判据**：同一元素上把 `scroll-behavior` 临时改成 `auto` 后 `scrollLeft` 写入立即生效（6.1 第 4 行）
⇒ 容器、`scrollWidth`、`gotoPage` 的写入路径都正常，剩下的只是「动画没帧」。
因此**翻页位移必须由用户在可见窗口里确认**（本轮不把它记成「已验证」）。

### 6.3 验收口径（交回用户）

1. 设置页选「分页」后重开应用 → 点书架书：**详情页是正常滚动布局**，没有横向滚动条；
2. 进正文后 `←/→`（或点正文左右侧）**画面整页切换**，页码跟着变；
3. 点标题栏「⋯ 更多」菜单能开（能点「样式」）；
4. `更多 → 样式 → 动画` 改回滚动，或直接按 `Ctrl+Shift+M`，都能回到滚动；
5. 重启后仍是滚动（逃生口已落盘）。

---

## 7. 顺带确认的 D9 自动滚动验收点（代码层）

| 用户判据 | 代码事实 | 结论 |
|---|---|---|
| 速度 0.5~4 px/帧（≈30~240 px/s） | `setAutoScrollSpeed` 夹到 `[0.5,4]`；滑块 `min=0.5 max=4 step=0.5`；文案实时换算 `≈{{speed*60}} px/秒` | ✅ |
| 六条必停：滚轮/点击/按键/换章/切分页/朗读中 | 滚轮 `@wheel.passive`、触摸 `@touchstart.passive` ⇒ `onAutoScrollUserInput`；`onKey` 首行 `stopAutoScroll`；换章/卸载 ⇒ `stopAutoScroll`；`watch(isPaged)` 停。**两处缺口**：① 「点击」没接（`.se-body` 上没有 click/pointerdown 的停表挂点）；② 「朗读中」只在 `toggleAutoScroll` 里**拒启**，没有 `watch(al.isPlaying)` ⇒ 先开自动滚动再点朗读，自动滚动不停 | ⚠️ 4/6，点击 + 朗读中待补 |
| 到章末停且不自动跳下一章 | `tickAutoScroll` 里 `scrollTop+clientHeight >= scrollHeight-1` ⇒ `stopAutoScroll()` + toast | ✅ |
| 速度存 localStorage 重开仍在 | 键 `yuedu.reader.autoscroll.speed`，`loadAutoScrollSpeed()` 读回并校验范围 | ✅ |
| 匀速而非按行对齐 | 按帧间隔换算 `speed * (dt/16.67)`，`dt` 夹 50ms；直接 `scrollBy`，无按行吸附 | ✅ |
