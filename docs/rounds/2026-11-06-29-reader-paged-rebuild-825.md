# `#825` 重建分页：测量切页 + 只渲染当前页及前后页

> 用户 2026-11-06：**分页模式仍有问题，卡顿、不流畅、翻一两页就失效**；参考 Legado 与其它 6 个项目，
> **重新构建分页方法逻辑**（不是打补丁）。
> 方向拍板：**方案 A**（测量切页 + 只渲染 `curPage ±1`），B 的多列路线不做，也不做两段式止血 —— 直接迁移。

## 1. 症状与根因

`#811` 修掉了「详情页被套分页几何」「scroll 回调里自激重排」两个 P0，但分页本体仍是
`#224` 的 **CSS 多列** 路线，它把三件事绑死在同一次布局上：

| 机制 | 后果 |
|---|---|
| 页宽/页高 = 多列容器的 `column-width` / `column-gap`，位移靠 `scrollLeft` | 任何高度扰动（字体晚到、页眉收展、窗口 resize、图片加载完）都由浏览器**整章重排**，列宽与位移随之失效 ⇒ 用户看到的「翻一两页就失灵」 |
| 列数只能从 DOM 读（`scrollWidth / clientWidth`） | 每个滚动回调、每次图片 `load` 都要**重量**；量完又写 inline 列宽 ⇒ 自触发重排，主线程打满 |
| 整章所有段落一直挂在 DOM 里（2 万 px 宽 × N 列） | 翻页只是滚动，但每次布局都要遍历全章节点；长章越翻越慢 |
| 分页分支与滚动分支共用 `:key="'ch-' + chapterIdx"` | 生产包把两个 v-if 分支当同一元素 patch，卸载嵌套 `v-for` fragment 时 `vnode.el === null` ⇒ `Cannot read properties of null (reading 'parentNode')` / `Cannot destructure property 'bum'` |

结论：**测量与渲染必须解耦**。只要页几何还要靠「渲染出来的多列容器」反推，任何高度扰动都会
让整章重排，就不可能满足「翻 20 页不失灵」。

## 2. 参考项目与方案取舍

| 项目 | 做法 | 取舍 |
|-|-|-|
| **Legado**（`TextChapter.createLayout` / `TextChapterLayout.kt` / `TextPageFactory.kt`） | 整章文本按**字符区间**切页，产出 `Page` 列表（`pageStart`/`pageEnd`）；下一页在后台**预取**；只有排版参数变化才重排，且重排可取消 | **采用**：切片模型 + 签名 + 可取消 |
| **MoRead-Windows**（`ui/app.js layoutPages()`） | 离屏测量、先量后切 | **采用**：一次性批量布局 |
| `F:\reader`（`useHorizontalPaging`） | 实为图片/页面尺寸处理，不含正文分页 | 不适用 |
| `F:\AbyssReader`（`usePagination`） | 只是**列表页码切片**（数组按页分组），与正文排版无关 | **排除** |
| `F:\legado-windows` / `F:\legado-desktop` | grep `createLayout\|TextPageFactory\|TextChapterLayout` 无命中 | 无正文分页可借 |
| `F:\EdgeNovel` / `F:\qingye-reader` / `F:\hikerView` | 未见可借鉴的正文分页实现 | 无 |

**方案 A vs B**

- **A（本轮）**：离屏测量整章 → 贪心装箱成「页切片」→ 渲染层只画当前页 ±1。测量成本一次，翻页零测量。
- **B（不做）**：保留多列，把测量结果缓存起来减少重量。它仍把测量与渲染绑在同一份列布局上，
  高度扰动 ⇒ 整章重排，无法满足「翻 20 页不失灵」。且需要「两段式止血」过渡，用户明确不要。

## 3. 实现

### 3.1 几何模块 `apps/web/src/utils/paged-layout.ts`（新）

- `measureChapterPages(input)`：
  1. 建离屏测量盒（`position: fixed; left: -10000px; visibility: hidden; box-sizing: border-box`），
     宽 = 页 border-box 宽，样式全部走 `var(--rd-*)`（与渲染**同一组变量**）；
  2. **一次批量布局**：标题 + 整章段落一次性入盒，读一次 `getBoundingClientRect`，逐块读 `top/bottom`；
  3. 按页**贪心装箱**：整块放得下就放；放不下才在段内**二分**切点（每次二分只测一个段落，成本与章长无关）；
  4. 切点修正：行首禁则（`，。！？；：、）】》」』’”·…—～` 等）后退、行尾禁则（`（【《「『‘“` 等）前移、
     代理对（emoji/生僻字）不劈开；
  5. 段中续片 `cont: true` 渲染与测量都用 `text-indent: 0` —— 两边换行一致。
- `pagedSignature(input)`：`章 id | 宽 | 高 | 段数 | 总字数 | 文本指纹(FNV-1a) | 标题字数 | 字体族 | 17 个 --rd-* 变量`。
  ★ 文本指纹是必须的：替换规则 / 简繁转换可能**等长替换**（「他」→「她」），只比长度会误判「没变」。
