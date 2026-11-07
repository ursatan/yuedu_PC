# 阅读器：上一章翻页 / 翻页动画 / 无限滚动 / 漫画阅读 调研

- 日期：2026-11-07
- 性质：**只读调研**，未修改任何源码；只为后续实现提供依据
- 范围：上游 `F:\legado` + 用户列出的 7 个本机项目（`legado-lyrics-overlay`、`AbyssReader`、`EdgeNovel`、`Legado-WP`、`MoRead-Windows`、`reader`、`qingye-reader`）
- 口径：没有实现的能力一律写「未实现」，不做推测
- 文档位置：`docs/ref/`（不受 live 7500 字符限制）

## 0. 速查

| 问题 | 上游 Legado 结论 | 本仓现状 |
| --- | --- | --- |
| Q1 第 N 章首页再往前翻 | 落到**上一章的最后一页**；上一章未排版完成时**忽略本次翻页**；第 1 章首页 Snackbar「没有上一页」 | 工作区已有 `#244 / #829` 修法（上一章末页）；用户实机仍复现，需先排除旧构建与静默失败分支 |
| Q2 翻页动画 | 5 档：覆盖 / 滑动 / 仿真 / 滚动 / 无动画；引擎是自绘 `PageView` + Canvas 位图，触摸拖动驱动进度 | 工作区已有 `#830`：4 档是**四套几何**（纯 CSS `transform`）；仿真为 `perspective + rotateY` 近似，非真卷曲；尚无拖动进度 |
| Q3 无限滚动 | 「滚动」档**本身就跨章**：边界触发 `moveToPrev/Next` 并用 `pageOffset ± pageHeight` 补偿，无像素阈值、无独立开关 | 滚动模式到章末即停，未做自动续章；本轮要加的是**开关 + 跨章拼接 + 锚点补偿** |
| Q4 漫画 | 竖排条漫连续 + 横排分页 + 双击/双指缩放 + 预载 N 张 + 逐图重试 + 相邻三章平铺无缝跨章 | 已有竖排条漫（占位/重试/懒加载/SINGLE 吸附），缺缩放、预取、分页、跨章预载 |

---

## 1. Q1：上一章翻页（当前 bug 的直接依据）

### 1.1 上游语义（结论）

1. **落点是「上一章的最后一页」，不是上一章首页。**
2. 动画开始前，待进入页面直接取 `prevChapter.lastPage`；动画结束才真正切章。
   - `F:\legado\app\src\main\java\io\legado\app\ui\book\read\page\provider\TextPageFactory.kt:124-144`
     `override val prevPage` → `prevChapter.lastPage`。
3. 真正切章时把阅读位置写成**上一章末页的读取位置**：
   - `F:\legado\app\src\main\java\io\legado\app\model\ReadBook.kt:1035-1070`
     `moveToPrevChapter(..., toLast: Boolean = true)`；
     `durChapterPos = if (toLast) prevTextChapter?.lastReadLength ?: Int.MAX_VALUE else 0`（第 1046 行）。
   - `lastReadLength` 来自 `TextChapter.lastReadLength`（`TextChapter.kt:77`），即末页终点；再经 `getPageByReadPos` 解析回末页。
4. **上一章还没加载完怎么办：忽略本次翻页，不等待、不转圈。**
   - `TextPageFactory.kt:67-88` `moveToPrev`：
     ```kotlin
     if (pageIndex <= 0) {
         if (currentChapter == null && prevChapter == null) return false
         if (prevChapter != null && prevChapter?.isCompleted == false) return false   // 74-76
         ReadBook.moveToPrevChapter(upContent, upContentInPlace = false)              // 77, toLast 默认 true
     }
     ```
   - 这里只判「上一章对象存在但排版未完成」。如果上一章对象根本为 `null`，会照常切章并触发加载；加载期 `curPage` 退化为「只有章节标题的占位页」（`TextPageFactory.kt:90-99`），只有 `isRefreshingResources` 时才显示「数据加载中…」（同文件 14-15 行）。
   - 结论：**邻章已存在但未排版 = 静默吞掉翻页**；邻章不存在 = 切章 + 标题占位页，等排版完成。
5. **第 1 章首页再往前翻：明确提示，不静默。**
   - `F:\legado\app\src\main\java\io\legado\app\ui\book\read\page\delegate\PageDelegate.kt:160-170`
     `hasPrev()` 为假时 `snackBar.setText(R.string.no_prev_page)`；字符串见 `res/values/strings.xml:572`。
   - `hasPrev()` 的判据是 `hasPrevChapter() || pageIndex > 0`（`TextPageFactory.kt:17-20`）。

要点：**「上一章末页」是唯一正确的落点语义**；「无反应」在上游只可能来自两个分支：邻章未排版被 `moveToPrev` 拒绝（74-76），或已经到了全书开头而 UI 没给提示。

### 1.2 依据索引

