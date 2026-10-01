# Agent Changelog — 2026-10

> 按发生时间倒序。每条对应 `backlog.md` 编号任务；详细源码/测试/探针过程见当日 git 提交与 `docs/live/project-status.md`。

## 2026-10-01（用户纠错：`#172`/`#174` 撤销 + `#175` 封面图片侧重做）

- **⛔ `#172` / `#174` 已撤销**（用户 2026-10-01 亲口纠错）。原条目写的「有真实封面时卡片下方不重复显示书名/作者」是**错的**：
  用户口径原文：「**我说的封面，仅指封面图片；不包含图片下方信息**」「封面图片下方三行信息展示，**应始终存在**，退回之前」。
  ⇒ 删掉 `coverGenShowsText()` / `cardShowsText()` / `cardTextHidden()`、删掉 `CoverImage` 的 `plain` 开关、
  删掉四个视图里的 `.ph` 覆盖层（它就是「把字画回封面上」的旧做法）；发现页/书架/影院/首页的下方信息行全部改为**无条件渲染**。
  ★ 顺带发现并补上一个会致**信息丢失**的洞：首页「继续观看/继续阅读」原本**没有下方信息区**（信息只画在封面的 `.ph` 上），
  `.ph` 一撤、有真封面时片名就彻底消失 ⇒ 新增 `.p-nm/.p-au` 三行（与书架/影院同口径）。
- **`#175` 封面图片侧按上游重做**。逐条对齐 `CoverImageView.onDraw`（`:199-227`）的判据：
  有真图且加载成功 ⇒ 画真图不画字；无地址 / 加载失败 / 强制默认 ⇒ 默认封面占位**并画书名+作者**。
  · **配色**：`coverTextColors` 走**深浅双圈 text-shadow**（8 方位 × 2 圈 + 中心，共 20 条）——
    照抄上游「先 STROKE(底色) 再 FILL(强调色)」的结构，但**颜色不能照抄**：上游底是纯色，
    本仓底是图片（内置默认封面是**浅色宣纸**）⇒ 旧的白字+黑投影落在上面完全看不见。
    底图明暗预判不出来，所以深浅各画一圈，任一底色总有一侧起作用。`coverTitleDivisor` 阈值 10 由上游 4:3 公式在本仓 2:3 竖版上解出。
  · **发现页圆角**：`.poster-wrap` 补 `border-radius: 10px; overflow: hidden`，与书架 `.book-card .poster` 逐值一致。
- **★ 本轮修的两个真缺陷（都不是「源报错」类）**：
  ① **图片解密脚本缺 `InputStream` 语义**。猕猴桃漫画/漫蛙的封脚本首行是 `const view = result.readAllBytes();`，
  本仓只给裸 `Uint8Array` ⇒ `TypeError: result.readAllBytes is not a function` ⇒ 封面解密失败、回退原图。
  判据来自 `OkHttpStreamFetcher.kt:129-146`：上游对 **manga 传 `bytes()`、对 cover 传 `byteStream()`**，即封面脚本拿的是流。
  修法 `packages/core/src/selector/image-bytes.ts` 的 `asImageStreamResult`（零拷贝注入 `readAllBytes`/`available`/`readBytes`/`close`，非枚举，保住 ByteArray 下标语义）。
  ② **列表项作者恒为空且不报错**。`UnifiedItem`（`packages/core/src/contract/types.ts:92-110`）**没有 `author` 字段**，
  引擎把作者写在 `payload.author` ⇒ 3 处传 `it.author` 恒为空串，表现为「默认封面永远画不出作者」。
  统一读法 `apps/web/src/utils/list-item.ts` 的 `itemAuthor`/`itemLastChapter`；源没给就留空，**不拿 `subtitle` 顶替**。
