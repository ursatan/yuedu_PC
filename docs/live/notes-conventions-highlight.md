# 项目约定（界面·阅读）：高亮样式 vs 全局下划线 / 六种形状 / 两套浮层

> 主题分册（`#263` 2026-10-06）：从 `notes-conventions-ui.md` 拆出。通用界面约定见
> [`notes-conventions-ui.md`](notes-conventions-ui.md)；全文快照 → `../archive/notes-conventions-ui-full-20261006.md`。
> 索引见 [`agent-notes.md`](agent-notes.md)。

## 「高亮的样式」与「阅读样式的全局下划线」是两套东西，互不读写

（`#256`，2026-10-04）：· **全局下划线** = `GlobalReaderPrefs.underlineMode/underlineColor/underlineWidth/
underlineDistance`（`#164` 移植），作用在**整行正文 / 标题**上，画在 `.rd-content p` 上；· **高亮样式** =
**每条高亮自己的** `BookHighlight.style`（自由 JSON 串），画在那个 `.rd-hl` span 上。⇒ 高亮的下划线**只读自己的
样式**；反之改高亮也**不动**全局。用户 `#256` 原话就是「独立一套配置（不与全局下划线混用）」。
★ 配套新机制：**`GlobalReaderPrefs.highlightLastStyle`**（上游 `PreferKey.highlightLastStyle`）= 新建高亮**沿用
上次那套**；空则回落 `HIGHLIGHT_STYLE_DEFAULT`（上游 `visibleHighlightStyle()`）。它**故意不进**
`READ_STYLE_KEYS` —— 那是「每本书可覆盖」的白名单，而「上次样式」是**应用级**偏好。
★ 单测锁法：**只有底色时不许产出任何 `text-decoration*`**（一旦有人把全局下划线接进来当默认值就会红）。

## 两套浮层必须有各自的关闭时机，不能共用一个 `hideXxx()`

（`#256`）：本仓的「选区菜单」与「高亮动作栏」曾共用 `hideSelMenu()`。而 `onDocMouseUp` 的「选区空了就收
面板」会在**点一下高亮**之后触发（点击本身就会清空选区）⇒ 把**刚弹出来的动作栏**又收掉（用户观感＝闪一下
就没）。⇒ 规矩：**一个浮层一套收起函数**（`hideSelMenu()` / `hideHlMenu()`），再在「新的一次 mousedown /
换章 / 关浮层」这几处**显式**一起收。★ 另一半同样重要：`onDocMouseDown` 里要**跳过浮层自身**（`.rd-selmenu` /
`[data-hl-menu]`）—— 元素若在 `mousedown` 与 `mouseup` **之间**被移除，浏览器**不再派发 `click`** ⇒ 浮层里
所有按钮都会变成「点了没反应」。

## 六种高亮形状靠 `border-radius` / `linear-gradient` 近似，不是路径绘制

（`#256` 起，`#258` 补齐 6 种）：· **铺法类**：`rectangle` = 铺满；`half` / `baseline` = **只铺一条带** ⇒ 只能用
`background-image` 的 `linear-gradient(to bottom, …)`（`background-color` 永远铺满整个盒子）⇒ 这两条形状**必须
把 `background-color` 留空**，否则整块盖住带子。带子边界按 content-area 比例近似（30% / 82%~96%），上游是按
`baseline ± textSize/dp` 精算的（`HighlightGeometry.fillBand`）。· **圆角类**：`rounded` = `3px`；
`pill` = `999px`（浏览器会自动收窄到短边一半 ⇒ 细长盒子自然成胶囊，**不需要 padding**）；`marker` = 四角**不等**
圆角 + 1px 纵向 padding（模拟笔尖扫过的痕迹）。
⚠️ 上游 `HighlightGeometry` 是自绘路径，Web 端没有等价物 —— 如实注明，别当成 bug。
⚠️ 形状数值在 `ReaderOverlay.vue` 与 `HighlightStyleDialog.vue`（预览条）里**各有一份**（`scoped` 样式不能跨
组件继承）⇒ **改形状要改两处**，已在两边都写明。

## 删除线不走 `text-decoration`，走 `background-image`

（`#258`）：CSS 的 `text-decoration-color` / `-style` / `-thickness` 是**整条装饰线共用**的 ⇒「灰删除线 + 红波浪
下划线」会被串成同色同型；而上游**各画各的**（`HighlightDraw.kt:189-241` 分别取 `underline.color` /
`strike.color`）⇒ 删除线改用 `linear-gradient(c,c)` + `background-size: 100% 1.5px` + `background-position: 0 50%`
（1.5px = 上游 `defaultStrokeWidth`）。★ 多层 `background-image` 时**层序与 `size`/`position`/`repeat` 必须一一
对应**，且**先写的在上层** ⇒ 删除线排在底色带之前。

## 着重号 / box / shadow / 字体

- ★★ **着重号与下划线互斥，判据严格照抄上游 `TextColumn.kt:95` 的 `underline == null`** —— **不是**「下划线会
  不会真画出来（`width > 0`）」。对话框在下划线开启时**禁用该开关并说明原因**（不是「点了没反应」）。渲染用
  CSS 原生 `text-emphasis`（`dot` / `under`）。
- ★ **`box` 必须带 `box-decoration-break: clone`**：默认 `slice` 在跨行时只画首尾两侧，而上游是**每行各画一个
  完整框**（按行内 run 画）。
- ★ **`shadow` 字段缺失回落「默认值 3/2/2」而不是 0**（0 在 Android 侧 `setShadowLayer` 根本不画 ⇒ 用户「开了
  没反应」）；**外发光 = 偏移归 0**（上游同一个通道，没有单独的 glow 字段）。
- ★ **字体：本仓字段叫 `fontFamily`（字体族），刻意与上游 `fontPath` 不同名** —— 上游装的是**本机字体文件**且
  换字体后用 `preserveTextAdvance` 保持整行宽度（浏览器没有对应物）；同名不同义会静默失效。值是**白名单**
  （`font-family` 正是「用户数据 → CSS」的注入面）。