| 依据 | 位置 |
| --- | --- |
| `prevPage` = 上一章末页 | `TextPageFactory.kt:124-144` |
| 切章落点 = 末页读取位置 | `ReadBook.kt:1035-1070`（1046 行） |
| 上一章未排版 → `return false` | `TextPageFactory.kt:70-77` |
| 第 1 章首页 → Snackbar | `PageDelegate.kt:160-170`、`strings.xml:572` |
| 动画结束落地 | `ReadView.kt:929-942` `fillPage(direction)` → `moveToPrev` |
| 横向翻页动画 | `HorizontalPageDelegate.kt:159` `prevPageByAnim` |

### 1.3 本机 7 项目对照

| 项目 | 上一章首页再往前翻的落点 | 上一章未加载完 | 第 1 章首页 | 是否与上游一致 |
| --- | --- | --- | --- | --- |
| `EdgeNovel` | **上一章最后一页**：`paged_reader.dart:460-462` 置 `_landAtEnd = true`，`_rebuild` 时 `initial = _pages.length - 1`（687-695） | **保留当前页画面**：旧页图一直显示到新章排版完成（`paged_reader.dart:558-560`） | 静默（`chapterIndex > 0` 才 `r.prev()`） | 落点一致，提示缺失 |
| `Legado-WP` | **上一章最后一页**：`Views\ReaderPage.xaml.cs:447-461` `PrevPage()` 置 `_prevChapterToLast`，排版时 555-558 取末页 | 显示「正在加载…」（`ReaderPage.xaml.cs:509-510`） | 静默（`PrevPage` 无 else 分支） | 落点一致 |
| `MoRead-Windows` | **上一章最后一页**：`ui\app.js:3138-3140` `R.page = 99999` 后 `loadChapter(ci-1,-1)` 夹到末页 | 行内「加载中」，失败给重试 | toast「已经是第一章」（3140） | 一致 |
| `reader` | 左右分页：**上一章末页**（`ReaderView.vue:1675` 调 `markLandOnPrevChapterLastPage()`，定义在 1693）；连续滚动：**章首** `scrollToTop('instant')` | 分页等 `loadChapter`，滚动显示占位 | 静默 | 分页一致；滚动属另一种模式 |
| `qingye-reader` | **上一章末页**：`pages\ReadBook.ets:22106-22117`，`toLastPage` 时用 `Number.MAX_SAFE_INTEGER` 作「末页」哨兵 | 有加载态与相邻章 loader | toast「已经是第一章」（`22110`）/漫画「第一话」（`3074`） | 一致 |
| `AbyssReader` | **上一章首页**：`composables\useChapterContent.ts:328-329` 只 `chapterIndex - 1` 并把 `scrollPercent = 0` | `loadChapter` Promise，有 loading | 静默 | **不一致（是它的偏差）** |
| `legado-lyrics-overlay` | 章首：`modules\web\src\views\BookChapter.vue:60-77` 的 `toPreChapter` 直接换章 | 章节加载占位 | 无提示 | 不是分页器，不参与结论 |

> 结论：本机有 4 个项目（EdgeNovel / Legado-WP / MoRead / qingye）独立收敛到「上一章末页」，`AbyssReader` 是唯一把落点做成章首的（属偏差，不建议参考）。
>
> 补充：`reader` 在 `ReaderView.vue:1672-1674` 留有一段与当前 bug 完全同型的注释——「不标记的话 `prevChapter` 会走 `scrollToTop` 把索引清 0，新章第 0 页是标题页，于是往前翻看起来像没动（用户反馈的正是这个：翻上一页还是标题页）」；它对应本仓「重建分页后落在 0 页」这一类残留风险（见 1.4 排查第 3、4 条）。

### 1.4 本仓现状与「实机仍无反应」的排查顺序

本仓工作区（未提交）已经存在与上游同语义的修法：

- `apps\web\src\components\ReaderOverlay.vue:506-541` `prevChapterToEnd()`：
  先 `await` 邻章加载，再 `paged.cancel()` + 重建分页，最后 `gotoPage(pageCount.value)`（内部夹到末页，见 540 行），并复位 `pendingTailFor`。函数注释明确写的是 `#244 / #829`「上一章末页」。
- `apps\web\src\components\ReaderOverlay.vue:547-550` `onPagePrevClick()`：`turnPage(-1)` 返回 false 时回落 `prevChapterToEnd()`（注释特别说明不能用 `||`，否则两侧都会求值、一边翻页一边切章）。页内点击区（2237）也走同一入口。
- 翻页胶囊模板在 `4830-4844`（左键 `@click="onPagePrevClick"`，已不再因 `curPage <= 1` 禁用；右键的禁用同时看 `chapterIdx >= totalCh - 1`）。注意 4825-4826 的注释还写着「第 1 页时左箭头就是灰的」，是修复前残留，落地时应一并改掉，避免误导。
- 键盘 ↑/← 也已回落 `prevChapterToEnd()`（`ReaderOverlay.vue:3690`）。

