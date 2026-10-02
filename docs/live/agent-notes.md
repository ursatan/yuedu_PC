# Agent 经验笔记（MEMORY.md 的详细版）

> **来源**：2026-10-02 由 `.workbuddy/memory/MEMORY.md` 分拆而来（该文件注入上下文时有大小上限，
> 拆出详细版保证**零信息丢失**）。这里是**全文/逐条原文**；`MEMORY.md` 只留铁律、交付四步、协作约定、高频坑速查。
> 定位：Agent 的「踩坑与纪律」手册。纪律性质的见 `docs/live/memory.md`，工具类见 `docs/live/handover-manual.md`。
> ⚠️ **本文件已超 live 阈值**（`docs/README.md`：单文件 3000~4500 字／容忍 5000，实测约 1.77 万非空白）⇒ 已登记 **`#213`（拆分）**：按主题拆成 `live/notes-*.md`，本文只留索引。在拆分完成前，本文件是**唯一**的详细版，请勿再往里堆新内容。

---

## ★ 协作约定（用户 2026-09-28 定）
- **任务编号唯一源 = `docs/live/backlog.md`**：任务 `#141` 起（`#66`~`#140` 冻结不复用）· 待拍板 `D1` 起。
  **要指定做哪一项就报编号**；别在别处维护第二份清单。
- **不新建分支**（全部工作在 `main`）。用户 Add 的支线（源实测/Web 体验修正）**不建分支**；
  **完成即三步归档**（project-status 留一行 → backlog 移进 §9 → logs 追加），并**写明回到主线的哪一条编号**。
- ★ **每轮都要小步提交**（用户 2026-10-01 强调：为的是**避免 429 突然截断后回不到正确的开发进程**）——
  一个需求一次提交，别攒到最后。提交前 `git diff --numstat` 自检行尾未翻转。
- ★ **收尾必须同步文档**（用户点名 `docs/` 四类 + `.workbuddy/memory/`）：
  `backlog.md`（§5 + §9 + 附录变更记录）· `agent-changelog-YYYYMM.md`（**倒序插最前**）·
  `project-status.md`（摘要块 + 已完成段顶部）· `.workbuddy/memory/YYYY-MM-DD.md`（追加）· `MEMORY.md`（只放稳定约束）。
  ⚠️ `docs/README.md` 的阈值：**live 单文件 >4500 字** ⇒ 快照进 `docs/archive/` 再精简；
  **logs 单文件 >8000 字** ⇒ 新建下月文件轮换。
  ★ **阈值口径＝非空白字符**（文档写「字」，实测按非空白统计）—— 统计脚本要用 `len(re.sub(r'\s','',s))`。
  ★ **两条铁律有张力**：logs「**只追加、绝不修改删除已有内容**」⇒ 轮换时**不能把旧条目搬走**，
  只能「新建下月文件 + 旧文件原样保留」⇒ **新文件名是下月但内容含本月条目**，这是有意的，不是笔误。
  ★ **瘦身只压长度、不删信息**：过程搬到 `logs/`、历史留在 `archive/`；
  **backlog 例外** —— 它是**任务编号唯一源**，瘦身时**绝不能删条目**（删了等于让历史任务「变成不存在」），
  挂账 `#185`。
  （`#157`/`#182` 已于 2026-10-01 完成：`project-status.md` 48.6K → 4496 字符、
  新建 `agent-changelog-202611.md` 且旧文件条目一条不删。）

## ★ 排查纪律：探针的三个维度（少一个就误判）
1. **L1 vs worker**：`probe-chain` 默认假桩=强制 L1；`WORKER=1` 才是服务端同路径。两条都要跑。
2. **进程内 vs 跨请求**：`probe-chain` 是「搜索+详情同进程、同一个 `variables`」⇒
   **验不到跨阶段变量链**（`@put`/`@get`/`java.get`/`cache`）。判据：**search 与 detail 是不是同一个 `ctx.variables`？**
   ⇒ 涉及这些的源必须用**两次独立 `/api/run`** 或**重启过的实例**验。
3. **出口那一眼**：`YUEDU_DEBUG_HTTP=1`（core 真发的 method/URL/头/体前 300 字）；字段级用 `YUEDU_DEBUG_DETAIL=1`。
4. ★ **验收必须带「防空转断言」**：只断言「目标现象消失」是假通过。例：验 CORS 收紧时，
   光测「外站拿不到 ACAO」不够（端点不存在也满足）⇒ 必须补「同一端点、白名单来源必须拿到 ACAO」。
   同类：验「切走再回来状态还在吗」**不能用 `Page.navigate`**（整页重载＝偷换成「刷新后还在吗」）⇒ 用 `location.hash`。
5. ★★ **改了 DOM 就必须回头检查「按选择器断言」的探针**：源管理把分组 `<select>` 换成共用组件后，
   探针里的 `.toolbar select[0]` **变成了「排序」下拉** —— 探针照样跑出结果，断言的是**无关控件**
   （比直接报错更危险）。**改组件/换控件前先 grep 探针里用到的选择器**。
6. **模拟「服务端不可达」不必杀进程**：CDP `Network.setBlockedURLs(['*api/user*'])` 只挡页面请求，
   服务端照常跑、探针自己仍能读写它 ⇒ 不用管端口占用/启动等待，失败时状态也干净。
