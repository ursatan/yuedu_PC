# Agent Changelog — 2026-10

>按发生时间倒序。每条对应 `backlog.md` 编号任务；详细源码/测试/探针过程见当日 git 提交与 `docs/live/project-status.md`。

> ⚠️ **本文件已按阈值轮换（2026-10-01，`#182`）** —— 本文件已达19KB（阈值 8000 字），
> 后续条目写入 **[`agent-changelog-202611.md`](agent-changelog-202611.md)**。
> 按规则「**只追加，绝不修改删除已有内容**」⇒ 本文件**保持原样、条目一条不删**，
> 那两条 2026-09-30 的条目也**不搬走**。⚠️ 因此查历史要**先翻本文件、再翻 202611**，
> 别以为「文件名叫 10 月 ⇒ 内容都是 10 月」。

## 2026-10-01（用户 Add 七项：`#178`~`#181` + 两条环境诊断）

- **`#178` 离线判定加去抖**（用户 2026-10-01：「多次出现：服务离线 · 627 源 ⚠ 离线（本地可用）」）。
  ★ **先证伪「服务端掉线」**：连续 20 次 `GET /api/engines` **全 200** ⇒ 真因在前端——
  「**任何一次**请求失败就翻译成『已离线』并立刻显示」。而服务端是**单进程 Node**：跑大搜索 / 封面解密时
  `/api/engines` 这种轻请求排在后面，旧的 **4s 超时 + 单次失败即翻面** ⇒ 服务端一忙就闪一次。
  改法（策略仍只此一份，`utils/server-sync.ts`）：`OFFLINE_AFTER_FAILURES = 3`；
  **恢复只一次成功就立刻翻回**（去抖只挡失败 —— 误报代价全在「显示离线」这一侧：用户看到会以为改动没存上，
  甚至去检查数据、重做一遍操作）；新增 `reportServerReachableNow`（手动 ⟳ 重试跳过去抖）与
  `resetReachabilityStreak`（仅供测试）；`stores/sync.ts` 的 `PING_TIMEOUT_MS` 4s→15s，并**删掉它自己
  那套阈值**（两层阈值互相干扰）。★ 手动探活**无论成败都清零计数**，否则「手动失败 1 次 + 心跳失败 2 次」
  会凑够阈值而误判。
- **`#179` 恢复前端热更新**（用户 2026-10-01：「前端的修改不是热更新吗？为什么我修改后刷新页面不能看到反馈」）。
  ★ 根因不是「改了没生效」，而是**本仓根本没有热更新这回事**：服务端（3000）把 `apps/web/dist` 这个
  **构建产物**当静态文件发出去，而 vite dev server 早已停止（`apps/web/` 下还留着 5 个 9-28 的
  `vite.config.ts.timestamp-*` 残留）⇒ 改 `src` 后刷新，拿到的仍是上次 build 的旧 JS。
  新增 **`start-web-dev.bat`**：只起 vite（5173），`/api` 反代 3000，**完全不碰用户自己起的 3000**
  （端口占用只判 5173，不按进程名批杀任何东西）。用法：双击它 → 开 `http://127.0.0.1:5173`
  → 之后改 `src` 存盘即自动更新；3000 那个窗口照旧留着（数据都在那边）。
  `vite.config.ts` 补三处：`host:true`（★ **不加则 vite 只绑 IPv6 `[::1]`**，浏览器把 localhost
  解析成 127.0.0.1 就连不上）、`port:5173`、`strictPort:true`（被占就报错，别静默换端口）。
- **`#180` 切分类时旧封面残留闪现**（用户 2026-10-01：书院/影院发现页切分类，加载图片时看到之前图片残留）。
  两个根因**各堵一半**：① **组件侧** —— `CoverImage` 加 `loading/success/error` 状态机，
  `watch(wantReal)` 里封面 url 一变立刻 `state='loading'` 且 **`shown=''`（不挂 src ⇒ 浏览器卸载旧图）**，
  并用 `token` 防「后发先至」的旧请求覆盖新图；`loading` 帧**不画字**（否则「旧书名配新封面」）。
  根因是浏览器**换 `src` 不会立即卸载旧图**，要等新图 `decode()` 完成。
  ② **列表侧** —— `:key` 由数组下标改为**内容身份** `itemIdentity(it)`（`utils/list-item.ts` 新增）：
  下标在切分类时两批数据**完全相同**（0,1,2…）⇒ Vue 判定「同一批节点」⇒ 只更新属性、不重建 DOM
  ⇒ 组件实例被复用。已改 `DiscoverView`（网格+列表）与 `SearchView`。