因此「第 5 章首页点上一页无反应」在**旧代码**里的根因是确定的：胶囊按钮按 `curPage` 判定 disabled，且点击只调 `turnPage(-1)`，没有跨章回落。若打上新构建仍复现，按这个顺序查：

1. **构建是否真的是新代码**（`pnpm --filter web build` 有新 dist；桌面端跑的是旧 bundle / 未重启进程）。实机加载的是打包产物，不是 dev server。
2. `prevChapterToEnd()` 的静默失败分支：`runPagedRebuild()` 两次都返回 false，或 `pagedActive` 为 false 时直接 `return`（`ReaderOverlay.vue:539`），`pendingTailFor` 已清但**没有任何用户反馈**，表现为「点了没动静」。
3. `pendingTailFor` 在特定路径未复位：526 与 537 行两处 `if (pendingTailFor.value !== target …) return` 本身不复位，但 4394 行有 watcher（`r.chapter?.title` 变化时清空）兜底，所以「用户跳去别的章」不会卡死；仍可能卡的是「`pendingTailFor` 仍等于 target、但重建被更晚的一次取代且第二次 `runPagedRebuild()` 落到 539 行」——此时 538 行已清空，表现为静默无反馈（归到第 2 条）。排查时以「加载遮罩是否常驻」（4792）为判据。
4. 邻章加载 `await` 期间 `r.chapterIdx` 已变但 `paged` 未重建，`gotoPage` 被夹成 0（末页没生效）。

### 1.5 可移植性 / 建议实现要点

- **禁用条件只按「整本书第一页」**：`chapterIdx <= 0 && curPage <= 1` 才禁用；章首页必须可点，且点击必须跨章到末页。
- **落点统一**：`lastPageOf(chapterIdx-1)`；不要用「上一章首页」。
- **异步两段式**：先加载邻章正文 → 用离屏测量得到页数 → `goToPage(末页)`。测量前不要渲染「第 0 页」，否则会闪一下首页。
- **加载期反馈**：本仓已有 `se-paged-wait` 遮罩（`pendingTailFor !== null` 时显示「正在加载上一章…」，`ReaderOverlay.vue:4792`），保留即可；建议加 300ms 延迟显示，避免快缓存时闪一下。
- **首尾边界给提示**：现有 `prevChapterToEnd()` 在 `chapterIdx <= 0` 时已 toast「已是第一页」并做边缘闪光（`ReaderOverlay.vue:508-514`），与上游 `no_prev_page` 对齐，保持即可；不要因为改成跨章回落而丢掉这个提示。
- 滚动模式的上一章：不是「跳到上一章顶部」，而是滚到上一章**末页底部的等价位置**（见 Q3 的锚点补偿）。

---

## 2. Q2：翻页动画

### 2.1 上游 5 档枚举

`F:\legado\app\src\main\java\io\legado\app\constant\PageAnim.kt`：

| 值 | 名称 | 几何模型 | Android 实现 | 关键文件 |
| --- | --- | --- | --- | --- |
| 0 | 覆盖 Cover | **NEXT：旧页滑走、新页固定在底层被揭开**（当前页 `translateX(-width)`，下一页按 `clip` 逐渐露出）；**PREV：上一页从左侧滑入，压在静止的当前页上** | Canvas 截图位图 + `withClip` + `withTranslation` + 30px 阴影渐层 | `CoverPageDelegate.kt:24-55`（NEXT 用 `withClip(width + offsetX, 0, width, height)` 只露新页，旧页 `withTranslation(distanceX - viewWidth)`） |
| 1 | 滑动 Slide | **两页一起位移**：新页从右侧进入、旧页同时向左退出，两者保持同一偏移 | 两张位图以同一个 `distanceX` 绘制，彼此相差一个 `viewWidth` | `SlidePageDelegate.kt:34-57`：PREV 时 `cur` 在 `distanceX + width`、`prev` 在 `distanceX`；NEXT 相反 |
| 2 | 仿真 Simulation | **卷曲翻书**：折角由两条二次贝塞尔曲线构成，露出书脊背面与阴影 | 自绘 `Path`：`clipPath` / `clipOutPath` / XOR 三段区域 + 正反面 `ColorMatrix` + 阴影渐层；逐帧重绘位图 | `SimulationPageDelegate.kt:303-310`（背面）、`363-367`+`400-404`（翻起页正/反）、`469-473`（阴影区）、`493-504`（折角 `quadTo`） |
| 3 | 滚动 Scroll | **没有翻页感**：整页内容纵向连续位移，像长图 | `curPage.scroll(offset)`，`Scroller` + fling，按页高步进并保留一行重叠 | `ScrollPageDelegate.kt:26-120`、`ContentTextView.kt:204-241` |
| 4 | 无动画 None | 瞬时切换 | 直接 `fillPage` | `NoAnimPageDelegate.kt` |

共性：

- 所有档位都由 `PageDelegate` 家族 + `Scroller` 驱动，**手指拖动直接决定进度**，松手后 `startScroll(...)` 补完剩余距离；动画 `onAnimStop` 才真正 `fillPage(direction)`。
- 位图都在 `curRecorder / prevRecorder / nextRecorder` 里预截，绘制时不重新排版。
- 页眉/页脚不参与翻页（`ReadView` 单独绘制）。

