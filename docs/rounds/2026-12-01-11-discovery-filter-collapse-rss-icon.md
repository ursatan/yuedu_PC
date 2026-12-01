# 2026-12-01 · 11 — `#911` 发现页次级筛选收敛 + RSS 图标圆点再右移

> 用户原话：「影视-发现页：TVBox源->筛选：部分源的筛选项很多，会占据大量窗口高度，挤压内容卡片区域，
> 例如🍂┃苹果┃1080P…优化筛选按钮：移出边框，缩减行距，标签之间间距；且整个筛选区域，可以收缩/展开
> ->收敛为一个筛选按钮，放到分类条，下拉按钮后方；有筛选项的，加载筛选按钮，点击展开筛选区域，再点击收回」；
> 同轮第二件：「RSS 订阅图标：圆点与第一条弧的间距偏小，把圆点再向右上移，让它与第二条弧的间距均分」。

---

## 1. 发现页次级筛选（`apps/web/src/views/DiscoverView.vue`）

**问题**：TVBox 源的 `filters[1..]`（type/area/year/star/class/version 等 9~13 组）此前是**常驻**
chip 墙，`catbar` 的 `flex-wrap` + 14px 行距 + 每组独立 margin，实测能把右栏上方占满，
内容卡片区只剩一条缝（用户截图即此状态）。

**改动**：

| 项 | 之前 | 现在 |
|---|---|---|
| 可见性 | 常驻展开 | **默认收起**（`filtersOpen = false`），点开关才铺开 |
| 入口 | 无（只能滚屏） | 分类条同一行、分类条右端「全量下拉」按钮**后方**的「筛选 ▾」开关 |
| 出现条件 | — | `hasRestFilters`（至少一组有 options）才渲染；没有筛选项的源页面完全不变 |
| 状态可见 | — | 收起时若已有筛选值生效，开关挂角标（已选条件数） |
| chip 外观 | `cat-chip`：1px 边框 + 12px 内距 | 去边框、`2px 7px` 内距、12px 字号（`.rest-chips .cat-chip`） |
| 行距 | 每组 `margin-bottom: 14px`（全局 `.catbar`） | 组内 `gap: 1px 2px`、组间 `padding: 1px 0` |
| 标签列 | 自适应宽度（每组左端参差） | 固定 `min-width: 46px`，行首对齐 |
| 面板限高 | 无 | `max-height: 36vh` + 自身滚动（窄窗 30vh），全展开也不压死内容区 |

- 换源（`b.sourceId` 变化）自动收起，避免拿上一批源的展开态压新页。
- 选择逻辑未动：仍走 `onFilterPick → setInput`（可叠加、不覆盖已选分类），`o.header` 仍不可点。
- 分类条与开关用 `.cat-row` 包一层 flex；`CategoryScroller` 不吃满时开关仍紧随其后。
- 内容区保底高度（`#873` 的 `min-height: 140px`）继续兜底。

## 2. 侧栏「RSS 订阅」图标（`apps/web/src/components/NavIcon.vue`）

- 圆点 `(6.7,17.3) → (7.3,16.7)`（继续向右上，沿弧心对角线）。
- 两道弧半径同步 `+1.2`：`7.2/14.2 → 8.4/15.4`（`M5.2 10.4…` / `M5.2 3.4…`）——
  圆点向右上靠会吃掉斜向间隙，弧跟着外扩才能让「圆点↔内弧 ≈2.6」与「内弧↔外弧 ≈5.0」
  两段间隙按用户要求分得更匀；18px 实际渲染下圆点不再贴住内弧。
- 端点/描边/`currentColor` 口径不变，外弧最远点 `(20.6,3.4)` 仍在 24×24 视框内。

---

## 3. 校验

| 项 | 命令/方式 | 结果 |
|---|---|---|
| 全仓类型 | `pnpm -r typecheck` | 10/10 Done，exit 0 |
| Web 测试 | `pnpm --filter @yuedu/web test` | **744/744 pass**（37s） |
| 文档体检 | `node scripts/docs-size.mjs` | 550 个 .md，超标 0 |
| 真机探针（临时 `vite --port 5173` + chrome-headless-shell CDP，未入库） | 苹果 1080P 源 | **10/10** |

探针实测（1440×900）：

- 收起态：`[data-disc-filter-toggle]` 存在且排在分类条之后；面板不渲染；
  `.content-scroll` 高 **607px**，右栏无纵向溢出（`scrollHeight == clientHeight`）。
- 展开态（9 组）：面板高 **283px**、chip `border-top-width = 0px`；内容区仍剩 **316px**；
  面板不撑破右栏。
- 再点收回：面板卸载、`aria-expanded=false`。
- RSS 图标 8× 截图目视：圆点与内弧间隙明显，两段弧间距均匀。

## 4. 产物 / 未做

- 已重建 `apps/web/dist`（`index-CQBhMxIb.js` 内含 `cx:"7.3"`、`data-disc-filter-toggle`），
  用户刷新 3000 即生效；**未重启** 3000 服务。
- 未 push、未 amend；提交按显式路径 add（`DiscoverView.vue` / `NavIcon.vue` / 本文件）。
- `DiscoverView.vue` 在仓库里是 CRLF 存储（`i/crlf`），本轮新增行已统一为 CRLF；
  `git diff --check` 对该文件的 CR 末行报警是**既有现象**（上一轮改动同样 22 条）。
- 次级筛选组的组名仍用源规则原 key（type/area/year…），本轮未做中文化（未在需求内）。
