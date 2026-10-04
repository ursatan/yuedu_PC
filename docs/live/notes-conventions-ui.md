# 项目约定（界面）：主题 / 封面 / 发现页 / 列表项

> 本文件由 `docs/live/agent-notes.md` 于 2026-10-02 按主题拆出（`#213`）——**原文搬运，未删信息**。
> 索引见 [`agent-notes.md`](agent-notes.md)；纪律总纲见 [`memory.md`](memory.md)；工具/命令见 [`handover-manual.md`](handover-manual.md)。

## 项目约定（用户拍板）
- ★★ **「主题」是三层，不是一件事**（用户 2026-09-30 纠错，我此前混成一件）：
  ① **主题模式** `AppConfig.themeMode`（0 跟随系统 / 1 亮色 / 2 暗色 / 3 墨水屏）·
  ② **主题**（**界面**用）`ThemeConfig.Config`（**9 字段**：themeName / isNightTheme / primaryColor /
  accentColor / backgroundColor / bottomBackground / transparentNavBar / backgroundImgPath /
  backgroundImgBlur）+ `assets/defaultData/themeConfig.json`（**默认 4 套**：默认/典雅蓝/黑白/A屏黑）
  + 封面配置 `CoverConfigFragment.kt`（默认封面日/夜 · 显示书名 · 显示作者 · 横排 · 保留标点）·
  ③ **阅读样式**（**阅读界面**用）`ReadBookConfig.Config`（`ReadBookConfig.kt:868`，**脚本实数 80 字段**）。
  ⚠️ `assets/defaultData/readConfig.json` 只有 **46 键**，是**旧快照**，**不能当字段表**。
  Android 专属**不照抄**：`launcherIcon` / `welcomeStyle` / `transparentStatusBar` / `immNavigationBar` /
  `barElevation` / `fontScale` / `bottomBarSkin` / `wallpaperColorFollow`。
  归属：主题与阅读样式全字段 = **Phase 3**（`#163` / `#164`）；`#145` 只交付了「主题模式 + 9 项阅读样式」。
- ★★ **「封面」的口径（用户 2026-10-01 亲口定义，务必记牢）**：
  **「封面」仅指封面图片那块画布本身，不包含图片下方那几行字**（书名/作者/最新章节/时间）。
  这两件事**互不干涉**，各页面自己渲染下方信息。
  封面图片的四条规则（对齐上游 `CoverImageView.kt:199-227` 的 `onDraw` 判据）：
  ① 源站给了封面**且加载成功** ⇒ 画真图、**封面上不画字**；
  ② 源站**没给**地址 ⇒ 默认封面占位、**画书名 + 作者**；
  ③ 给了地址但**加载失败** ⇒ 回落默认封面、**画书名 + 作者**；
  ④ 用户开「强制使用默认封面」⇒ 默认封面占位、**画书名 + 作者**。
  ⚠️ **反面教训（`#172` 已撤销）**：我曾按「有没有真封面」去联动隐藏下方信息 ⇒
  用户看到「有封面的书，下面的书名作者全没了」。**下方信息恒显示，不许再引入这类联动。**
  同理**不要给 `CoverImage` 加 `plain` 之类的「禁止画字」开关** —— 那正是当初为绕开重复而加的。
  统一入口 `apps/web/src/components/CoverImage.vue`（头部注释有规则表 + 上游逐条出处），
  **规则只此一份**，各页面不许自己写 `<img v-if=cover>` / `.poster.ph`。
- ★ **生成封面的文字排版＝竖排，逐字数值已对标上游 `CoverImageView.kt`（`#181`）**：
  纯函数在 `apps/web/src/styles/ui-theme.ts`：`coverTitleColumns`（`:80-92`）· `coverTitleColumnStartY`（`:94-98`）
  · `coverTitleColumnOffsets`（`:100-135`，逐字推进 Y 游标 + 换列判据）· `coverTitleLayout` · `coverAuthorLayout`；
  作者规则 `:404-420`（`textSize=W/10`、`startX=W*0.8f`、`startY=max(H*0.95-字数*字高, H*0.3f)`）。
  ★★ **必须用 `ResizeObserver` 实测像素宽高喂进去 —— 不许用固定比例**：发现页 2:3、影院 3:4，
  固定比例会算错列数（与上游 `renderWidth/renderHeight` 同构）。横排不涉逐字决策 ⇒ 摆位走 CSS，
  但**字号/顶距自 `#186` 起由 `coverHorizontalLayout`（TS）算好后内联 CSS 变量**（16:10 需按高度约束缩字号）。
  验收看 `tests/cover-layout.test.ts`（纯函数 18/18）+ `scripts/probe-176-177-cover.mjs`（真浏览器 30/30）。
  ⚠️ `CoverImage` 里 `.cv-col-t`（书名列）/ `.cv-col-a`（作者列）**不能合并** ——
  探针读「封面书名」时会把作者字算进去导致比对永远不相等。