### 2.2 本机 7 项目对照

| 项目 | 实现了什么 | 手法 | 备注 |
| --- | --- | --- | --- |
| `EdgeNovel` | 滚动 / 左右分页 / **真·仿真卷曲** | Flutter `CustomPainter` + `drawVertices` 三角网格，贴图随圆柱折面变形，逐帧重算顶点 | 6 项目里唯一真卷曲；Web 复刻需 canvas/WebGL 网格，成本高 |
| `qingye-reader` | **6 档**：无动画 / 平移 / 淡入 / 叠页 / 仿真 / 3D 仿真 | ArkTS Canvas 双贴图折叠，每帧只画两次贴图；单双页共用 | 最完整，可作「分档产品定义」参考 |
| `Legado-WP` | 上下滚动 / 平移覆盖 / 翻页动画 | `TranslateTransform` + `DoubleAnimation`（覆盖线性、翻页 quadratic ease-out 滑入） | 翻页档只是近似，不是真卷曲（`Views\ReaderPage.xaml.cs` 动画段） |
| `reader` | 仅横向滑动 | 每页 `translate3d`，整页轨道位移；普通翻页有时长，大跨度瞬时定位 | `views\ReaderView.vue:1445-1469`、`1526-1549` |
| `MoRead-Windows` | 只有滚动 / 翻页两档；翻页动画 = 260ms 淡入 + 26px 位移 | CSS opacity + translate | `ui\app.js:2783-2792` |
| `AbyssReader` | **未实现**（滚动容器瞬时换章） | — | — |
| `legado-lyrics-overlay` | **未实现**（只有普通滚动） | — | — |
| 本仓 | **4 档四套几何（`#830`）**：0 覆盖=上层落点页滑入、旧页被 keyframes 按住；1 滑动=两页同轨位移；2 仿真=`perspective(1400px) rotateY(-70deg)` + 静态页边阴影；3 滚动=线性匀速；4 无动画=瞬切 | 纯 CSS `transform/opacity` + 角色类 `se-pg-in/se-pg-out`；翻页窗口内零测量、零重排 | `ReaderOverlay.vue:6033-6098`（样式与 keyframes）、`409-452`（角色派发、`FLIP_MS`、`gotoPage`） |

### 2.3 可移植性判断（Web / Electron）

| 档位 | Web 等价还原 | 代价 | 判断 |
| --- | --- | --- | --- |
| 覆盖 Cover | 三层 DOM + `translateX` + 左缘 `linear-gradient` 阴影；新页固定、旧页位移 | 低，纯 `transform/opacity`，GPU 合成 | **可 1:1 还原** |
| 滑动 Slide | 页轨道整体 `translateX`（本仓现有做法） | 低 | **可 1:1 还原** |
| 仿真 Simulation | 近似：`clip-path` 折角 + `perspective() rotateY` + 渐变阴影，或 SVG 网格；真卷曲需 canvas 每帧贴图/顶点 | 中～高；真卷曲在 Electron 上逐帧 canvas 有掉帧风险 | **建议只做近似版**；真卷曲不建议 |
| 滚动 Scroll | 原生滚动 + fling；无需动画层 | 低 | 已具备 |
| 无动画 | 直接切 | 最低 | 已具备 |

关键限制：

- 上游是**位图截图**驱动，Web 侧是**DOM 实时渲染**；仿真如果对 DOM 做 `clip-path`，文字仍可能被裁剪到半个字，视觉可接受但不如位图稳定。
- 拖动驱动需要 `pointerdown/move/up` + `will-change: transform`，松手后用手写 rAF 补间或 CSS transition 收尾；`transition` 不能中途改目标，二选一。
- 分页内容可能是 HTML 正文（带划词/高亮）、`iframe` 网页、comic 图片、PDF；**动画层必须只在「已分页的纯文本页」启用**，其余直接瞬时。

### 2.4 本仓落地建议要点（在 `#830` 之上继续做，不写代码）

> 现状已经不是「一套 translateX 换参数」：`ReaderOverlay.vue:6033-6098` 是四套几何，`409-452` 用 `se-pg-in/se-pg-out` 角色类派发。以下是**剩余差距**，不是重做。

