# #845 分页书签：长段中点落页 + 改字号后首次点击落位

验收那路在分页下测出两条书签问题，都在 `apps/web/src/components/ReaderOverlay.vue`
（`usePagedChapter.ts` 未改，只沿用它的 `pageOfChunk` 口径）。只改这一个文件。

## 1. P2-1：长段内中点只落到段头页

- 复现：字号 20（9 页），段落 `para55` 偏移 +900 加书签 ⇒ 期望第 6 页、实际第 5 页，
  记录的是 `frag.start=0`（段头）。
- 根因：分页分支取页用 `bodyPosToPara()`（**只到段**），而朗读跟页用
  `pageOfChunk(para, char)`（**到段内字符**）—— 两套换算，长段跨页时按段头必然落到上一页。
- 修复：`scrollToChapterPos` 改传 `at.char`，`jumpToParaPaged(idx, start)` 统一走
  `paged.pageOfChunk(idx, start)`；书签定位、朗读跟页、无限滚动位置记录自此共用
  「段 + 段内偏移」一套口径。

### 探针（`tmp/probe835-five.mjs` item2 口径）

`jumpLong`：

```
{"ok":true,"page":6,"label":"6 / 9","frag":{"start":340,"len":833},
 "contains":true,"expectPage":6,"pageCount":9}
```

`page 6 == expectPage 6`，且落在页内包含书签片段（`contains=true`）。

## 2. P2-2：改字号后第一次点书签落回第 1 页

- 复现：字号 32→44（15→25 页）后点书签，第一次停在 page 1，再点才到 page 5；
  旧构建连点 3 次 3/3 停 page 1。
- 根因（实测，不是「页码夹取」本身）：`jumpBookmark` 先 `r.openChapter(ch)`，**即便点的是当前章**
  也会把 `chapter.value` 换成新对象 ⇒ `watch(() => r.chapter)` 先 `curPage = 1` + `paged.reset()`
  （页表清空），再 `schedulePagedRebuild(0)`。于是同一时刻有两轮重建，书签这一轮 await 的
  `rebuild()` 被另一轮 `cancel()` 掉并返回 `false`；旧代码此时仍拿**空页表**算页码
  ⇒ `pageOfChunk` 回落 1、`gotoPage` 夹成 1 且**不重试**。
- 修复：新增 `pendingPagedJump`（目标「段 + 段内偏移」）。`jumpToParaPaged` 把目标入队后
  await 重建；若 `false` / 页表为空就**留在队列里**，由 `runPagedRebuild` 下一次成功收尾
  （`applyPendingPagedJump()`）落位。切出分页时清空队列。

### 竞态证据（临时埋点，已验证后移除）

字号 32→44 后连点 3 次，其中 2 次真实命中竞态：

```
jump:start  idx=20 pages=0 n=1 curPage=1 measuring=false
rebuild:done ok=false n=1 pages=0            ← 被另一轮 cancel
jump:built  built=false pages=0 measuring=true
rebuild:done ok=true  n=25 pages=25          ← 这一轮收尾时 applyPendingPagedJump 落位
```

### 最终数字（去掉埋点的构建，同探针 item2）

```
i=0  pre=4 / 25 -> 5/25  waitOk=true ms=288  flash=true
i=1  pre=5 / 25 -> 5/25  waitOk=true ms=344  flash=true
i=2  pre=5 / 25 -> 5/25  waitOk=true ms=267  flash=true
```

改字号（20→32 · 9→15 页）后首次点击 `page=3 / 15`、`contains=true`；
`==== PROBLEMS ====` 为空。即「字号变更后首次点书签」连测 3 次 **3/3 到位**。

## 3. 门禁

`pnpm --filter @yuedu/web typecheck` 0、`build` ✅；未改 `apps/desktop/**`、
未动 `packages/core` 的 `maxPerHost`；探针在临时端口 3399 + 临时数据目录运行，未重启用户的 3000。