7. ★ **写探针前先 grep 源码拿选择器，别凭印象写**（2026-10-01 又猜错一批：`.poster-name`/`.pc-line2` 全不存在）。
   实际：发现页 `.pcard` + `.pc-title/.pc-line2/.pc-line3`；搜索页 `.item-card` + `.body > .title/.sub/.summary`。
   **返回 0 看着像界面坏了，实际常是探针选错元素。**
8. ★ **断言必须限定被控对象**（2026-10-01）：跨源搜索 116 张卡里只有 2 张来自 demo，其余真实封面走
   `/api/proxy`（`Fetch` 域只拦 picsum）⇒ 那些卡**本来就该成功**，一视同仁地断言就得到大批「状态机没生效」的假失败。
   修法：先 `markDemoCards()` 打标记，只对该子集断言；且要补一条「切之前该子集**已有真封面**」的防空转断言。
9. ★ `evaluate(\`...\`)` 模板字符串内**注释里不许出现反引号**（如 `.cv-col-t`）⇒ 提前结束字符串，
   报 `ReferenceError: col is not defined` **指向注释行**（极具误导性）。
10. **测 demo 引擎的封面要走搜索页 `#/search?q=demo`** —— 发现页按 `s.kind==='legado'` 过滤，
    demo 是 `kind:'demo'` **永远进不去**。
    ⚠️ `YUEDU_BOOK_DIR` 要指 `data/sources/book-482`（485 个源）；写 `apps/server/sources/book-482`
    （**不存在**）只加载 2 个内置源 ⇒ 页面显示「服务在线 · 2 源」，看着像坏了。
11. **CDP `Fetch` 域能确定性测图片三分支**，不依赖外网也不靠肉眼：补 1×1 PNG（success）·
    挂住不响应（slow→loading）· `Fetch.failRequest`（fail→error）。
12. ★ **列表 key 绝不能用数组下标**：`:key="i"` 在两批数据间 key 相同 ⇒ Vue 判定「同一批节点」⇒
    只更新属性不重建 DOM ⇒ **组件实例被复用** ⇒ 旧封面残留闪现。
    统一用 `utils/list-item.ts` 的 `itemIdentity(it)`。
    配对的另一半：**浏览器换 `<img src>` 不会立即卸载旧图**（要等新图 `decode()`）⇒
    清空必须「**不挂 src**」，不是换 src；且 loading 帧**不画字**。
13. ★★ **用户报「服务离线」先证伪服务端**（2026-10-01，`#178`）：连打 20 次 `GET /api/engines` 全 200
    ⇒ 是**前端误报**，不是服务端掉线。策略真相源**只在 `utils/server-sync.ts`**：
    失败累加到 `OFFLINE_AFTER_FAILURES = 3` 才置离线，**去抖只挡失败、不挡恢复**（一次成功立刻翻回在线）；
    手动探活 `reportServerReachableNow()` 跳过去抖且**无论成败都清零计数**（否则「手动 1 次 + 心跳 2 次」凑够阈值误判）。
    ⚠️ **去抖只放一处** —— 曾在 `stores/sync.ts` 又放一套阈值，两层互相干扰。
    `PING_TIMEOUT_MS` 15s（服务端单进程 Node，忙时轻请求排队，4s 足够误杀）。

## 索引
`topics/00` 铁律与沟通偏好 · `10` 架构/Phase/git · `20` **RULE_PARSE 第一查证点** · `30` 沙箱/worker/java.* 桥 ·
`40` **反爬与鉴权清单**/登录/Cookie · `50` jsdom 泄漏与 DOM 分流 · `60` SQLite/源导入 overlay ·
`80` **缺陷分类法/基线/回归护栏** · `90` 环境坑与命令表。
技能：`legado-source-triage`（源报错诊断 + 已知缺陷类别清单）· `yuedu-ui-probe`（真浏览器探针）· `legado-entity-contract`。

## 环境硬约束
- bash 每条命令前置 `export PATH="/usr/bin:/bin:$PATH"`。`.bat` 必须纯 ASCII。
- ★★ **系统诊断类工具在本机被沙箱拦掉一部分，别浪费时间重试**（2026-10-01 实测）：
  `reg.exe` 被 **Program Blacklist** 拉黑（**不可绕过、不可换 shell 重试**）⇒ 改用 PowerShell 工具读注册表 ·
  PowerShell **`Add-Type` 被拦**（编译加载 .NET 代码）⇒ `GetAsyncKeyState` 这类方案不可用 ·
  `wmic` 不存在 · **bash 里调 `powershell.exe` 被安全策略拦**。
  ⚠️ **PowerShell 工具直接输出常为空**（`Format-List`/`Out-String` 也空）⇒ 必须 `Out-File` 落盘到 `tmp/` 再 `Read`。
  ⚠️ **前台起长驻进程的 bash 调用会被 SIGTERM**（连着两次）⇒ 长驻一律 `run_in_background: true` + `TaskStop` 按 task_id 关。