1. **覆盖的方向要和上游对齐再决定**：上游 NEXT 是「旧页滑走、新页固定被揭开」（`CoverPageDelegate.kt:42-51`）；本仓是「新落点页滑入盖住旧页，旧页被 keyframes 按住」。两者观感相反。若目标是「像 Legado」，应改成旧页动、新页定；若产品更喜欢「新页盖过来」，保持现状但在文档里注明这是有意偏离。
2. **仿真是近似**：本仓 `rotateY(-70deg)` 绕左缘旋转 + 静态阴影，上游是双贝塞尔折角 + 正反面贴图。UI 档位文案建议写「仿真（近似）」，避免与真机对比产生落差；不要升级为 canvas 逐帧网格（性能红线在 6044-6049）。
3. **拖动进度可选**：上游手指拖动直接决定进度（`HorizontalPageDelegate` 的 `touchX/startX`）。Web 侧若要补，`pointerdown/move/up` 只改 `transform`，松手用 rAF 补齐；未过 30% 回弹。不做也不影响主流程。
4. **内容类型互斥**：`isComic`、`isHtml`/`webDoc`、`pdf`、`iframe` 一律瞬切；单页内容（`pageCount <= 1`）不播动画。
5. **快速连翻的角色类**：`markFlip` 已在 `ms + 40` 后清 `flip`（429-435）。建议回归用例覆盖「240ms 内连点 3 次」，确认没有残留 `se-pg-in/se-pg-out` 影响下一次换章。
6. **降低动效**：`prefers-reduced-motion: reduce` 已统一瞬切（`6096-6099`），保持。
7. **不要在动画窗口里测量/换切片**：现有 `gotoPage` 只改页码（444-452），这是正确路径，新增逻辑不要破坏它。
8. **滚动档的语义**：`pageAnim=3` 在上游是「滚动视图模式」，不是翻页动画。用户明确要的是「覆盖/滑动/仿真/滚动」四档，可保留四档，但需在文案上把它与 Q3 的视图模式「滚动」区分（例如动画档叫「滚动（逐页滚）」），不要出现两个同名开关互相打架；不建议直接删档。

---

## 3. Q3：无限滚动（滚动模式自动续章）

### 3.1 上游结论：滚动档本身跨章，不靠开关

- 上游没有「无限滚动」这个独立开关；`pageAnim == 3` 的「滚动」就是连续阅读模式（`ReadView.kt:948-952`：`val scroll = ReadBook.pageAnim() == PageAnim.scrollPageAnim` → `isScroll`）。
- **触发不是像素阈值，而是页边界**：`ContentTextView.scroll()`（`ContentTextView.kt:204-241`）
  - `pageOffset > 0`（露出上一页）→ `pageFactory.moveToPrev(true)` → 成功后 `pageOffset -= textPage.height`；
  - `pageOffset < -textPage.height`（越过下一页）→ `moveToNext(true)` → 成功后 `pageOffset += height`。
  - 这两次补偿就是「**加载后 scrollTop 不跳**」的手法：用页高做瞬时等量抵消。
- **向上也会自动加载上一章**：`moveToPrev` 在章首页会走 `moveToPrevChapter(toLast = true)`（见 Q1），落点是上一章末页，再叠加 `pageOffset` 补偿保持视觉位置。
- 邻章未就绪时（两档不同，别混为一谈）：
  - **向上**：`moveToPrev` 在 `prevChapter.isCompleted == false` 时直接 `return false`（`TextPageFactory.kt:74-76`）→ `pageOffset` 复位 + `abortAnim()`（回弹），不等待、不转圈（`ContentTextView.kt:226-237`）。
  - **向下**：只有 `nextChapter == null` 才 `return false`（`TextPageFactory.kt:51-52`）；对象存在即切章，未加载完会先显示标题/空页再异步填充。
  - 因此**向上**是否顺滑取决于上一章是否已预排版，**向下**更宽松。
- 全书首尾：`!hasPrev()` / `!hasNext()` 时把 `pageOffset` 夹回 0 或 `-pageHeight`，静默回弹（213-222）。
- 自动翻页 `AutoPager` 在滚动档调用同一个 `curPage.scroll(...)`（`AutoPager.kt:100-104`），所以**自动翻页也会跨章**；到全书末尾 `fillPage` 失败才停。

### 3.2 本机 7 项目对照

| 项目 | 是否有自动续章 | 触发阈值 | 向上加载上一章 | 加载/失败处理 |
| --- | --- | --- | --- | --- |
| `reader` | 有，双向 | 向下距底 `< 480px`；提前 `< 2 屏` 预取；向上 `scrollTop <= 12` 且先「armed」 | **有** | `useContinuousReading.ts:63-84 / 267-294`：关闭原生锚定，记录首个保留 section 的 `offsetTop`，插入后按差值 `scrollTo(instant)` 补偿；失败内联重试 |
| `MoRead-Windows` | 有，仅向下 | 距底不足 `1.2` 屏（`ui\app.js:2730-2731`） | 无 | 行内错误 + 重试按钮，30 秒冷却（`ui\app.js:2727`） |
| `qingye-reader` | 有，双向 | **按块索引**：章末最后 3 块 / 章首前 2 块；进入章即 eager 预取 | **有** | `ReaderNeighborChapterLoader.ets:61-65`；失败 30 秒冷却（`:30`）；列表按「章 + 块」索引锚定，前插不失位 |
| `legado-lyrics-overlay` | 有，仅向下 | `IntersectionObserver`，`rootMargin: '-100% 0% 20% 0%'`（底部 20% 视口带） | 无 | 有 `infiniteLoading` 开关（`BookChapter.vue:178-207`） |
| `EdgeNovel` | **未实现**（滚动到底只记录 `atEnd`，仍需手动翻） | — | — | — |
| `AbyssReader` | **未实现**（只预取后续章节正文） | — | — | — |
| `Legado-WP` | **未实现**（仅自动翻页计时器到章末切章） | — | — | — |

