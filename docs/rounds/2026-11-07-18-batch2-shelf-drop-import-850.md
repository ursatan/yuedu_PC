# 2026-11-07-18 · #850 第二批轻量入口（1/4）：书架拖入导入（B26）

> 任务来源：用户拍板「B26 书架拖入导入：书架允许把本地文件拖入，触发导入本地书；导入浮层同时支持点击选择与拖入，交互与『源管理 → 导入源 → 上传文件』一致；拖入要有高亮，非支持格式要有可读拒绝，重复文件/重复书要有去处说明」。
> 编号说明：开工时 `rounds-index --next` 给 `#849`，但并行会话已在 `tmp/probe849-curl.mjs`/`probe849-visual.mjs` 占用 `#849`（仿真卷曲）⇒ 按「撞号顺延」改用 **`#850`**；为避开同日序号争抢，文件名用 `18`（并行会话预计用 `17`）。

## 1. 需求与口径

| 诉求 | 实现口径 |
|---|---|
| 书架允许拖入 | 整个 `ShelfView` 根容器作为投放目标；只接管 `dataTransfer.types` 含 `Files` 的拖拽，不干扰书架内文字/链接拖拽 |
| 拖入触发导入本地书 | 拖入文件后自动打开既有「导入本地书」浮层（复用 `AddToShelfDialog` 的 `#extra` + 分组选择），**确认后才上传** |
| 浮层支持点击/拖入 | 文件选择区改为可点击的虚线投放区；点击走隐藏 `input[type=file]`，拖入走同一套 `addLocalFiles()` |
| 与「导入源 → 上传文件」一致 | 高亮态、多文件追加、逐行列出、逐条可读状态；重复按 `name + size + lastModified` 忽略 |
| 非支持格式可读拒绝 | 行内红字列出被拒文件名与支持格式，同时 toast 说明；全部被拒时仍打开浮层让用户看到原因 |
| 重复文件/重复书去处 | 重复文件：行内「已忽略 N 个重复文件（同名 + 同大小 + 同修改时间）」；重复书：行内标「将更新」，tooltip 说明「导入会更新章节并保留阅读进度」 |

支持格式与服务端解析器一致：`txt / epub / umd / pdf / mobi / azw3 / zip`（`.zip` 由服务端解包逐本导入）。

## 2. 实现（仅 `apps/web/src/views/ShelfView.vue`）

- 新增 `LOCAL_BOOK_EXTS / LOCAL_BOOK_ACCEPT / LOCAL_BOOK_FMT` 与 `isLocalBookFile()`；`accept` 常量替换原来的内联列表，避免两处漂移。
- 新增 `addLocalFiles(files)`：一次完成「支持格式筛选 → `fileSig` 去重 → 追加待导入列表 → 拒绝/重复提示」。文件选择框与拖入共用，避免两套行为。
- 新增整页拖拽深度计数 `shelfDragDepth`（抵消子元素间 `dragenter/dragleave` 抖动）与浮层内 `dialogDragging`；浮层投放区用 `.stop`，不触发整页高亮。
- 整页拖入：`onShelfDrop` 清空上一轮结果但保留已挑文件；导入进行中拒绝新拖入并提示。
- 「重复书」判据复用全仓唯一主键 `localBookUrlOf()`，与打开/续读同一口径（`encodeItemKey(b.key)` 比较），不另算一套。
- 模板：根容器增加 4 个拖拽监听 + `.bs-drop-mask` 高亮层（`pointer-events:none`，不挡落点）；浮层 `#extra` 改为 `.imp-drop` 虚线区（`role=button` + Enter/Space 可触发）。
- 样式：新增高亮层、投放区、`已选 N 个`、`.imp-warn`、`.imp-badge`；删除已无引用的 `.imp-pick`。
- 空态文案同步补一句「或把文件拖进书架」。

## 3. 验证

### 3.1 静态检查

- `pnpm --filter @yuedu/web typecheck` 通过。
- `pnpm --filter web build` 通过（仅既有 chunk 体积警告）。

### 3.2 真实 Chromium 实测（临时端口 `3410` + 临时 `YUEDU_DATA_DIR` + 临时 Chrome profile）

探针：`tmp/probe849-b26.mjs`（跑完已删除；服务端与临时目录已清理，未触碰用户 3000）。

| 用例 | 结果 |
|---|---|
| 书架页 `dragenter`（含文件） | 出现整页高亮层，文案「松开导入本地书」，列出支持格式；`dragleave` 后消失 |
| 拖入 `.docx` | 浮层自动打开；行内「已拒绝 1 个不支持的文件：notes.docx（仅支持 …）」；toast 同步；待导入列表为空 |
| 拖入 2 个 txt | 列表逐行 2 项、计数「已选 2 个文件」 |
| 再次拖入同一文件（同 `lastModified`） | 「已忽略 1 个重复文件」；列表仍 2 行 |
| 浮层内点击选择第 3 个文件 | 列表变 3 行（点击路径与拖入共用） |
| 点「导入」 | 服务端落库 3 本；侧栏「本次导入 3 本：…」可逐条读 |
| 已入库书再次拖入 | 行内标「将更新」（更新而非新增） |

**22/22 通过，0 控制台错误。**

## 4. 约束遵守

- 未改 `ReaderOverlay.vue`、`apps/desktop/**`；只改书架视图与轮次文档。
- 不 push、不 amend、未用 `git add -A`；只暂存本轮文件。
- 未重启用户 3000；实测用临时端口/临时数据目录/临时 profile，跑完已清理。
- B27（书架角标）用户已决定不做，另见本轮系列文档。