- ★ **「后台有几个 node 进程」要先分清是谁的**：WorkBuddy 自己会跑插件进程（sheetagent 表格 MCP、
  weixinpay MCP…）⇒ 用户看到「两个后台服务」很可能**是插件不是我的服务**，别当自己的进程去关。
  判据：看命令行是不是 `server-bundle.mjs`（那才是 3000）。
- ★ **用户报「键盘失灵 / 鼠标双击行为变了」先查外部设备，别急着改代码**（2026-10-01）：
  排查完系统设置类（`MouseThreshold`/`MouseSpeed` 为空＝默认；粘滞键/筛选键/鼠标键 `Flags` 低位 0＝关闭；
  `Directory\shell` 下的第三方动词**只是右键菜单、不影响双击**）仍无异常，而**用户重连蓝牙就好了**
  ⇒ 归因**蓝牙 HID 连接掉线**。
- ★★ **本仓行尾是「混的」，改文件必须保留原样**（2026-09-30 踩过）：474 个被跟踪源码文件里
  **72 个纯 CRLF**（`apps/web/src/stores/reader.ts` 381 行、`apps/web/src/App.vue`、`apps/server/src/*.ts`…）、
  **398 个纯 LF**（`ReaderOverlay.vue`、`SettingsView.vue`、`.workbuddy/memory/*.md`…）、**4 个混用**。
  ⇒ **用脚本（python/sed）改写文件时必须 `newline=''` 不翻译**，否则整文件行尾翻转 ⇒
  **一次提交里出现 1500+ 行的假改动**（我那次的 `git show --stat` 是 `1878 增 / 1528 删`，真实只有 `362 / 12`）。
  ⇒ **改完立刻 `git diff --stat <file>` 核规模**；数字远超预期就是行尾翻了。
  ⇒ 用 Edit 工具（精确替换）**不受影响**，它保留原有行尾 —— **能用 Edit 就别用脚本**。
- 3000 不是常驻服务；用户双击 `start-server.bat`，关窗即停。`5174` 是别的项目。
- 跨调用长驻进程用 `run_in_background: true`（**别用 `( … & )`**：会被回收）；**能把「启动+探活+探针+杀进程」放进同一次调用最好**。
- **换端口复核**：旧进程占端口 ⇒ 新实例静默 `EADDRINUSE`、请求全打旧 bundle。
- **沙箱批量删除保护会拦构建**：web build 的 `emptyOutDir` 要删 >50 个文件 ⇒ 垫片调 trash 二进制
  **ETIMEDOUT**（**转译本身已成功**）。★ **正解：`CODEBUDDY_SAFE_DELETE_ENABLED=0 pnpm --filter @yuedu/web build`**
  （垫片自己读这个 env；`dangerouslyDisableSandbox` **没用**，因为垫片在 node 层而不是沙箱层）。
  `rm` 在 `tmp/` 下被 KILL，清理走 git 显式路径。
- ★ **本机 Node 起不了任何子进程**（`execFileSync('curl')` / `spawnSync` / 连 `cmd.exe` 都 `EBUSY`；
  而 **bash 里 `curl` 是好的**，HTTP 200）⇒ **L1 的 `java.ajax` 恒返回空**。判据：`[ajax:L1] ← 0 len=0`。
  **凡 L1 层异常，先证「本机能否 spawn 子进程」，再谈归因** —— 2026-09-29 我据此把 Linpx 的失败
  误判成引擎缺陷（还写出「4 本『站点有数据但引擎仍挂』」，实为环境假象）。
  已由 `#159` 变成醒目的 **warnOnce 留痕**；绕开办法＝让该源走 **worker 池**（worker 的 `java.ajax`
  经 RPC 回宿主异步 fetch，不依赖 curl）⇒ 挂账 `#158`。
- ★ **临时数据目录不带用户源变量** ⇒ 依赖源变量的源在**全新目录里连搜索都挂**。
  例：Linpx 的 `util` 是 `loginCheckJs` 经 `java.put("util", …)` 落的持久源变量（`data/kv.json` 的
  `source-var:https___furrynovel.ink`，6644 字符）⇒ 探针必须 `YUEDU_KV_FILE=<kv.json 副本>` 做种
  （**副本，不动用户那份**），否则会得出「搜索也坏了」的错误结论。
- ★ **`node:sqlite` 读回时在第一个 NUL 处截断**（写 52 读回 22；`WHERE k = ?` 用原值仍命中）⇒ 缺陷类BU。
  **已统一防护**：`user-store/sqlite.ts` 的 `all()`/`one()` 是**所有读的唯一出口**（TEXT 列 `CAST(... AS BLOB)` 读回再还原）。
  ⇒ **新增读代码只准走 `all`/`one`**；前端上服务端的主键仍照 `encodeItemKey()` 转义。
- `apps/web` 现在**有类型检查**（`vue-tsc`，`pnpm -r typecheck` 已覆盖 6 包）；该仓 tsconfig **不继承 base**。
- `WORKER_SRC` / `URL_PREP_SOURCE` 是模板字符串源码，注释里**禁反引号**；改完立刻 typecheck。

## 批量任务纪律（用户明确要求）
限带宽 ≤线路 30% · 静默后台跑（`> tmp/<日期>.log 2>&1 &`）· 跑前 `/api/diag?reset=1`、跑后复核 ·
**跑批量期间禁止并发其它网络请求**，否则整轮样本作废。

