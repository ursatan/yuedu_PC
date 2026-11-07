# #843 漫画：相邻三章无缝拼接 + 双击 1x↔3x 缩放

对齐上游 `ReadManga.kt`（相邻三章拼成一条扁平图片列表）与漫画手势（双击 1x↔3x、
3x 拖拽平移、双指缩放上限 3x）。只改 `apps/web/src/components/ReaderOverlay.vue`，
图片队列 `utils/comic-image-queue.ts` 未动（服务端 `maxPerHost` 配额也未动）。

## 1. 三章拼接

- 窗口 = `comicPrevCh` + 当前章 + `comicNextCh`；`comicChunks` 按 `chIdx` 合成一条列表，
  模板里章节标题是**分隔条**（`data-ccch`，可显示、不阻断滚动）。
- 只在图片型章节生效：`comicMergeOn = kind==='image' && imageStyle!=='TEXT' && !html && !PDF`，
  `TEXT` / `PDF` 不参与拼接。
- 翻到章末直接续下一章图片，交接（`comicAdopt`）把邻章变成当前章、**不重置滚动位置**：
  锚点（视口顶部第一张图 `ch:i`）在换 DOM 前量，换章 + 重建 + 落位在同一微任务链，
  `scrollTop` 只写一次；`userDelta` 把 `openChapter` 等待期间用户的滚动算进目标位。
- 向上交接的判据用**当前章自己的分隔条**（`[data-ccch=cur]` 的 bottom ≥ 视口 40%）：
  旧实现用上一章分隔条 —— 那是上一章的**开头**，永远在文档最上面，滚到顶都判不出来（交接永不触发）。
- 释放：`releaseComicFarChapters()` 只保留 `cur±1` 章的状态与 chunk，超出即从 DOM 移除
  （`-1` 章即 ±2），已解码位图随 DOM 释放；`photo` 占位由宽高（`comicDims`）撑着，不跳动。

## 2. 共用队列（不变成三倍并发）

`comicKey = `${chIdx}:${i}``，`comicStatus` / `comicDims` / `comicUrl` 全部按章号索引；
三章拼接后仍只有**一个** `ComicImageQueue`（在飞 ≤3、三候选兜底、600/1800ms 退避、
12s 超时、`onUpdate` 只更新对应章的状态）。探针实测：18 张全程每张只 1 发、`dup=[]`。

## 3. 缩放

- 双击在 1x ↔ 3x 切换；3x 用 `--rd-comic-zoom` + `width: calc(100% * 3)` 撑宽，
  容器 `overflow-x:auto`。
- 3x 下指针拖拽改 `scrollLeft` 与 `.se-body.scrollTop`（无惯性）；双指捏合上限 3x。
- 翻章 / 切模式 / 退出（`resetComicMerge` 与 `watch(comicStyle)`）一律复位 1x。

## 4. 根因：为什么必须关原生滚动锚定

拼接窗口每次换章都会**增删视口上方的内容**。浏览器原生滚动锚定（`overflow-anchor`
默认 `auto`）会先替我们改一次 `scrollTop`，我们的锚点补偿再改一次 ⇒ 双重补偿。

探针实测（未关锚定）：App 写 `5928 → 7409`（+1481），锚定图落位差 `diff ≈ -493 ~ 953px`；
关掉后（`.se-body.se-comic-merge { overflow-anchor: none; }`）同一路径
`after == want`（-1148.94 vs -1148.75、-983.14 vs -983.58），差 < 1px。
与文本无限滚动 `#833` 的 `.se-inf-scroll` 同一条经验。

## 5. 探针（`tmp/probe841-comic.mjs`，CDP + 真构建产物，端口 3000 只读）

5 章 × 6 图，合成 SVG（`Fetch` 拦截）；`Element.prototype.scrollTop` setter 记录 App 写入。
从第 2 章起：

- ① 拼接：`wraps=18`、`chs=[0×6,1×6,2×6]`、分隔条 `0/1/2`、`sh=20491`。
- ② 共用队列：首屏 6 发、`maxInflight≤3`；全程每张 1 发（`dup=[]`）。
- ③a 连续下滚 2 章：`cur 1→2→3`，DOM `[1,2,3] → [2,3,4]`。
- ③b 交接落位（App 内部量）：第 1 次 `want=-1148.75 / measured=-7882.94 / dy=-6734.19（1 次）/ after=-1148.94`；
  第 2 次 `want=-983.58 / dy=-5994.56 / after=-983.14` ⇒ **补偿恰好 1 次、锚定图不跳**。
- ③c 向上交接：`cur 3→2`，DOM `[1,2,3]`，`after=-733.14 == want`（上交接无上方增删，`dy=0`，
  后续前插上一章时另有 1 次补偿 —— 仍是每事件 1 次）。
- ④ 释放：DOM 不含 `ch0`。
- ⑤ 缩放：占位宽 `823 → 2469`（×3）、拖拽 `scrollLeft 0→250`、捏合 `zoom=3`、复位回 `823` 且无 `.zoomed`。

## 6. 门禁

`pnpm --filter @yuedu/web typecheck` 0、`build` ✅；未改 `apps/desktop/**`、
未动 `packages/core` 的 `maxPerHost`。