- **验收**：`pnpm -r typecheck` 7 包全绿 · `pnpm -r test` 全绿 · web 两个新测试 **21/21**
  （`ui-theme` 17 含配色/字号两组的代数自证、`list-item` 4）· 端到端 `scripts/probe-166-cover-text.mjs` **36/36**：
  A 浅色宣纸底竖排像素级可见（std 0.2281）· **B 防空转**关掉书名后 std 降到 0.1343（宣纸底自身有花纹，故阈值取 85% 而非「退回纯色」）·
  C 深底仍可见（std 0.2442，且断言底图确实暗 meanL 0.188）· D 横排字号 = 宽/7（84.0px⇒12.0px）· E 字号除数跟字数一致 ·
  F 有真封面时不生成封面 · **G 有真封面时下方书名仍在** · **G2 七个信息行无条件渲染**（判定逻辑自带 4 个自测样本，
  前后修过三版：固定回看 4 行会吞兄弟节点的 v-if；只认含 `<` 会穿过闭合行；认「含 `<` 或 `>`」又会把跨行属性中间行当标签行）·
  H 圆角 10px + overflow:hidden + 四个视图样式段无 `.ph` 残留。
  ★ 探针查发现页/书架/影院时**改用源码级断言**（这些页按 `meta.kinds` 过滤，临时数据目录里只有 `kind:'demo'` 的演示源 ⇒ 本来就没有卡片，
  用运行时断言会是空跑）。**每次验证都用「独立端口 + 独立 `YUEDU_DATA_DIR` 起实例、探针、关实例」打包在同一次调用内** ——
  用户 2026-10-01 投诉过「你发起后台服务时我自己起的服务会离线」⇒ **禁止 `taskkill /F /IM node.exe`**，只关自己记下 PID 的进程。
- **改动文件**：`packages/core/src/selector/image-bytes.ts`（新）、`packages/core/src/selector/index.ts`、
  `packages/core/src/__tests__/image-bytes.test.ts`（新）、`packages/engine-legado/src/engine.ts`、
  `packages/engine-legado/src/__tests__/image-decode.test.ts`、
  `apps/web/src/components/CoverImage.vue`、`apps/web/src/styles/ui-theme.ts`、`apps/web/src/utils/list-item.ts`（新）、
  `apps/web/tests/ui-theme.test.ts`、`apps/web/tests/list-item.test.ts`（新）、
  `apps/web/src/views/{DiscoverView,ShelfView,VideoLibView,DashboardView}.vue`、`apps/web/src/views/SearchView.vue`、
  `apps/web/src/components/VDetailOverlay.vue`、`apps/server/src/demo-engine.ts`、
  `scripts/probe-166-cover-text.mjs`（新）。
- **待用户处理（我没有擅自改用户数据库）**：`data/yuedu.db` 的 `prefs.cover` 四项
  `coverShowName`/`coverShowAuthor`/`coverShowNameN`/`coverShowAuthorN` **全为 `false`**，
  而契约默认是 `true` ⇒ 属历史/用户数据。**需在「设置 → 封面」把「显示书名/作者」四个开关打开**，否则默认封面上不会画字。