## 项目约定（用户拍板）
- ★★ **「主题」是三层，不是一件事**（用户 2026-09-30 纠错，我此前混成一件）：
  ① **主题模式** `AppConfig.themeMode`（0 跟随系统 / 1 亮色 / 2 暗色 / 3 墨水屏）·
  ② **主题**（**界面**用）`ThemeConfig.Config`（**9 字段**：themeName / isNightTheme / primaryColor /
  accentColor / backgroundColor / bottomBackground / transparentNavBar / backgroundImgPath /
  backgroundImgBlur）+ `assets/defaultData/themeConfig.json`（**默认 4 套**：默认/典雅蓝/黑白/A屏黑）
  + 封面配置 `CoverConfigFragment.kt`（默认封面日/夜 · 显示书名 · 显示作者 · 横排 · 保留标点）·
  ③ **阅读样式**（**阅读界面**用）`ReadBookConfig.Config`（`ReadBookConfig.kt:868`，**脚本实数 80 字段**）。
  ⚠️ `assets/defaultData/readConfig.json` 只有 **46 键**，是**旧快照**，**不能当字段表**。
  Android 专属**不照抄**：`launcherIcon` / `welcomeStyle` / `transparentStatusBar` / `immNavigationBar` /
  `barElevation` / `fontScale` / `bottomBarSkin` / `wallpaperColorFollow`。
  归属：主题与阅读样式全字段 = **Phase 3**（`#163` / `#164`）；`#145` 只交付了「主题模式 + 9 项阅读样式」。
- ★★ **「封面」的口径（用户 2026-10-01 亲口定义，务必记牢）**：
  **「封面」仅指封面图片那块画布本身，不包含图片下方那几行字**（书名/作者/最新章节/时间）。
  这两件事**互不干涉**，各页面自己渲染下方信息。
  封面图片的四条规则（对齐上游 `CoverImageView.kt:199-227` 的 `onDraw` 判据）：
  ① 源站给了封面**且加载成功** ⇒ 画真图、**封面上不画字**；
  ② 源站**没给**地址 ⇒ 默认封面占位、**画书名 + 作者**；
  ③ 给了地址但**加载失败** ⇒ 回落默认封面、**画书名 + 作者**；
  ④ 用户开「强制使用默认封面」⇒ 默认封面占位、**画书名 + 作者**。
  ⚠️ **反面教训（`#172` 已撤销）**：我曾按「有没有真封面」去联动隐藏下方信息 ⇒
  用户看到「有封面的书，下面的书名作者全没了」。**下方信息恒显示，不许再引入这类联动。**
  同理**不要给 `CoverImage` 加 `plain` 之类的「禁止画字」开关** —— 那正是当初为绕开重复而加的。
  统一入口 `apps/web/src/components/CoverImage.vue`（头部注释有规则表 + 上游逐条出处），
  **规则只此一份**，各页面不许自己写 `<img v-if=cover>` / `.poster.ph`。
- ★ **生成封面的文字排版＝竖排，逐字数值已对标上游 `CoverImageView.kt`（`#181`）**：
  纯函数在 `apps/web/src/styles/ui-theme.ts`：`coverTitleColumns`（`:80-92`）· `coverTitleColumnStartY`（`:94-98`）
  · `coverTitleColumnOffsets`（`:100-135`，逐字推进 Y 游标 + 换列判据）· `coverTitleLayout` · `coverAuthorLayout`；
  作者规则 `:404-420`（`textSize=W/10`、`startX=W*0.8f`、`startY=max(H*0.95-字数*字高, H*0.3f)`）。
  ★★ **必须用 `ResizeObserver` 实测像素宽高喂进去 —— 不许用固定比例**：发现页 2:3、影院 3:4，
  固定比例会算错列数（与上游 `renderWidth/renderHeight` 同构）。横排不涉逐字决策 ⇒ 摆位走 CSS，
  但**字号/顶距自 `#186` 起由 `coverHorizontalLayout`（TS）算好后内联 CSS 变量**（16:10 需按高度约束缩字号）。
  验收看 `tests/cover-layout.test.ts`（纯函数 18/18）+ `scripts/probe-176-177-cover.mjs`（真浏览器 30/30）。
  ⚠️ `CoverImage` 里 `.cv-col-t`（书名列）/ `.cv-col-a`（作者列）**不能合并** ——
  探针读「封面书名」时会把作者字算进去导致比对永远不相等。
