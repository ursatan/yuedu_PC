# Agent Changelog — 2026-10

> 按发生时间倒序。每条对应 `backlog.md` 编号任务；详细源码/测试/探针过程见当日 git 提交与 `docs/live/project-status.md`。

## 2026-09-30（10 月首条 · 用户 Add 三项 UI 修正）
- **`#168` 阅读界面顶部布局修正**（用户 2026-09-30 Add）。正文视图时左上角**显示当前章节标题**（`r.displayTitle`），移除原书名/作者；底部半透明浮动进度条**去掉章节名**（避免与顶部重复）。涉及 `ReaderOverlay.vue` 的 `.se-head` / `.rd-floatbar`。
- **`#169` 阅读样式入口迁移**（用户 2026-09-30 Add）。① 从「设置→阅读」移除「主题模式」下拉与 `ReadStylePanel`（阅读样式面板）；② 在阅读界面工具栏「搜索」与「下一章」之间新增「样式」按钮，点击打开侧滑样式 tab（复用已有 `sideTab='style'` 浮层，该 tab 内已有 `ReadStylePanel target="book"`）；③ 设置→外观仍保留主题模式，作为唯一入口。
- **`#170` 封面设置生效 + 引入 Legado 默认封面**（用户 2026-09-30 Add）。封面显示书名/作者 / 横排 / 保留标点开关在 `CoverImage.vue` 已有实现；本轮把上游 Legado `app/src/main/res/drawable/image_cover_default.jpg` 放入 `apps/web/public/assets/default-cover.jpg`，并在 `coverParamsFor` / `emptyUiCoverConfig()` 里默认使用它作为底图；`.cv-gen` 增加 `background-size: cover; background-position: center;` 避免小图平铺。★ 逻辑保持：有真实封面时不叠加书名作者，仅在默认/无/失败封面时显示。
- **验收**：全量 typecheck 6 包全绿 · 全量测试 **core 384 / web 111 / facade 33 / maccms 40 / legado 217 / server 26/26** · 端到端 `scripts/probe-ui-fixes-20260930.mjs` **16/16**（★ 防空转：设置→阅读无主题模式/样式面板 + 设置→外观仍有主题模式；顶部章节标题与正文一致 + 无作者；底部进度条无章节名但仍有章节进度/总进度；「样式」按钮位置/打开/面板三连；强制默认封面后 `.cv-gen` 背景图为 `/assets/default-cover.jpg`）。
- **改动文件**：`apps/web/src/components/ReaderOverlay.vue`、`apps/web/src/views/SettingsView.vue`、`apps/web/src/components/ReadStylePanel.vue`、`apps/web/src/styles/ui-theme.ts`、`apps/web/src/components/CoverImage.vue`、`packages/core/src/contract/user-data.ts`、`apps/web/tests/ui-theme.test.ts`、`apps/web/public/assets/default-cover.jpg`、`scripts/probe-ui-fixes-20260930.mjs`。