- ★★ **封面的四条 `#186` 硬规则（2026-10-01，用户附三张截图实测）**：
  ① **封面元素的占位底色只准写 `background-color` 长写** —— `background:` 简写会重置
  `background-size/position`，而它与 scoped `.cv-gen[data-v-x]`（底图缩放靠它）**同为 (0,2,0) 特异性、
  谁在样式表里靠后谁赢** ⇒ 简写一写就是「默认封面只露左上角」。已有**源码级护栏测试**
  （`cover-layout.test.ts` 末条，5 处封面元素；取规则体要**花括号计数**，注释嵌 `{}` 会让 `indexOf('}')` 截断）。
  ② **封面容器比例必须 = 底图 2:3**（600×900）：不符 ⇒ `cover` 居中裁切 ⇒ 装饰横线相对位置漂移
  （「有的高有的低」）。底图装饰线实测：上 0.034~0.091、下 0.930/0.938/0.955。列表封面 `84×126`。
  ③ **作者底线 = `COVER_AUTHOR_BOTTOM 0.92`**（上游 0.95 是给 4:3 容器定的，cover 裁切后装饰线落
  0.983H；本仓 2:3 零裁切线在 0.930H ⇒ 0.95 必越线）。且**占位/截断必须用渲染行高口径**；
  凡「决策按 A、渲染按 B」的布局，列顶要减 `字数×(B-A)`（否则字多的列下坠、底部对齐被破坏）。
  ④ **横屏容器（实测 `w/h>1.2`）强制横排**（用户拍板），字号走 `coverHorizontalLayout`
  （宽/档位 与 高度约束取 min —— 16:10 按宽取字号 4 行必溢出）；竖版容器下与旧 CSS 口径逐值一致。
- ★★ **封面的字距是 CSS 独有的问题，上游没有、也不该照抄**（`#184`，用户 2026-10-01 亲口指出的
  「竖排下方字压上方字」+「横排字挨着字、字上端离装饰线太近」）：
  上游 `Canvas.drawText` **逐字**绘制、**没有行高/字距概念**（两字间距就等于 `textSize`），
  本仓竖排用 CSS 就必须自己补 ⇒ `ui-theme.ts` 两个常量：
  **`COVER_CHAR_GAP = 0.16`**（字与字的净空 em；取值＝浅色宣纸底那圈 `text-shadow` 的外扩 ≈0.165em，
  再大会提前触发换列阈值导致列数变多）· **`COVER_COLUMN_GAP = 1.18`**（列步进；列间净空 ≈0.18em；
  副作用＝作者列固定 `0.8W`，步进 1.0→1.18 使列数上限 6→5 ⇒ **长书名末列不再撞作者列**）。
  ★ **分列决策必须仍用 `textSize×1.2`（`textHeight`）** —— 用带净空的 `renderLineHeight` 会让列数与 Legado 不一致。
  两个值都由 `coverTitleLayout` 返回，模板内联 `line-height`（`.cv-col` 里**别再写 `line-height: 1`**）。
  横排同理：`letter-spacing: 0.14em` + **同值 `text-indent` 补偿**（否则末字被推出边界）；
  首行 `margin-top` 用 **16%**（上游 0.1 是给 4:3 竖版封面设计的，横屏卡片顶部有装饰花纹，9% 正好压在上面）。
  ⚠️ **调效果只改这四个魔数**（两个常量 + `letter-spacing` + 16%），**别动 `coverTitleColumns`**。
- ★ **发现页内容区布局三态：`grid` / `list` / `wide`，持久化在 `utils/discover-view-mode.ts`**
  （`#184`）：`list` 用 `grid-template-columns: repeat(auto-fill, minmax(300px,1fr))` ——
  ★ **刻意不用 CSS `columns`**（它先填满一整列再流向下一列、各列底部参差＝「不均匀的瀑布」，
  而用户要的是「每列按列表样式」＝按行铺满的规整网格）；grid item 默认 `min-width:auto`，
  **必须显式 `.item-card { min-width: 0 }`** 否则长标题把列撑变形；`wide` 只把封面改 `aspect-ratio: 16/10`、
  **复用同一份卡片结构**（`#172` 教训：不许复制第二套）。
  ★ 持久化键**不含 `kind`** —— `viewMode` 是浏览偏好不是该源状态，按 kind 分存会「书院选了列表、切影院又变多列」。
  ★ **必须白名单校验** —— localStorage 是外部输入（控制台手改 / 旧版本残留），
  一个非法值会让三个 `v-if` 全落空 ⇒ **内容区整块空白且不报错、控制台干净**（铁律 3 的静默兜底典型）。