### 3.3 可移植性判断（Web / Electron）

- Web 的等价物是「**章节 section 拼接 + 顶部/底部哨兵 + 锚点补偿**」，纯 DOM/CSS，完全可做。
- 向上加载最大的坑是前插导致 `scrollTop` 跳变。三种手法，按可靠性排序：
  1. **锚点差值补偿**（reader 的做法，最稳）：前插前记录第一块保留内容的 `offsetTop`，插入后 `scrollTop += (新 offsetTop - 旧 offsetTop)`，并且 `overflow-anchor: none` 关掉浏览器原生锚定，避免双重补偿。
  2. **索引锚定**（qingye 的做法）：列表按「章索引 + 块索引」定位，前插后 `scrollToIndex(同一块)`。
  3. 纯 `overflow-anchor: auto`：Chrome 支持，但行为依赖布局稳定性，图片/字体加载会造成二次跳，不足以单独依赖。
- 触发阈值建议用 `IntersectionObserver` + `rootMargin`（≈1 屏预取），比 `scroll` 事件省性能；滚动事件只在保存进度/判断锚点时用。

### 3.4 本仓落地建议要点（不写代码）

1. **入口**：`视图模式 -> 滚动` 下增加「无限滚动」开关，默认关（当前行为保持不变，符合「先开关后默认」的保守策略）；开关写进阅读样式持久化，和 `viewMode` 同级。
2. **结构**：滚动容器内按章渲染 `<section data-chapter-index>`；不做虚拟列表，一次保留当前 ±2 章，超出后从远端裁剪并用锚点补偿。
3. **向下**：底部哨兵 `rootMargin: 0 0 1 屏 0`，单飞 `loadingNext`，成功后追加；不足一屏高度时自动再拉一章（`fillViewport`），避免「加载后仍在底部」。
4. **向上**：顶部哨兵 + **armed 机制**——用户先离开顶部（`scrollTop > 12`）再回到 `<= 12` 才允许加载，防止「停在顶部无限连拉」。插入前记录首个保留 section 的 `offsetTop`，插入后立即 `scrollTop += delta`（`behavior:'instant'`），等价上游 `pageOffset` 补偿。
5. **进度**：以「最靠上的可见 section + 章内百分比」记录，不要用全局 `scrollTop`；换模式/退出时按 section 反算章节与百分比。
6. **失败**：内联「加载失败，点击重试」+ 30 秒冷却；不要用阻塞式全屏 loading。
7. **与分页/漫画互斥**：仅在 `viewMode === 'scroll'` 且非 comic、非 webDoc、非 pdf 时启用。
8. **自动滚动（D9）**：继续走既有 `scrollBy`，到章末要么走同一套「追加下一章」，要么明确停在章末；两者选一，避免两套续章逻辑。

---

## 4. Q4：漫画阅读

### 4.1 上游 Legado 的能力

| 能力 | 实现 |
| --- | --- |
| 竖排条漫（默认） | `LinearLayoutManager.VERTICAL`，图片宽度铺满（`MangaVH.kt:127` `FIT_XY`），`item` 间距 20 |
| 横排分页 | 菜单开 `enable_horizontal_scroll` 切 `LinearLayoutManager.HORIZONTAL`（`ReadMangaActivity.kt:626, 778`）；可关页吸附；`FIT_CENTER` + 单页宽（`MangaVH.kt:137`） |
| 双击缩放 | `WebtoonFrame.kt:25-30` 打开 `ScaleGestureDetector.isQuickScaleEnabled`；双击在 1x↔3x 间 `zoom()`（`WebtoonRecyclerView.kt:261-268`，`MAX_SCALE_RATE = 3f` 在 389） |
| 双指缩放 + 平移 | `ScaleGestureDetector` + `GestureDetector` fling；缩放后拖动平移，双击复位（`WebtoonRecyclerView.kt:128-215, 243-270`） |
| 预加载 | `RecyclerViewPreloader` + `AppConfig.mangaPreDownloadNum`（默认 10，`AppConfig.kt:1017-1020`） |
| 逐图反馈 | 每张图独立进度圈、失败「重试」按钮（`MangaAdapter.kt:88-109`） |
| **跨章无缝** | `ReadManga.kt:268-294` `buildMangaContent()` 把「上一章 / 当前章 / 下一章」拼成一条扁平图片列表（含章节标题与 `ReaderLoading` 分隔项），滚动监听只提交章节索引（`ReadMangaActivity.kt:470-510` 一带）；`moveToNextChapter` 同时预载下一章的下一章（310-317）；竖排滚过边界即进入下一章，不需要点按钮 |
| 其他 | 自动滚动 `ScrollTimer`、RTL（`rightToLeft`）、隐藏章节标题、墨水屏/灰度/色彩滤镜、长按存图、点按分区翻页（3×3：中列呼出菜单、左下上一页、右下下一页，`WebtoonFrame.kt:51-79`） |