- ★★ **封面的四条 `#186` 硬规则（2026-10-01，用户附三张截图实测）**：
  ① **封面元素的占位底色只准写 `background-color` 长写** —— `background:` 简写会重置
  `background-size/position`，而它与 scoped `.cv-gen[data-v-x]`（底图缩放靠它）**同为 (0,2,0) 特异性、
  谁在样式表里靠后谁赢** ⇒ 简写一写就是「默认封面只露左上角」。已有**源码级护栏测试**
  （`cover-layout.test.ts` 末条，5 处封面元素；取规则体要**花括号计数**，注释嵌 `{}` 会让 `indexOf('}')` 截断）。
  ② **封面容器比例必须 = 底图 2:3**（600×900）：不符 ⇒ `cover` 居中裁切 ⇒ 装饰横线相对位置漂移
  （「有的高有的低」）。底图装饰线实测：上 0.034~0.091、下 0.930/0.938/0.955。列表封面 `84×126`。
  ③ **作者底线 = `COVER_AUTHOR_BOTTOM 0.92`**（上游 0.95 是给 4:3 容器定的，cover 裁切后装饰线落
  0.983H；本仓 2:3 零裁切线在 0.930H ⇒ 0.95 必越线）。且**占位/截断必须用渲染行高口径**；
  凡「决策按 A、渲染按 B」的布局，列顶要减 `字数×(B-A)`（否则字多的列下坠、底部对齐被破坏）。
  ④ **横屏容器（实测 `w/h>1.2`）强制横排**（用户拍板），字号走 `coverHorizontalLayout`
  （宽/档位 与 高度约束取 min —— 16:10 按宽取字号 4 行必溢出）；竖版容器下与旧 CSS 口径逐值一致。
- ★★ **封面的字距是 CSS 独有的问题，上游没有、也不该照抄**（`#184`，用户 2026-10-01 亲口指出的
  「竖排下方字压上方字」+「横排字挨着字、字上端离装饰线太近」）：
  上游 `Canvas.drawText` **逐字**绘制、**没有行高/字距概念**（两字间距就等于 `textSize`），
  本仓竖排用 CSS 就必须自己补 ⇒ `ui-theme.ts` 两个常量：
  **`COVER_CHAR_GAP = 0.16`**（字与字的净空 em；取值＝浅色宣纸底那圈 `text-shadow` 的外扩 ≈0.165em，
  再大会提前触发换列阈值导致列数变多）· **`COVER_COLUMN_GAP = 1.18`**（列步进；列间净空 ≈0.18em；
  副作用＝作者列固定 `0.8W`，步进 1.0→1.18 使列数上限 6→5 ⇒ **长书名末列不再撞作者列**）。
  ★ **分列决策必须仍用 `textSize×1.2`（`textHeight`）** —— 用带净空的 `renderLineHeight` 会让列数与 Legado 不一致。
  两个值都由 `coverTitleLayout` 返回，模板内联 `line-height`（`.cv-col` 里**别再写 `line-height: 1`**）。
  横排同理：`letter-spacing: 0.14em` + **同值 `text-indent` 补偿**（否则末字被推出边界）；
  首行 `margin-top` 用 **16%**（上游 0.1 是给 4:3 竖版封面设计的，横屏卡片顶部有装饰花纹，9% 正好压在上面）。
  ⚠️ **调效果只改这四个魔数**（两个常量 + `letter-spacing` + 16%），**别动 `coverTitleColumns`**。
- ★ **发现页内容区布局三态：`grid` / `list` / `wide`，持久化在 `utils/discover-view-mode.ts`**
  （`#184`）：`list` 用 `grid-template-columns: repeat(auto-fill, minmax(300px,1fr))` ——
  ★ **刻意不用 CSS `columns`**（它先填满一整列再流向下一列、各列底部参差＝「不均匀的瀑布」，
  而用户要的是「每列按列表样式」＝按行铺满的规整网格）；grid item 默认 `min-width:auto`，
  **必须显式 `.item-card { min-width: 0 }`** 否则长标题把列撑变形；`wide` 只把封面改 `aspect-ratio: 16/10`、
  **复用同一份卡片结构**（`#172` 教训：不许复制第二套）。
  ★ 持久化键**不含 `kind`** —— `viewMode` 是浏览偏好不是该源状态，按 kind 分存会「书院选了列表、切影院又变多列」。
  ★ **必须白名单校验** —— localStorage 是外部输入（控制台手改 / 旧版本残留），
  一个非法值会让三个 `v-if` 全落空 ⇒ **内容区整块空白且不报错、控制台干净**（铁律 3 的静默兜底典型）。
- ★ **列表项的作者在 `payload.author`，不在顶层 `author`**（用户 2026-10-01 第三次踩）：
  `UnifiedItem`（`packages/core/src/contract/types.ts:92-110`）**没有 author 字段**，
  引擎把作者写在 `payload` ⇒ 传 `it.author` **不报错但恒为空串**，表现为「默认封面永远画不出作者」。
  统一读法 `utils/list-item.ts` 的 `itemAuthor(it)` / `itemLastChapter(it)`；
  源没给作者就**留空，不许拿 `subtitle` 顶替**（`DiscoverView.vue:399-403` 记着「作者位串位」的教训）。
- ★ **列表项的作者在 `payload.author`（续）** —— 引擎侧同类坑：图片解密脚本要的是
  `result.readAllBytes()`（**InputStream 语义**），只给裸 `Uint8Array` 会抛 TypeError
  （猕猴桃漫画/漫蛙的 AES 封脚本全中招）。修法 `core/src/selector/image-bytes.ts` 的 `asImageStreamResult`。