- 可中断：每次让出帧前检查 `signal.aborted` ⇒ 立即返回 `null`（**绝不交付半成品**）；
  `yieldEvery` 默认 6；`nextFrame()` 用 `rAF` + 50ms `setTimeout` 兜底（后台标签页 rAF 被节流时不会挂死）；
  `guard` 超过 500,000 次切片高度测量直接放弃（防坏数据把主线程锁死）。
- 字体口径：测量盒 `font-family: var(--rd-font, <组件传入的继承字体族>)`，标题
  `font-size/font-family: var(--rd-title-*, inherit)` —— 与 `.rd-content` / `.rd-book-title` 实际 CSS 对齐。

### 3.2 状态机 `apps/web/src/composables/usePagedChapter.ts`（新）

- `shallowRef` 存 `pages`（页内部结构不做响应式追踪，翻页不重算别的页）；
- `rebuild(input, force)`：签名命中直接 `true`；否则 `cancel()` 旧 token → 新建 `AbortController` →
  量完校验 token → 写 `pages`。**旧结果绝不覆盖新章**；
- `reset()` 清页 + 取消在途；`cancel()` 只取消；
- `pageOfPara(para)`：优先命中 `start === 0` 的那片（否则跨页段的书签会落到**上一页末尾**）；
- `pageOfChunk(para, start)`：按「段 + 段内偏移」定位所在片（跨页续片也精确）；
- `firstChunkOfPage(page)`：返回该页第一个正文片的 `{ para, start }`，重建后用它做锚点。

### 3.3 组件 `ReaderOverlay.vue`

- **纪律** `pagedActive = isPaged && !!chapter && !isComic && !isPdfChapter && !isHtmlChapter`，
  且分页渲染是**独立容器** `.se-paged-view`（`class` 与详情页/滚动正文完全不共用）；
  `isPaged` 只用于偏好文案（样式面板、自动滚动禁用）。
- **翻页路径零测量、零同步重排**：`gotoPage(p)` 只改 `curPage` + `turning` + `nextTick(updateProgress)`；
  模板按页码出 3 页切片，位移 `transform: translateX(dx * 100%)`（合成器过渡，不触发布局）。
- **只渲染 `curPage ±1`**：`pagedViews` 依赖 `curPage`，翻页只重建这 3 页的切片。
- **重建调度**：`schedulePagedRebuild(delay = 120)` 120ms 节流 + 签名去重；
  正在量时不打断，只记 `rebuildWhileBusy`（本轮结束补一次）；
  `ResizeObserver` 观察正文容器（比 `window.resize` 更准）；
  **换章 / 切模式 / 卸载** 都 `paged.reset()`（abort 旧章的在途重建）；
  `resize` 后统一走同一条 120ms 节流路径。
- **`document.fonts.ready`**：只在「当前布局是字体到位前量的」才补一次 `force` 重建
  （`fontsReadyDone` / `builtAfterFonts`）。否则每次进入白跑一整轮（实测 400ms+），
  且正好赶在用户刚翻第一两页时收尾，按旧锚点把人拉回去。
- **重建收尾的锚点**：记住「开始量时」是第几页与该页第一个片的 `{ para, start }`；
  量完后若**用户在测量期间自己翻了页**，只夹范围、不按旧锚点拉回；
  否则回到 `pageOfChunk(anchor)` 所在的页（用片起点而不是段下标 —— 跨页段段头在前一页）。
  ★ 这是 `#811` 的「翻一两页回到第 1 页」的根因修复。
- **页尾预留**：底部翻页条是绝对定位浮层，测量高 `= 可视高 − 上下 padding − 34px`
  （`PAGED_NAV_RESERVE`）。渲染侧 `.rd-content` 仍是整页高，只是页尾留白，不改变换行。
  实测页尾净空 **27.6~31.6px**（> 0，无字被盖）。
- **key 隔离**：分页分支 `:key="'pg-' + chapterIdx"`、HTML 分支 `'html-'`、滚动分支保留 `'ch-'`。
  生产包不再把两个分支当同一元素 patch ⇒ 卸载崩溃消失（实测 0 报错）。
- **`setBodyEl` 身份判断**：函数 ref 每次 patch 都会被调用，加 `changed` 判断，
  避免「每翻一页都排一次重建」。
- **`flashPara` / `selectAllText` 限定当前页**：轨道里同时挂着邻页副本，不限定会闪/选到看不见的页。
- **朗读高亮：选「自动跟页」**。`followReadAloud` 把播放位置 `pos` 换算成 `(段, 段内偏移)`，
  用 `pageOfChunk` 定位页；**当前句不在当前页时直接 `gotoPage(page)`**（跟页），
  再在本页高亮 `rd-speaking`。不采用「只更新页码不跟页」—— 那样用户看不到正在读的句子。
- **章末行为保持现状**：最后一页再按下一页 ⇒ 走既有 `nextChapter()`（本模块不跨章）；
  末页才渲染 `subContent` / 章末气泡图（它们没参与测量 ⇒ 仅末页允许纵向自滚）。