- **`#181` 生成封面竖排布局对标上游**（用户附参考图：竖排书名多列居左 + 作者单列在右 + 宣纸底装饰边框）。
  ★ 原CSS 与上游差在**算法层面**，不是几个百分点：`CoverImageView.kt:100-135` 的
  `coverTitleColumnOffsets` 逐字推进 Y 游标，`nextY > H*0.9` 时末字压缩 `textHeight/5`、否则换列；
  `nextY > H*0.8 && remaining>2` 也提前换列；换列后 `nextY = H*0.2 + textHeight*line`；
  各列**底部对齐**（`:94-98`）。作者在**最右一列** `x=W*0.8`、字号 `W/10`、越 `H*0.95` 即截断（`:404-420`）。
  已把算法移植为 TS 纯函数 `coverTitleColumns` / `coverTitleColumnStartY` / `coverTitleLayout` /
  `coverAuthorLayout`（`styles/ui-theme.ts`），并用 **`ResizeObserver` 实测像素宽高**喂进去——
  ★ **不能假设比例**：发现页是 2:3、影院是 3:4，固定比例会算错列数（与上游 `renderWidth/renderHeight` 同构）。
  逐字绝对定位，列 `left` 是**中心线**（上游 `textAlign=CENTER`，`:361`）⇒ 配 `translateX(-50%)`。
- **环境诊断两条（都不是代码问题）**：
  - **「目前还有两个后台服务，你是在用还是没用？」** —— 查明那两个 node 是 **WorkBuddy 自己的插件进程**
    （sheetagent 表格 MCP、weixinpay MCP），**唯一服务是用户自己起的 3000**（`server-bundle.mjs`）
    ⇒ **无可关对象**，全程未干扰用户服务。
  - **「蓝牙键盘没响应 / 鼠标双击变成打开文件夹属性」** —— 取证结论**排除系统设置类原因**：
    `MouseThreshold`/`MouseSpeed` 均为空（＝默认双击速度）；粘滞键 / 筛选键 / 鼠标键的 `Flags`
    低位**都是 0（＝关闭）**；`HKCU\...\Directory\shell` 下那三个第三方动词
    （Trae CN / WorkBuddy / WeTypeFileTransfer）**只是右键菜单项，不影响双击**；
    蓝牙设备 `HID Keyboard Device status=OK`。用户重连蓝牙后恢复 ⇒ **归因蓝牙 HID 连接掉线**。
    ⚠️ 取证时的工具限制（本机）：`reg.exe` 被沙箱拉黑、`Add-Type` 被拦、
    PowerShell 工具直接输出为空 ⇒ 必须 `Out-File` 落盘到 `tmp/` 再 `Read`。
- **★ 本轮踩到并已写进代码注释的坑**：
  **(a)** `let n=0` 后 `return { changes: n }` 返回的是**数值副本**，闭包自增的是另一个变量
  ⇒ 断言永远读到 0，**现象极像「状态机没生效」，实际是测试自己写错了**；
  **(b)** `node:test` 顶层 `test()` **默认并发执行**，验模块级单例（`serverOffline`/`failStreak`）
  的状态机测试必须显式 `{concurrency:false}`；
  **(c)** 探针 `evaluate(`...`)` **模板字符串内的注释里出现反引号会提前结束字符串**，
  报错指向注释里的类名（`col is not defined`）而不是代码，极难定位；
  **(d)** 探针断言**必须限定被控对象** —— 跨源搜索 116 张里只有 2 张来自 demo，其余真实源封面走
  `/api/proxy`（`Fetch` 域没拦）⇒ 统计全页会把「真实源正常显示封面」误判成「状态机没生效」；
  **(e)** 发现页按 `s.kind==='legado'` 过滤，而 demo 源是 `kind:'demo'` ⇒ **它永远进不了书院列表**
  ⇒ 封面类探针只能跑搜索页（`#/search?q=demo`）；
  **(f)** `YUEDU_BOOK_DIR` 要指 `data/sources/book-482`（485 个源），
  写 `apps/server/sources/book-482`（**不存在**）只会加载 2 个内置源 ⇒ 表现为「发现页一个源都没有」。
- **验收**：web 全量 **145/145** · typecheck 绿 · 纯函数单测 `cover-layout` **14/14**、
  `item-identity` **7/7**、`sync-reachability` **7/7** · 真浏览器
  `scripts/probe-176-177-cover.mjs` **30/30**（跑在临时实例 3422 + 独立 `YUEDU_DATA_DIR` 上，
  跑完只杀自己记下的 PID，**3000 全程 200**）。★ 核心防空转断言：**在切到 loading 的那一帧**
  就要求受控卡片的 `.cv-img` 为 0 —— 只断言「切走后新图出现」的话，旧图闪现也会混过去。
- **改动文件**：`apps/web/src/utils/server-sync.ts`、`apps/web/src/stores/sync.ts`、
  `apps/web/src/components/CoverImage.vue`、`apps/web/src/styles/ui-theme.ts`、
  `apps/web/src/utils/list-item.ts`、`apps/web/src/views/{DiscoverView,SearchView}.vue`、
  `apps/web/vite.config.ts`、`start-web-dev.bat`（新）、
  `apps/web/tests/{sync-reachability,cover-layout,item-identity}.test.ts`（新）、
  `scripts/probe-176-177-cover.mjs`（新）
- **提交**：`cd92e8b`（`#178`）· `8f47281`（`#179`）· `2816f46`（`#180`/`#181` 验收）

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