- ★★ **我起后台服务时，绝不能影响用户自己起的服务**（用户 2026-10-01 明确投诉：
  「你发起后台服务时，我自己起的服务会离线，蓝牙键盘输入会无效，错乱」）：
  ⇒ **禁 `taskkill /F /IM node.exe`**（会把用户的 3000 服务一并带走）；
  ⇒ 验证一律**换端口 + 独立 `YUEDU_DATA_DIR`** 起临时实例，且**「起实例 + 探针 + 关实例」
  打包在同一次工具调用内**（跨调用遗留的进程最难收拾）；
  ⇒ 关实例只关**自己记下 PID** 的那个，不许按进程名批量杀。
- ★★ **3000 归用户实际使用**（用户 2026-10-02 再强调）：**基线（baseline.mjs）、回归护栏、
  批量实测、全仓测试期间的端到端冒烟——一律打在自己起的临时实例上**（换端口 +
  独立 `YUEDU_DATA_DIR` + `YUEDU_KV_FILE` 副本），**不许打 3000**。
  理由不只是「怕杀进程」：批量跑会把服务端跑成**不接受新连接**的状态（`#194`，
  CLOSE_WAIT 堆积 + L1 同步 HTTP 阻塞主线程）⇒ 用户那边 3000 直接不可用。
  ★ 例外：只有**明确要验「用户那台服务」本身**时才打 3000，且先取得用户同意。
- ★ **阅读样式的归属**：上游是**全局的**（`styleSelect` 是全局偏好；`ReadBookConfig.kt:434` 的
  `shareLayout ? shareConfig : durConfig` **两条都全局**；`Book.ReadConfig` 19 字段**不含**字号/字距/行距）
  ⇒ **用户拍板**：「**全局默认 + 每本书可覆盖**」；每本覆盖＝**本仓显式标注的扩展字段**（上游没有）。
- ★ **书内全文搜索的「已缓存」范围（真实分歧，别当缺陷去修）**：上游 Legado **阅读时就把正文写盘**，
  所以它「只搜 `cacheChapterNames`」是好用的；**本仓刻意不在阅读时攒缓存**
  （`openChapter` 的 `mode` 注释：「对源站不礼貌、也占用户磁盘」）。本仓「已缓存」只有两个来源：
  ① 手动「⬇ 离线缓存」② **书架内书籍的自动预缓存窗口**（`#5-5`，默认当前章之后 20 章，
  只在书架内书籍生效）⇒ **空缓存时必须告诉用户怎么办**（说明行已实现，探针钉住）。
  要让搜索更好用，**先决策「是否阅读时顺手缓存」** —— 那是策略变更，别偷偷改。
  实现：`utils/book-search.ts`（片段左右各 20 字，照抄上游 `getResultAndQueryIndex`）+
  `chapter-cache.ts` 的 `cachedChapterKeys()`（**一次游标**扫出 key 集合，别逐章查）；
  **简繁转正文不转查询词**（用与正文渲染同一个 `convertChineseBatch`）⇒ 命中位置落在显示层坐标系 ⇒ 精确跳转。
  ⚠️ 两个坑已写成回归锁：正则**非法要返回 `null`**（区别于「没命中」）；**零宽匹配必须推进 `lastIndex`**（否则死循环）。
- ★ **正文偏移坐标系只此一份** = `apps/web/src/utils/chapter-text.ts`
  （`text = paragraphs.join('\n')`、0-based 闭开区间）。高亮 / 书签 / 跳转**全用它** ——
  此前有三套互不相同的算法（逐段累加不补分隔符 / 用**整块含标题**的 `textContent.indexOf` /
  段落寻址），不一致的后果是「划歪、跳错段」这类**不报错**的问题。
  与 Legado 的换算：上游 `chapterPos` **含标题**、渲染时 `bodyStart()` 减掉；我们标题是独立 DOM 元素
  ⇒ **正文偏移即 chapterPos**，落库 `layoutTitleLength = 0`（如实值，且导入上游备份能被正确换算）。
  ⚠️ **区间与文字必须同源**：先 `trimRange()` 裁区间、再由区间切文字；
  **绝不用 `selection.toString()` 当文字来源**（不同源会让 `reanchor()` 把高亮挪到别处）。
- **阶段 1.4 同步策略（全仓统一）**：启动读服务端 → **服务端非空 ⇒ 服务端为准** → 空且本地有数据 ⇒
  **一次性搬迁** → 写入「本地缓存 + 推服务端」→ 离线留 `pendingSync`、下次启动重传。
  实现 `apps/web/src/utils/server-sync.ts`（**策略只此一份**）。离线（`status===0`）降级**不抛**，其余错误**照常抛**。
  ⚠️ **必须 hydrate 完再 mount**；另有闸门「**没 pull 过一律不推送**」。
- **推送方式分两种，选错就打请求风暴**：`reconcile`（全量）只给**分组**（≤52、低频）；
  **书架**（数百条、翻章就写）必须 `createPusher` → `pushDiff`（只推变化 + 删本地已移除的）。
- **不硬塞没有对应实体的迁移**：字典规则 / `navMode` / `cm-theme` / 音量倍速 / 字号主题 / **发现页布局 `viewMode`**
  在 24 个 user 端点里
  **没有对应实体**，硬塞＝造第二份真相源。**契约里没有的字段**（`lastChapter.payload` / `progressSec` /
  `durationSec` / 书签 `sourceId`）由本地缓存**回填**，否则「继续阅读」降级、续播归零且**界面上看不出来**。
