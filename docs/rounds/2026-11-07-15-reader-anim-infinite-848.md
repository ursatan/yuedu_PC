# #848 阅读样式「动画」三项：滑动 +20% · 滚动纵向 · 分页禁用无限滚动

入口：阅读页 `⋯ 更多 → 样式 → 动画`（视图模式 / 无限滚动与「翻页动画」同在这个 Tab）。只改
`apps/web/src/components/ReaderOverlay.vue`、`apps/web/src/components/ReadStylePanel.vue`。

## 1. 「滑动」档位时长 +20%

- 原 0.26s（`FLIP_MS[1]` 与 `.se-paged-1 .se-paged-page` 两处必须同步）。
- 现 **0.33s**（0.26 × 1.2 = 0.312，按用户要求取整到两位小数）；滚动模式里同一档位的进场动画
  `.rd-anim-slide` 0.3s → **0.36s**（本身已是两位小数，保留）。

实测（`tmp/check849.mjs`，加载真构建 CSS 后 `getComputedStyle`）：

```
{ "dur":"0.33s", "timing":"cubic-bezier(0.22, 0.61, 0.36, 1)",
  "rule":".se-paged-1 .se-paged-page[data-v-...] { transition: transform 0.33s ... }" }

animSlide.before.pages = [ {1:translateX(0%)}, {2:translateX(100%)} ]   ← 仍然是水平
scrollInfinite.slideAnimDur = "0.36s"
```

## 2. 「滚动」档位改为从下往上

- 页轨道本来就是「按页码差 ±100% 位移」，只换轴：新增 `pagedVertical`（`pageAnim === 3`），
  `pageTransform(dx)` 输出 `translateY(...)`；其余档位保持 `translateX`。零测量、零重排。
- 实测（翻页前后同一组页的 inline transform）：

```
curBefore = 2
翻页前 [ {1: translateY(-100%)}, {2: translateY(0%)}, {3: translateY(100%)} ]
翻页后 [ {2: translateY(-100%)}, {3: translateY(0%)},  {4: translateY(100%)} ]
```

即第 3 页原先在视口**下方**（`+100%`），翻页后移到 `0%` —— **从下往上**；整组里没有任何
`translateX`（不再是「跟滑动一样右往左」）。

## 3. 分页模式禁用无限滚动（并且真的不加载）

- 开关：`ReadStylePanel` 原来只有 `:disabled` 属性、**没有禁用样式**，看起来仍「开着」；
  现在补 `.rsp-toggle:disabled { opacity: 0.45; cursor: not-allowed; }`，分页下保持显示但置灰。
- 加载：文本无限滚动本来就以 `r.viewMode === 'scroll'` 为前置（`infiniteActive`）；本次把
  **漫画三章拼接**也加上同一个前置（`comicMergeOn` 增加 `!isPaged`），所以分页模式下
  任何邻章加载路径都不再触发。
- 实测（包装 `reader.loadNeighborChapter` 计数；分页下把 `.se-body` 拉到底 40 次 + 连翻 12 页）：

```
pagedInfinite = { mode:"paged", infinite:true,
  neighborCalls: 0 → 0,
  .rd-inf-sec: 0, .se-inf-scroll: false, label:"9 / 9", chapterIdx:0,
  toggle: { disabled:true, opacity:"0.45", text:"开" } }
```

对照（切回滚动、同一本书同一开关）：

```
scrollInfinite = { mode:"scroll", toggle:{ disabled:false, opacity:"1" },
  neighborCalls: 0 → 2（nbIdx=[1,2]）, .rd-inf-sec: 1, .se-inf-scroll: true }
```

`==== PROBLEMS ====` / `==== CONSOLE ERRORS ====` 均为空。

## 4. 门禁

`pnpm --filter @yuedu/web typecheck` 0、`build` ✅、`pnpm check:docs` 0 超标；
未动 `apps/desktop/**`，未改 `packages/core` 的 `maxPerHost`；探针用临时端口 3399 +
临时数据目录 `tmp/probe-data-846`，未重启用户的 3000，跑完已清理。