- **漫画 / PDF / HTML 不进分页**：`isComic`（`kind=image`）、`isPdfChapter`（`paragraphs` 全为
  `/pdf-page?` 标记）继续整宽渲染；HTML 正文（iframe）也不进分页。

## 4. 实测数字（自动化探针 `tmp/probe825-paged.mjs`，CDP + headless Chromium，3000 构建产物）

**样本**：合成书 2 章，第 1 章 160 段 / 25,812 字，1440×900 视口 ⇒ **27 页**。
探针从 `__vue_app__.$pinia` 取 reader store（3000 无 `/src` 源模块，动态 import 会 404）。
下表数字取自提交 `1eab3e6` 重新构建后的 dist（3000 preview），不是改前/中间态。

| 项 | 数字 |
|-|-|
| ① 首次进入分页（等 `.se-paged-wait` 消失） | **365.5 ms**（多轮样本 304 / 365 / 386 / 534 ms；抖动来自字体/图片加载与冷热缓存） |
| ② 连翻 20 页 —— DOM 更新（click → `setTimeout(0)`） | **P50 9.5 ms / P95 15.2 ms / max 16.9 ms** |
| ② 连翻 20 页 —— click → 2×rAF（首帧上屏） | P50 196.8 / P95 223.6 ms ⇒ ⚠️ **headless 的 rAF 被节流，此数不可信**，如实标注未测到真实首帧 |
| ③ 20 页逐页三元一致 | **20/20 PASS**：① 页码（`data-page-nav` 文案 `i/27` 与 `data-page` 一致）② 渲染首段文本 ③ 进度% |
| ③ 进度% 实测 | 0 / 1.9 / 3.7 / … / 35%，与 `(章序号 + (i-1)/N) / 总章数` 公式一致 |
| ③ 切片与原文 | 20 页全部逐字对照 `displayParagraphs` 原文一致；页与页首尾相接（无丢字、无重字） |
| ③ 页尾净空 | **27.6 ~ 31.6 px**（翻页条未盖字） |
| ④ 滚动 ↔ 分页切 5 次 | 265.8 / 280.2 / 293.3 / 337.5 / 363.3 ms；每次重建后均为 `1 / 27`、首段正确 |
| ⑤ 字号 20 → 28 | **618.5 ms**，27 → 51 页，第 1 页从段 0 起 |
| ⑤ 字号 28 → 20 | **423.1 ms**，51 → 27 页 |
| ⑤ 窗口 1440 → 1050 | **335.9 ms**，27 → 31 页 |
| Vue 运行时错误（含卸载阅读器） | **0**（改前生产包每次卸载都有 `parentNode` / `bum` 崩溃） |

## 5. 未自动化验证项（如实标注，不写成已验证）

| 项 | 原因 |
|-|-|
| 朗读「自动跟页」端到端 | 探针环境无 TTS 引擎、无音频播放时钟 ⇒ 只能验 `pageOfChunk` 纯函数与 `followReadAloud` 分支被调用；真实播放下的逐句跟页未跑 |
| 书签定位到分页正确页 | 需要真实书签数据 + 用户书架；探针只验 `pageOfPara` 的「优先 `start===0`」逻辑 |
| 替换规则 / 简繁转换在分页下生效 | 需要源规则与本地书实测；本轮只保证签名含文本指纹（等长替换会重建） |
| 章末接下一章 | 需真实多章书源翻页；本轮代码路径未改（仍走既有 `nextChapter`），但未端到端跑 |
| 漫画 / PDF 不进分页 | 需真实 `kind=image` 书与 PDF；判据 `pagedActive` 已排除，未实机翻页验证 |
| 真机首帧耗时 | headless rAF 被节流（见 §4 ②），需用户实机或非 headless 浏览器复测 |
| 段内 inline 气泡图计入测量 | 已知风险：`textMarksAt` / `fullMarksAt` 的气泡图未进测量盒，可能有几 px 高度差；普通书籍无此图，未实测 |

## 6. 门禁

| 项 | 结果 |
|-|-|
| `pnpm --filter web typecheck` | ✅ `vue-tsc --noEmit` 无输出 |
| `pnpm --filter web build` | ✅ `✓ built in 52.79s`（dist 已刷新） |
| `pnpm --filter web test` | ✅ `# tests 659 / pass 659 / fail 0`（duration 58.9s） |
| `pnpm check:docs` | ✅ 0 超标（`docs/live/backlog.md` 约 6643 → 6700 字符，限 7500） |

## 7. 提交与打包

- 单独一条提交（不 push / 不 amend / 不用 `git add -A`）；
- 改动文件：`apps/web/src/utils/paged-layout.ts`（新）、`apps/web/src/composables/usePagedChapter.ts`（新）、
  `apps/web/src/components/ReaderOverlay.vue`、`apps/web/src/utils/chapter-text.ts`（`locate()` 读 `data-p-start` 回填整章坐标）；
- ⚠️ `#823` 已进源码但**没进 `release-811`**（打包早于提交）—— 用户自行统一重打，本轮不处理。