结论：上游漫画是**「连续条漫为主 + 横排分页可选」**，且**相邻三章平铺**是它无感跨章的关键；缩放/平移是「每张图独立手势」，不是整页缩放。

### 4.2 本机 7 项目对照

| 项目 | 漫画/图片阅读 | 具体做了什么 |
| --- | --- | --- |
| `qingye-reader` | **最强** | `ReaderComicView` 条漫连续 + `ReaderComicPagedView` 分页（跨章预切页、右→左双页并排）；`ReaderChunkPagination.splitComic()` 每图一块；缩放/双击/平移；逐图占位与失败重试；自动滚动；翻译/超分/OCR 叠加；`ReaderNeighborChapterLoader` 预取相邻章 |
| `AbyssReader` | 有基础版 | `composables\useChapterContent.ts` 的 `isComic` 分支；`components\reader\ReaderContent.vue` 连续竖排 `<img width:100% height:auto>`；逐图「加载中」占位 + 失败重试；**无缩放/分页/预取** |
| `MoRead-Windows` | **未实现专门模式** | 图片作为普通段落渲染，限制最大高度（`ui\app.js` 的 `imgMaxH` 一带），无条漫/分页/缩放 |
| `EdgeNovel` | **未实现** | 阅读器只有文本分页；`src/rust/api/image.dart` 只服务文本内插图 |
| `Legado-WP` | **未实现** | `Views\` 下无漫画/图片阅读页 |
| `reader` | **未实现** | 只有文本连续/分页 |
| `legado-lyrics-overlay` | **未实现** | 纯文本章节页 |

### 4.3 本仓现状

- 已有 `isComic` 漫画分支：`ReaderOverlay.vue:4684` 的 `rd-comic` 容器，逐图 `<img>` + 占位 + 失败重试 + 懒加载（4692-4704）；`imageStyle` 已按引擎归一为 `FULL / SINGLE / TEXT / DEFAULT`（166-167），`SINGLE` 用 `scroll-snap-type: y mandatory` 一屏一张（6306-6308）；进度按图片序号记录。
- 缺：缩放/平移/双击、分页模式、预取与并发控制、宽度适配档位（`FULL` 之外没有「适应高度/原始尺寸」）、相邻章预载与无缝跨章、长图按高度切段。
- 结论：**底子在**，不用重建，属于「补能力」。

### 4.4 图片链路痛点（`img.imh99.top` 8–10s）

实机线索：同一批漫画图经 `/api/proxy`，多张 8–10s 才超时（封面与正文都一样）。代码侧能对上的三个硬约束：

| 约束 | 位置 | 影响 |
| --- | --- | --- |
| **每 host 并发 2** | `packages\core\src\net\index.ts:197` `maxPerHost = 2` | 同源 60 张图 = 30 批；单张慢时整批排队，看起来「8–10s」 |
| 图片头超时 10s | `apps\server\src\proxy-timeout.ts:17`（`proxyHeaderTimeoutMs(..., isImage=true)`） | 上游 8–10s 无响应即正好卡在超时线上 |
| 图片体截止 10s | `apps\server\src\index.ts:6813-6814` `imageDeadline` | 头到了但体慢，同样 10s 放弃 |

因此「漫画加载慢」不是单点 bug，而是 **每源并发 2 + 10s 预算 + 上游本身慢** 三者叠加。单纯提高并发可能触发源站限流/防盗链 403，需与失败重试策略一起调。

### 4.5 本仓落地建议要点（不写代码）

优先级从高到低：

1. **先治链路（最高优先）**
   - 客户端维护独立图片队列：`inFlight ≤ 3`（与 proxy 的 per-host 2 配合，避免请求在服务端排长队）；每次失败指数退避重试 2 次，超时不重试超过 3 次。
   - 预取「当前视口后 2 屏」的图片（`IntersectionObserver` + `rootMargin`），只预取 URL，不 `decode`。
   - 占位用**预留宽高比**（服务端拿不到尺寸时先按 3:4 或已知宽高占位），避免图片到货后高度变化导致滚动跳动。
   - 视情况给图片代理单独放开 per-host（如 4–6），但这属于服务端策略，需先确认源站不限流；不要一刀切调大全局。
2. **阅读体验**
   - 三种适配：铺满宽度（默认）/ 适应高度（letterbox）/ 原始尺寸（可横向拖动）。
   - 双击 1x↔2.5x；双指缩放 + 单指平移；缩放后双击复位（对齐上游 `doubleTapZoom`）。
   - 单页模式与条漫模式切换（对应上游横排/竖排），单页模式用 `scroll-snap-type: y mandatory`（本仓已有 SINGLE 吸附，可复用）。
3. **跨章**
   - 预取下一章前 5–10 张图 URL；章末放置「下一话」占位卡，进入视口即预加载正文。
   - 条漫模式可选择「自动追加下一章」（与 Q3 的无限滚动开关共用同一套 section 拼接与锚点补偿）。
4. **失败与反馈**
   - 逐图「重试」保持；新增「本页图片加载缓慢」的非阻塞提示；不要整屏 loading。
   - 记录每图耗时，用于判断是源慢还是本地队列慢（区分 `queueMs` 与 `fetchMs`）。
5. **不要做**：真·卷曲仿真、全量原图预载、无上限并发。

---

## 5. 落地顺序建议

| 顺序 | 项 | 理由 |
| --- | --- | --- |
| 1 | Q1 上一章落点 / 胶囊按钮 | 明确 bug；上游语义已确认，且工作区已有同语义修法，先确认真实构建再判断是否补丁 |
| 2 | Q3 无限滚动开关 | 用户明确要；Web 纯 DOM 可做；与 Q4 跨章共用 section + 锚点能力 |
| 3 | Q4 图片链路（并发/预取/占位/重试） | 当前最大体感痛点（8–10s）；不解决则漫画任何 UI 优化都被加载拖垮 |
| 4 | Q4 漫画缩放/分页/跨章 | 在链路稳定后再上交互 |
| 5 | Q2 翻页动画（覆盖/滑动/仿真近似） | 纯观感优化，放最后；先修「能翻」再修「好看」 |

---

## 6. 证据索引

### 上游 Legado
- `app\src\main\java\io\legado\app\constant\PageAnim.kt`
- `app\src\main\java\io\legado\app\ui\book\read\page\provider\TextPageFactory.kt:14-99, 124-144`
- `app\src\main\java\io\legado\app\model\ReadBook.kt:956-1070`
- `app\src\main\java\io\legado\app\ui\book\read\page\ReadView.kt:929-942, 1181-1190`
- `app\src\main\java\io\legado\app\ui\book\read\page\ContentTextView.kt:198-241`
- `app\src\main\java\io\legado\app\ui\book\read\page\delegate\PageDelegate.kt:160-170`
- `app\src\main\java\io\legado\app\ui\book\read\page\delegate\{Cover,Slide,Simulation,Scroll,NoAnim}PageDelegate.kt`
- `app\src\main\java\io\legado\app\ui\book\read\page\AutoPager.kt`
- `app\src\main\java\io\legado\app\ui\book\manga\ReadMangaActivity.kt`
- `app\src\main\java\io\legado\app\ui\book\manga\recyclerview\{MangaAdapter,MangaVH,WebtoonRecyclerView,WebtoonFrame,ScrollTimer}.kt`
- `app\src\main\java\io\legado\app\model\ReadManga.kt`
- `app\src\main\java\io\legado\app\help\config\AppConfig.kt:1017-1080`

### 本机项目
- `F:\EdgeNovel\app\lib\paged_reader.dart:395-470, 540-560, 675-712`、`page_curl.dart`
- `F:\reader\frontend\src\composables\useContinuousReading.ts:63-84, 267-294`、`views\ReaderView.vue:1672-1693, 3004-3050`
- `F:\MoRead-Windows\ui\app.js:2725-2742, 2782-2794, 3138-3140`
- `F:\qingye-reader\entry\src\main\ets\core\reader\{ReaderNeighborChapterLoader,ReaderChunkPagination}.ets`、`pages\ReadBook.ets:22106-22117`、`core\reader\ReaderComicPagedView.ets`
- `F:\AbyssReader\src\composables\useChapterContent.ts:328-329`、`components\reader\ReaderContent.vue`
- `F:\Legado-WP\Views\ReaderPage.xaml.cs:447-461, 509-510, 555-558`
- `F:\legado-lyrics-overlay\modules\web\src\views\BookChapter.vue:60-77, 165-210`

### 本仓
- `apps\web\src\components\ReaderOverlay.vue`
  - 图片样式归一 / 漫画判定：`166-167`
  - 翻页动画角色派发 + `gotoPage`：`409-452`
  - `prevChapterToEnd` / `onPagePrevClick`：`485-550`（含 `pendingTailFor` 定义 485、函数体 506-541、共同入口 547-550）
  - 页内点击区 / 键盘落点：`2237`、`3690`
  - 换章 watcher（清 `pendingTailFor`）：`4394`
  - 漫画容器与图片：`4684`、`4692-4704`；加载遮罩 `4792`；翻页胶囊 `4830-4844`（旧注释 `4823-4826`）
  - `#830` 四档样式与 keyframes：`6033-6098`；`prefers-reduced-motion`：`6096-6098`；`rd-comic` 样式：`6306-6308`
- `apps\web\src\utils\reader-view-mode.ts`（`pageAnim` 档位定义）
- `packages\core\src\net\index.ts:197`（`maxPerHost = 2`）
- `apps\server\src\proxy-timeout.ts:17`（图片头 10s）
- `apps\server\src\index.ts:6813-6814`（`imageDeadline` 10s）
