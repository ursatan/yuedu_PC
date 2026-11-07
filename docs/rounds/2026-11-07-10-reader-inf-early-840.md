# #840 无限滚动：加载提前量 + 拼接段几何/标题复验

承接 `#838`（交接回跳根因：锚点量到重复副本）。本轮只改「何时开始加载」与取证，
不改交接/补偿机制（那部分 `#838` 已定稿：补偿只写一次、不在 scroll 回调内同步执行）。

## 1. 改动（内部常量，不对用户暴露）

`apps/web/src/components/ReaderOverlay.vue`：

| 常量 | 旧 | 新 | 语义 |
|---|---|---|---|
| `INF_BOTTOM_SCREENS` | 触底（0） | `1` | 距底 1 屏（= 容器 `clientHeight`）内开始接下一章 |
| `INF_TOP_PX` | 12px（触顶） | `200` | 距章首 200px 内开始接上一章 |
| `INF_RETRY_COOLDOWN` | 20s | 20s | 不变 |

- `infOnScroll`：`st > INF_TOP_PX` 才置 `infArmedUp`；`st <= INF_TOP_PX` 才上拉；
  底部判据 `scrollHeight - st - clientHeight <= clientHeight * INF_BOTTOM_SCREENS`。
- 口径对齐上游：Legado 页边界 + 等量位移；`reader` 向下 480px / 向上 `scrollTop<=12`；
  本仓取「向下 1 屏、向上 200px」，仍是「提前量 + 一次性 armed + 补偿只一次」。

## 2. 探针（`tmp/probe835-jumpscroll.mjs`，CDP + 真构建产物，端口 3000 只读）

7 章合成正文（`counts=[70,70,130,130,70,70,70]`），从第 4 章起：

- 向下触发点（`loadNeighborChapter` 记录 `dist = sh-st-ch`，`ch≈883`）：
  `dist=841`、`dist=782` ⇒ 都在 1 屏内，**不是触底才加载**。
- 向上触发点（`scrollTop`）：`192`、`0`、`180` ⇒ 都 `<= 200`。
- 补偿次数：下滚 2 次交接 = 2 次 App 写 `scrollTop`；上滚 4 次交接 + 3 次前插 = 7 次写，
  **每个事件恰好一次**。前插补偿量 = 新插入章高度（16,451 / 30,523 / 30,626px），
  交接校正 10~11px（标题高度差）。
- `idxSeq` 向下 `3→4→5→6`、向上 `6→5→4→3`，无来回抖动；`titleGaps=[]`。
- 唯一被旧分析器标成 `backJump` 的两拍是「交接换 DOM」本身：总高从
  `sec(prev)+cur+next` 变成 `prev(旧章)+cur(新章)`，`sh 63390→32909`，浏览器先把
  `scrollTop` 夹到 `maxScroll` 再写锚点，二者在同一微任务链、中间不 paint。

## 3. 用户新增三条的取证结论

1. **向上滚标题消失**：`#838` 已改位置（当前章 h3 从「上一章拼接段之前」移到
   `.rd-content[data-inf-current]` 之前）。本轮复验：上滚跨交界的每一步至少有一个
   标题可见（`V第5章` / `V第4章` 连续），`titleGaps=[]`。
2. **界面错乱**：`layoutCheck()` 量拼接段几何 —— 当前章与相邻段的
   `left=16 / width=871 / padding=24/24 / margin=0/0` 完全一致；标题 `fs=30px /
   mt=0 / mb=0 / center / position:static` 与当前章标题一致；
   同一 section 内同一 `data-p` 重复渲染数 = **0**（跨章同文是合成数据本身，已剔除）。
3. **朗读跨章额外停顿**：见 §4（另轮，非本轮）。

截图仅落盘 `tmp/probe-ab-boundary.png`（不读附件 PNG，判断依据是上面的数字）。

## 4. 门禁

`pnpm --filter @yuedu/web typecheck` 0、`build` ✅、`pnpm check:docs` 0 超标；
未改 `apps/desktop/**`、未动 `packages/core` 的 `maxPerHost`。