- ★ **列表项的作者在 `payload.author`，不在顶层 `author`**（用户 2026-10-01 第三次踩）：
  `UnifiedItem`（`packages/core/src/contract/types.ts:92-110`）**没有 author 字段**，
  引擎把作者写在 `payload` ⇒ 传 `it.author` **不报错但恒为空串**，表现为「默认封面永远画不出作者」。
  统一读法 `utils/list-item.ts` 的 `itemAuthor(it)` / `itemLastChapter(it)`；
  源没给作者就**留空，不许拿 `subtitle` 顶替**（`DiscoverView.vue:399-403` 记着「作者位串位」的教训）。
- ★ **列表项的作者在 `payload.author`（续）** —— 引擎侧同类坑：图片解密脚本要的是
  `result.readAllBytes()`（**InputStream 语义**），只给裸 `Uint8Array` 会抛 TypeError
  （猕猴桃漫画/漫蛙的 AES 封脚本全中招）。修法 `core/src/selector/image-bytes.ts` 的 `asImageStreamResult`。
- ★ **浮层菜单的「一级 / 二级」约定 + 朝向必须量**（`#255`，2026-10-04）：
  **一级只放最常点的几枚，其余收进「更多」**；但★ **收进去 ≠ 没有** —— 功能一个不少，
  只是不再平铺（横排 9 枚会把菜单撑到比正文还宽，且越靠右越难瞄）。上游同样的分界是
  `res/menu/content_select_action.xml` 里的 `app:showAsAction="never"`（Android 溢出菜单）。
  ① **一级的判据 = 浮层容器的「直接 button 子级」** ⇒ 一级按钮**不许**为了做定位基准被包进额外元素
  （`#255` 第一版把「更多」包进 `<span>` 做 `position:relative`，探针当场抓到「一级 5 项 vs 6 项」）。
  定位基准用**容器自身**（`.rd-selmenu` 带 `transform` ⇒ 天然是定位容器；
  子下拉 `right:4px` = 容器 padding 内侧 = 末枚按钮右缘）。
  ② ★★ **子下拉的朝向/位置要「量」，不能用估计值推断**：菜单本体「在选区上方 / 下方」的判据是
  `rect.top < SELMENU_H + 12`（**常量估计值** 34 ⇒ 46px），于是 `selTop ∈ [46, ~160]` 这条带里
  「菜单在上、可上方只够放菜单、放不下子下拉」⇒ 写死「子下拉跟着朝上」会被视口裁掉（实测 -15px），
  「放不下就往下翻」又会**压住刚选中的字**。正解：先按背离选区渲染 → `nextTick` 量**实际矩形** →
  放不下就把**整组**挪到选区另一侧；两侧都放不下才保持不动 + `console.warn` 留痕（铁律 3）。
  匹配的探针断言：四边都在视口内 + 背离选区 + （没背离时）**翻转有据**。
  同类浮层：标题栏「更多」(`#221`/`#229`) 的定位基准同样是**按钮自己**（`rd-more-wrap`），
  规律一致 —— **基准选「元素自身」比选「整个容器」稳**。
- ★ **「高亮的样式」与「阅读样式的全局下划线」是两套东西，互不读写**（`#256`，2026-10-04）：
  · **全局下划线** = `GlobalReaderPrefs.underlineMode/underlineColor/underlineWidth/underlineDistance`
    （`#164` 移植），作用在**整行正文 / 标题**上，画在 `.rd-content p` 上；
  · **高亮样式** = **每条高亮自己的** `BookHighlight.style`（自由 JSON 串），画在那个 `.rd-hl` span 上。
  ⇒ 高亮的下划线**只读自己的样式**；反之改高亮也**不动**全局。用户 `#256` 原话就是
  「独立一套配置（不与全局下划线混用）」。
  ★ 与此配套的新机制：**`GlobalReaderPrefs.highlightLastStyle`**（上游 `PreferKey.highlightLastStyle`）
  = 新建高亮**沿用上次那套**；空则回落 `HIGHLIGHT_STYLE_DEFAULT`（上游 `visibleHighlightStyle()`）。
  它**故意不进** `READ_STYLE_KEYS` —— 那是「每本书可覆盖」的白名单，而「上次样式」是**应用级**偏好。
  ★ 单测锁法：**只有底色时不许产出任何 `text-decoration*`**（一旦有人把全局下划线接进来当默认值就会红）。