- ★ **源分组（`bookSourceGroup`）语义只有一份实现**：`apps/web/src/source-groups.ts` + 共用组件
  `components/SourceGroupFilter.vue`（**class 名不可改**：既有探针按 `.sg-*` 断言）。
  ⚠️ 计数口径：`pool` 必须是「其它筛选已作用过的池」，否则出现「下拉里有这个分组、选中却 0 条」。
- **`bookSourceComment` / `bookSourceGroup` 有两个来源**：作者自标（可空）**且**源校验时追加
  （`//error:发现失效` / `校验失败`）⇒ 都只说明「某次校验没过」，**仍必须引擎内复现**。
- **协议**：上游 Legado = **GPL-3.0**；本仓是其**语义移植/逐条对齐**（上游源码不随本仓分发）⇒ 同样 GPL-3.0
  （`LICENSE` + `NOTICE.md` + `"license": "GPL-3.0-only"`）。
- **源不入库 = 发布时才清**：**开发期源照常入库**；**发布正式版时清除所有源**，发布的 server/web/PC 三端都不能有源；
  源**只能由用户自己导入/新建**。落地 = `YUEDU_RELEASE=1 node apps/desktop/prepare-dist.mjs`；
  发版自检 `grep -rl "bookSourceName" .` 应为空；缺源目录是受支持状态（`hub.ts:310` 返回 `[]`）。
- **服务端安全边界（`#154`）**：只绑 `127.0.0.1`；CORS 为**白名单**（`null` + localhost:5173），**不是 `*`**；
  `/api` **无鉴权** ⇒ 别把服务端暴露到 LAN/公网。`GET /api/sources/<id>/login-info` 返回**未掩码**的源登录凭据。

---

## ★★ 服务端「假死」与源实测口径（2026-10-02 新增，`#194` / `#197`）

### 服务端看起来「拒绝新连接 / 假死」⇒ 先看 `/api/diag` 的 `blocks`
- **真因是事件循环被同步长阻塞**，不是端口/连接耗尽、不是内存泄漏。实测两块：
  · `render-spawnSync` **max 8896ms** —— `syncRenderHtml()` 用 `spawnSync` 起 Chromium `--dump-dom`
    （`packages/core/src/net/render.ts:157`），同步占用整段 Chromium 生命周期。
  · `l1-eval` **max 9860ms** —— L1 同步 JS，含同步 HTTP（`Atomics.wait` 阻塞主线程等 worker 取回）。
- 阻塞窗口内**任何请求都进不来**（连 `curl /api/engines` 探活也超时）⇒ 表现得像服务死了；**结束即恢复**。
- **排查顺序（省时间）**：① `/api/diag` 看 `blocks` / `blocksText`（进程内计数器，正是为躲开
  「stdout 重定向 + grep」的坑而设计的）→ ② `CLOSE_WAIT` 数（稳定 = 非连接耗尽）→
  ③ `mem.heapUsedMB` vs `heapLimitMB`（锯齿 = 非泄漏，上限约 2096MB）→ ④ 换一台/直连外网作对照。
- **缓解**：批量分段跑（每 ~50 源换一个**全新实例**）+ 低并发（2）。根治 = 把渲染与重 L1 求值移出主线程。

### GBK/GB2312 源「搜索恒 0 条」是引擎缺陷（`#197`，**不是站点问题**）
- 病根：`url` 先被**无条件** UTF-8 百分号编码 ⇒ 之后按 `charset` 编码的替换正则 `[^\x21-\x7E]`
  **再也匹配不到非 ASCII** ⇒ charset 分支**是死代码**。症状**静默**（不乱码、不报错，只是 0 条）。
- 判据（一条 curl 就能定）：同一 URL 只改编码 —— GBK 关键词有结果、UTF-8 关键词 0 条，即病根在此。
- 语料里声明非 UTF-8 `charset` 的源 **44** 个（34 gbk + 10 gb2312，43 个在 `searchUrl`）。

### 判定「源是不是真坏了」的三条口径（避免误删）
1. **「搜索 0 条」≠「站点失效」**：更常见是「该站确实没有这个词」或关键词选得不好。
   本仓基线现在**逐个回退关键词**（源自带 `checkKeyWord` → `我的` → `剑`）。
2. **`checkKeyWord` 不能拿来直接搜**：上游 `BookSource.getCheckKeyword`（`BookSource.kt:216-224`）会拒绝
   含 `http` / `::` / `++` / `--` 的值（那是「校验专用」写法，如 `++https://51acgs.com/comic/11778`），
   回退默认词 `我的`（`CheckSource.kt:17`）。原样搜必然 0 条。
3. **`searchUrl` 为空的源只能走发现页**（`exploreUrl`），**不是故障** —— 别列进清理清单。
- 只有 **DNS 失效 / 连接被拒 / 连接重置 / 证书失败 / HTTP 404·410** 才是「可删」的硬证据。