## 2026-09-30（10 月首条 · 用户 Add 三项 UI 修正）
- **`#168` 阅读界面顶部布局修正**（用户 2026-09-30 Add）。正文视图时左上角**显示当前章节标题**（`r.displayTitle`），移除原书名/作者；底部半透明浮动进度条**去掉章节名**（避免与顶部重复）。涉及 `ReaderOverlay.vue` 的 `.se-head` / `.rd-floatbar`。
- **`#169` 阅读样式入口迁移**（用户 2026-09-30 Add）。① 从「设置→阅读」移除「主题模式」下拉与 `ReadStylePanel`（阅读样式面板）；② 在阅读界面工具栏「搜索」与「下一章」之间新增「样式」按钮，点击打开侧滑样式 tab（复用已有 `sideTab='style'` 浮层，该 tab 内已有 `ReadStylePanel target="book"`）；③ 设置→外观仍保留主题模式，作为唯一入口。
- **`#170` 封面设置生效 + 引入 Legado 默认封面**（用户 2026-09-30 Add）。封面显示书名/作者 / 横排 / 保留标点开关在 `CoverImage.vue` 已有实现；本轮把上游 Legado `app/src/main/res/drawable/image_cover_default.jpg` 放入 `apps/web/public/assets/default-cover.jpg`，并在 `coverParamsFor` / `emptyUiCoverConfig()` 里默认使用它作为底图；`.cv-gen` 增加 `background-size: cover; background-position: center;` 避免小图平铺。★ 逻辑保持：有真实封面时不叠加书名作者，仅在默认/无/失败封面时显示。
- **验收**：全量 typecheck 6 包全绿 · 全量测试 **core 384 / web 111 / facade 33 / maccms 40 / legado 217 / server 26/26** · 端到端 `scripts/probe-ui-fixes-20260930.mjs` **16/16**（★ 防空转：设置→阅读无主题模式/样式面板 + 设置→外观仍有主题模式；顶部章节标题与正文一致 + 无作者；底部进度条无章节名但仍有章节进度/总进度；「样式」按钮位置/打开/面板三连；强制默认封面后 `.cv-gen` 背景图为 `/assets/default-cover.jpg`）。
- **改动文件**：`apps/web/src/components/ReaderOverlay.vue`、`apps/web/src/views/SettingsView.vue`、`apps/web/src/components/ReadStylePanel.vue`、`apps/web/src/styles/ui-theme.ts`、`apps/web/src/components/CoverImage.vue`、`packages/core/src/contract/user-data.ts`、`apps/web/tests/ui-theme.test.ts`、`apps/web/public/assets/default-cover.jpg`、`scripts/probe-ui-fixes-20260930.mjs`。

## 2026-09-30（用户 Add 第二波 UI 修正 · `#171`/`#172`/`#173`）
- **`#171` 阅读界面顶部/底部布局再修正**（用户 Add）。正文视图时 `.se-head` 左上角**移除当前章节标题**；顶部 `.rd-pos` 改为显示**书名 + 作者/副标题**；底部 `.rd-floatbar` **加回章节名**。详情视图仍保留左上角书名/作者。改 `ReaderOverlay.vue`。
- **`#172` 封面卡片文字显示条件修正**（用户 Add）。Discover 海报卡片在**有真实封面图片时**，不在封面外重复显示书名/作者；仅在默认/无/失败封面时显示卡片标题/副标题行。实现：引入 `coverGenShowsText()` 判定，默认封面自带书名作者时隐藏卡片自身信息层。列表视图（Search）不受影响，书名仍正常显示。
- **`#173` 阅读样式入口改为独立浮层 + 目录侧滑只保留四类 tab**（用户 Add）。① 点击工具栏「样式」按钮弹出**独立浮层**（`.rd-dlg-style`），不再挂载到右侧目录侧滑；`ReadStylePanel.vue` 重写为顶部分类入口（排版 / 背景 / 文字 / 边距 / 标题 / 下划线 / 简繁）+ 滑块 + 按钮组的紧凑交互；新增「简繁」分类，把 `chineseConverterType` 收进阅读界面。② 目录侧滑只保留 **目录 / 书签 / 标注 / 搜索**，移除「样式」tab；新增「标注」tab 展示本书划线高亮列表，支持跳转与删除。
- **验收**：全量 typecheck 6 包全绿 · 全量测试 **core 384 / web 111 / facade 33 / maccms 40 / legado 217 / server 26/26** · 端到端 `scripts/probe-ui-fixes3-20260930.mjs` **19/19**（★ 防空转：正文视图顶部左无标题/中央有书名作者/底部有章节名；样式按钮打开的是独立浮层而非侧滑；侧滑恰好 4 个 tab 且含「标注」；无标注时「还没有标注」空态；真实封面卡片无默认封面文字层；列表视图书名仍显示）。
- **改动文件**：`apps/web/src/components/ReaderOverlay.vue`、`apps/web/src/views/DiscoverView.vue`、`apps/web/src/components/ReadStylePanel.vue`、`scripts/probe-ui-fixes3-20260930.mjs`。
- **补充提交 `d04578a`**：把「简繁转换」也从「设置→阅读」移除，入口彻底归到阅读界面样式浮层；改 `apps/web/src/views/SettingsView.vue`。