- ★★ **两套浮层必须有各自的关闭时机，不能共用一个 `hideXxx()`**（`#256`）：
  本仓的「选区菜单」与「高亮动作栏」曾共用 `hideSelMenu()`。而 `onDocMouseUp` 的
  「选区空了就收面板」会在**点一下高亮**之后触发（点击本身就会清空选区）
  ⇒ 把**刚弹出来的动作栏**又收掉（用户观感＝闪一下就没）。
  ⇒ 规矩：**一个浮层一套收起函数**（`hideSelMenu()` / `hideHlMenu()`），
  再在「新的一次 mousedown / 换章 / 关浮层」这几处**显式**一起收。
  ★ 另一半同样重要：`onDocMouseDown` 里要**跳过浮层自身**（`.rd-selmenu` / `[data-hl-menu]`）——
  元素若在 `mousedown` 与 `mouseup` **之间**被移除，浏览器**不再派发 `click`**
  ⇒ 浮层里所有按钮都会变成「点了没反应」。
- ★ **高亮形状靠 `border-radius` / `linear-gradient` 近似，不是路径绘制**（`#256` 起，`#258` 补齐 6 种）：
  · **铺法类**：`rectangle` = 铺满；`half` / `baseline` = **只铺一条带** ⇒ 只能用 `background-image` 的
    `linear-gradient(to bottom, …)`（`background-color` 永远铺满整个盒子）⇒ 这两条形状**必须把
    `background-color` 留空**，否则整块盖住带子。带子边界按 content-area 比例近似（30% / 82%~96%），
    上游是按 `baseline ± textSize/dp` 精算的（`HighlightGeometry.fillBand`）。
  · **圆角类**：`rounded` = `3px`；`pill` = `999px`（浏览器会自动收窄到短边一半 ⇒ 细长盒子自然成胶囊，
    **不需要 padding**）；`marker` = 四角**不等**圆角 + 1px 纵向 padding（模拟笔尖扫过的痕迹）。
  ⚠️ 上游 `HighlightGeometry` 是自绘路径，Web 端没有等价物 —— 如实注明，别当成 bug。
  ⚠️ 形状数值在 `ReaderOverlay.vue` 与 `HighlightStyleDialog.vue`（预览条）里**各有一份**
  （`scoped` 样式不能跨组件继承）⇒ **改形状要改两处**，已在两边都写明。
- ★★ **删除线不走 `text-decoration`，走 `background-image`**（`#258`，2026-10-04）：
  CSS 的 `text-decoration-color` / `-style` / `-thickness` 是**整条装饰线共用**的 ⇒「灰删除线 +
  红波浪下划线」会被串成同色同型；而上游**各画各的**（`HighlightDraw.kt:189-241` 分别取
  `underline.color` / `strike.color`）⇒ 删除线改用 `linear-gradient(c,c)` +
  `background-size: 100% 1.5px` + `background-position: 0 50%`（1.5px = 上游 `defaultStrokeWidth`）。
  ★ 多层 `background-image` 时**层序与 `size`/`position`/`repeat` 必须一一对应**，且**先写的在上层**
  ⇒ 删除线排在底色带之前。
- ★★ **着重号与下划线互斥，判据严格照抄上游 `TextColumn.kt:95` 的 `underline == null`**
  —— **不是**「下划线会不会真画出来（`width > 0`）」。对话框在下划线开启时**禁用该开关并说明原因**
  （不是「点了没反应」）。渲染用 CSS 原生 `text-emphasis`（`dot` / `under`）。
- ★ **`box` 必须带 `box-decoration-break: clone`**：默认 `slice` 在跨行时只画首尾两侧，
  而上游是**每行各画一个完整框**（按行内 run 画）。
- ★ **`shadow` 字段缺失回落「默认值 3/2/2」而不是 0**（0 在 Android 侧 `setShadowLayer` 根本不画
  ⇒ 用户「开了没反应」）；**外发光 = 偏移归 0**（上游同一个通道，没有单独的 glow 字段）。
- ★ **字体：本仓字段叫 `fontFamily`（字体族），刻意与上游 `fontPath` 不同名** —— 上游装的是
  **本机字体文件**且换字体后用 `preserveTextAdvance` 保持整行宽度（浏览器没有对应物）；
  同名不同义会静默失效。值是**白名单**（`font-family` 正是「用户数据 → CSS」的注入面）。