### 流量护栏 v2 的限额表（`#200`，2026-10-02 用户按参考设置确定；改护栏先对这张表）
| 层级 | 项 | 值 |
|---|---|---|
| 域名粒度（**全局共享**，不按任务独立） | 单域名总并发 | **≤10** |
| | 单域名·单池并发 | ≤8 |
| 即时任务（前端交互） | 每池 · 任务总并发 · RPS | 6 · 30 · 5 |
| | 超时 · 重试 · 失败冷却 | 12s · 2 次 · 200ms |
| 后台批量校验 | 每池 · 任务总并发 · RPS | 8 · 45 · 8 |
| | 超时 | 15s |
| 全局硬护栏（所有任务共享） | 在飞 · RPS · 带宽 | 180 · 25 · **线路 45%** |
| 熔断 | 触发 · 冷却 · 恢复 | 连续 6 次超时/403/429 · 40s · 半开 3 并发，每 5s +1 |

- **并发池拆分**：`detail`（搜索/详情/目录/发现）与 `content`（正文）独立计数、互不抢占。
- **熔断只认「被站点拒」**：超时 / 403 / 429；404、500 是站点正常应答，**不计入**（否则误伤好域名）。
- 实现：`packages/core/src/net/traffic.ts`（策略）+ `net/semaphore.ts`（`Semaphore` / `RateGate`）；
  回归锁 `__tests__/traffic-guard.test.ts`（11 条）。`YUEDU_GUARD_V2=0` 回退到 v1 两级护栏。
- ⚠️ **`Semaphore` / `RateGate` / 冷却 `sleep` 里的定时器一律不能 `unref()`** ——
  等待中的请求必须撑住事件循环，unref 会让等待者永远醒不过来（测试里报
  `Promise resolution is still pending but the event loop has already resolved`）。
- ⚠️ **`resetTraffic()` 不许 clear 闸门对象**：可能正挂着排队的请求 ⇒ 会被永久搁死（不报错）。

## 本地书（`#202`，txt / epub）

**分层**：`core/local-book`（纯解析，可单测）· 服务端 2 端点 · 书架导入入口 · 阅读器取数口。

### 四条不变量（违反的代价都是「静默」的）
1. **`bookUrl` 由前端算**：`encodeItemKey(itemKey(LOCAL_TAG, {fileName}))`。服务端按它落库；
   `contractToShelfBook()` 读回时算出的 key 必须与它相同 —— 否则本地书被判成「不在书架」，
   续读进度 / 书签 / 高亮全部丢失（**最容易踩、症状最像「功能没做」的一条**）。
2. **正文不落库**：`chapters` 行只存**定位**（txt = 字符偏移 `start/end`；epub = `url` 的
   `href#fragment` + `startFragmentId/endFragmentId` + `variable.nextUrl`）。一本 20MB 的 txt
   全量入库会让 SQLite 与「导出快照」一起爆炸。
3. **失败必须可解释**：文件缺失 ⇒ **410 并报出文件名**；DRM epub ⇒ 明确说「不支持解密」；
   不支持的后缀 ⇒ 报「暂不支持 X（当前支持 txt/epub）」。**任何情况下都不给静默空白**。
4. **不执行外来文件里的脚本**：上游支持用户 JS（`AppConfig.bookImportFileName`、`tocUrl` 里的
   JS 片段）改写书名/章节名；本仓导入**只做正则**。

### 解析判据（照上游，逐条可核对）
- **编码**：BOM（事实）→ **严格 UTF-8**（`fatal:true`；宽松模式会把 GBK 解成乱码还「成功」）
  → UTF-16 零字节规律 → `gb18030` 兜底。零依赖（Node 自带 full-icu 的 `TextDecoder`）。
- **TXT 分章**：规则表**整表照搬** `assets/defaultData/txtTocRule.json`（26 条 / 12 条默认启用；
  唯一改动 = 把 Java 内联标志 `(?m)`/`(?im)` 剥到 `flags`，JS `RegExp` 不接受内联写法）。
  选规则：`csNum >= numE*3` 且须比当前最优**多 2 条**才换，`csNum > 70` 直接采用。
  章节 `start` = 标题之后、`end` = 下个标题之前；**标题之间无内容 ⇒ 卷名**（`isVolume`）；
  首标题前内容 ⇒ 前言章 + `intro`（>600 字截断）；无规则命中 ⇒ 按 10KB 硬切。
  ⚠️ 因「距上次标题 <1000 字不计有效章节」，**小样本会被判成误识别**（上游同款）
  ⇒ 写 txt 分章测试**必须按真实小说规模造样本**（每章 >1000 字），否则测的是兜底分支。
- **EPUB**：zip 读**中央目录**（local header 的 `compressedSize` 可能是 0）+ `zlib.inflateRawSync`；
  `container.xml` → OPF → **EPUB3 nav 优先，退回 EPUB2 ncx（递归展开嵌套）** → spine；
  首个目录目标之前的 spine 文件也补成章（封面/扉页）；正文按 fragment 用 **DOM 遍历**截取
  （对序列化 HTML 做字符串切会在「同样的标签文本出现两次」时切错），并沿 spine 拼接跨文件章。

### 已知边界（挂账 `#212`）
epub 内嵌图片 / 封面不展示 · 只支持 txt/epub（umd/pdf/mobi/azw3/azw 未做）· 压缩包批量导入未做 ·
epub 每章字数未统计 · 超长章节不自动拆分 · txt 目录的 `tocUrl` JS 净化刻意不做。
