# `#829` 分页首页往前：进上一章末页（不再「点上一页没反应」）

> 用户实机 2026-11-07：第 5 章**首页**点翻页胶囊「‹」没有反应，无法向上翻章。
> 要求先查上游 Legado 语义再改；上一章未加载完时**显示加载态并排队**，不能静默吞掉这次翻页。
> 编号说明：`--next` 当时返回 `#829`（`#826`~`#828` 已被其它会话占用），故本轮用 `#829`。

## 1. 上游语义（`F:\legado` 已核对，非猜测）

| 场景 | Legado 行为 | 依据 |
|-|-|-|
| 第 N 章**首页**继续「上一页」 | 进**上一章的最后一页**（不是上一章首页） | `TextPageFactory.moveToPrev()`：`pageIndex <= 0` ⇒ `ReadBook.moveToPrevChapter(toLast = true)`；其中 `durChapterPos = prevTextChapter.lastReadLength` |
| 第 1 章首页再往前 | **明确提示**，不静默 | `ReadBook.moveToPrevChapter()` 在 `durChapterIndex == 0` 返回 false；`PageDelegate.hasPrev()` 据此弹 Snackbar「没有上一页」 |
| 上一章还没排完版 | 上游 `moveToPrev()` 返回 false（`prevChapter.isCompleted == false`），界面上是「没有上一页」 | `TextPageFactory` 的 `isCompleted` 判据 |
| 上一章正文还没取到 | 上游同样返回 false（不等） | 同上 |

本仓按用户要求比上游更友好：**显示「正在加载上一章…」+ 排队，正文到位后自动落末页**；
第 1 章首页再往前则「左边闪一下 + toast 已是第一页」（对齐上游的 Snackbar，而不是静默）。

## 2. 根因（两处，缺一不可）

1. **按钮把章边界也当页边界禁掉了**。翻页胶囊的「‹」写着 `:disabled="curPage <= 1"`，
   第 N 章首页 `curPage === 1` ⇒ 按钮变灰，`@click` 根本不会触发。
   所以不是「翻页函数只判页内边界」——那个函数（`turnPage(-1)`）确实只判页内，
   但外向的入口（点正文左侧、方向键）另有章边界逻辑；**只有胶囊按钮这一路被 disabled 拦住**。
2. **旧实现量的是旧章**。`chOffset(-1) → nextTick → runPagedRebuild → gotoPage(pageCount)`：
   `chOffset` 只同步改 `chapterIdx`，正文是**异步**取的；`nextTick` 时 `chapter` 还是旧章
   ⇒ 新量出的页数仍是旧章的；等新正文到位后页码又被重置成 1 ⇒ 用户看到的就是
   「没反应」或「跳到上一章第一页」。换句话说：章边界判了，但**上一章的页数在异步加载时还不存在**。

## 3. 改法

- `reader.ts` 的 `chOffset(delta)` 改为返回 `openChapter` 的 Promise（失败也 resolve，
  错误写 `detailErr`；越界/无可读章返回 `undefined`）。见 [reader.ts](file:///f:/yuedu_PC/apps/web/src/stores/reader.ts#L2793-L2804)
- `ReaderOverlay.vue`：
  - 胶囊「‹」去掉 `:disabled`，改走新入口 `onPagePrevClick()`（`turnPage(-1)` 成功就翻页，
    否则 `prevChapterToEnd()`）；标题在首页时提示「首页再往前 = 上一章末页」。
  - `pendingTailFor`（目标章下标）：先置位 ⇒ 模板显示「正在加载上一章…」；等 `openChapter`
    落地 ⇒ `nextTick` ⇒ `paged.cancel()`（作废可能仍在量的旧章布局）⇒ 量新章 ⇒
    `gotoPage(pageCount)` 落**末页**。重复点击被 `pendingTailFor !== null` 挡住（不叠章）。
  - 切模式 / 卸载 / 经目录跳到别的章 ⇒ 清掉 `pendingTailFor`，不会卡住后续「上一页」。
  - `runPagedRebuild` 改为返回 `boolean`（是否本轮提交了结果），上一层据此判断要不要重试一次。
  - 第 1 章首页：闪左 + `toast('已是第一页')`；键盘路径与点正文左侧也走同一函数。
- 代码注释里的编号按实际取号写成 `#829`。

## 4. 实测（`tmp/probe826-prev.mjs`，CDP + headless + 3000 构建产物）

合成书 6 章（第 4 章 120 段、其余 40 段），第 5 章首页起测。
正文走 **IndexedDB 缓存命中**（探针直接种缓存），排除网络变量。

| 项 | 结果 |
|-|-|
| ① 第 5 章首页（`1 / 7`）点「‹」 | **PASS**：`chapterIdx 4 → 3`，落点 `28 / 28`（第 4 章末页），标题「第4章 探针章」 |
| ① 耗时（带用户真实 52 条替换规则） | 2654.3 ms，其中 **`tLoad`（正文就绪）2654.1 ms** |
| ① 对照组：清空替换规则后同一条路 | **`tLoad` 38.6 ms，落末页 339.3 ms，`28`→`21 / 21`**；**加载态被观测到** |
| ① 为什么带规则要 2.6 s | 用户服务端 52 条规则把 120 段净化成 **480 段**，`purify` 同步耗时 ≈2.6 s（**既有成本**，非本轮引入；所以「加载中」指示在这段时间也被主线程饿死，`sawWait=false`） |
| ② 章内「‹/›」 | **PASS**（`21 → 20 → 21`） |
| ③ 连点两次「‹」 | **PASS**：只退一章（第 2 章 → 第 1 章末页 `7 / 7`），不叠章、不重复请求 |
| ④ 第 1 章首页再往前 | **PASS**：toast「已是第一页」+ 页码保持 `1` + 之后「›」正常到第 2 页（队列未卡死） |
| Vue 运行时错误 | **0** |

## 5. 未自动化验证

| 项 | 原因 |
|-|-|
| 真实**网络**取上一章的耗时 | 探针用 IDB 命中，网络路径未跑（耗时取决于源站，与本次逻辑无关） |
| 上一章**加载失败**的 toast | 需要构造失败源/断网；代码分支已写（`detailErr` ⇒ 清排队 + warn），未实测 |
| 卷标题跳过（`isVolume`）后的「上一章」 | 探针目录无卷；`chOffset` 原有 while 循环未改，未端到端跑 |
| 键盘 `←` / 点正文左侧同路径 | 与胶囊共用 `prevChapterToEnd()`，但未逐条按键实测 |

## 6. 门禁与提交

| 项 | 结果 |
|-|-|
| `pnpm --filter web typecheck` | ✅ 0 错 |
| `pnpm --filter web build` | ✅ `✓ built in 50.05s` |
| `pnpm --filter web test` | ✅ `# tests 659 / pass 659 / fail 0` |
| `pnpm check:docs` | ✅ 0 超标 |

提交：单独一条（不 push / 不 amend / 不用 `git add -A`；探针留在 `tmp/` 不入库）。
