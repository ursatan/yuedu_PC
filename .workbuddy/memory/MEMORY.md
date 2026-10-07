# 项目长期笔记（速查 · 铁律 · 硬约束）

> 详版在仓库：`docs/live/agent-notes.md` → 14 个 `notes-*.md`（collab · probe · probe-ui · env ·
> conventions-ui/-data/-cover/-highlight · ops · local-book · replace · replace-js · replace-scope · desktop）。
> `backlog.md` = **编号唯一源**（可用号见表头）· `project-status.md` = 状态 · `docs/README.md` = 阈值。
> ⚠️ **本文件必须短**：只留「结论 + 编号」；论证在 `notes-*`/`logs/`/`archive/`/git 历史。

## 项目
插件式解析引擎（Legado 书源 / AppleCMS 影视 / RSS 订阅）；Electron 与 Web 自托管**共用一个 Fastify 服务**。
TS / Node ≥22 · Vue 3 · Fastify · pnpm。仓库 `F:\yuedu_PC`（本地 git，**无远端**）；参考源码 `F:\legado`（**不入库**）。

## 三条铁律
1. **不猜测、不虚构**：字段名/数量/默认值读源码主构造器逐条提取；第三方能力查文档；**别把文档里的旧结论当事实**。
2. **不做「源报错才修」**：先归因到**缺陷类别**、修对**整类**生效的能力；判「站点侧」前必须引擎内复现。
3. **兜底必须留痕**：catch 兜底必须 `warnOnce`/可观测；静默兜底 = 「形同问题反复出现」的温床。

## ★ 交付纪律（详版 `docs/live/memory.md`）
- **改服务端**（`core`/`engine-*`/`apps/server`）：改码 → `sh apps/desktop/build-server.sh` → **临时实例冒烟** → **告知重启 3000**。本仓**无热更新**。
- ★ **只改前端**：`pnpm --filter @yuedu/web build` 重建 `apps/web/dist` 即可、**不用重启 3000**（`web-dist.ts:10-11`/`index.ts:2572` 每请求 `readFileSync`）。⚠️ 该结论曾**两度写反**。
- ★ **`build-server.sh` 不碰 web dist** ⇒ 前端改动不必重打 bundle；`server-bundle.mjs` 时间戳**不说明前端的事**。
- 例外：**Electron 打包态** `YUEDU_WEB_DIST` 指 `resources/web-dist` **副本** ⇒ 重跑 `node apps/desktop/prepare-dist.mjs`。
- ⚠️ `vite.config.ts` 要 `host:true` · bash curl 本机端口要 `--noproxy '*'` · 改完 `.vue` **模板**必须 build · 改前端也要 `pnpm -r typecheck`（`vue-tsc` 覆盖 `.vue`）。
- ⚠️ 沙箱拦**批量删除**（>50 文件 = `SAFE_DELETE_BULK_CONFIRM_REQUIRED`）⇒ 重建 `apps/web/dist` / 跑 `prepare-dist.mjs` 前先 `mv` 旧 `web-dist`/`book-482`/`cms` 出仓库。

## ★ 协作要点（全文 `notes-collab.md`）
- **编号唯一源 = `docs/live/backlog.md`**（`#141` 起；`#66`~`#140` 冻结；待拍板 `D1` 起）⇒ 指定任务**报编号**。★ `D` 只装「用户拍板」，不许拿自定口径冒充。
- **不新建分支**（全在 `main`）；用户 Add 的支线**完成即三步归档** + **写明回到主线的哪条编号**。
- ★ **每轮小步提交**；提交前 `git diff --numstat` 自检行尾未翻转；**提交信息里的验证数字必须先真跑过**。
- ★ **收尾同步五处**：`backlog.md`（**含表头「下一个可用号」**）· `logs/agent-changelog-<日期>.md` · `project-status.md` · `.workbuddy/memory/YYYY-MM-DD.md` · 本文件。
- ★★ **3000 归用户实际使用**：基线/护栏/批量/冒烟**一律临时实例**（换端口 + 独立 `YUEDU_DATA_DIR` + `YUEDU_KV_FILE` 副本）；**禁 `taskkill /F /IM node.exe`**，只关自己记下的 PID。

## ★★ 高频坑速查

### 通用 / 工程
- ★★ **读中文别用 shell 文本工具**（`#263`）：本机 `sed`/`cut` 切中文破坏 UTF-8 ⇒ 一律 Read 工具。
- ★★ **块注释里写 `notes-*/x`**：`*/` 提前结束注释 ⇒ `SyntaxError`；写成 `notes-xxx / x`。
- **模板串源码注释禁反引号**（累计 7 次）⇒ 有 `pnpm check:probes`；★ `D8`=B 已根治（`d25f425`）。
- ★★ **禁用 `execFileSync`/`spawnSync`**：本机同步 spawn `EBUSY`、输出全空 ⇒ 必须异步 `spawn`。
- ★★ **别在仓库 `tmp/` 建 SQLite 库** ⇒ 卡死在 `migrate()`（同步阻塞、**无报错**）⇒ 用 `scripts/_probe-env.mjs` `probeTmp()`。
- ★★ **Git Bash 的 `/tmp` ≠ Windows 原生**（后者 `F:\tmp`）⇒ 传给 node/python 前 `cygpath -w`。
- `.bat` 括号块内 `%VAR%` 是**解析期展开** ⇒ 用平铺 `label` + `goto`。
- 「**typecheck 0 错**」要**写明跑了哪几包**（`#264` 漏跑 core ⇒ `#265` 才暴露）；测试文件也在 `pnpm -r typecheck` 内。
- **保留原行尾**（本仓 CRLF/LF **混用**）：能用 Edit 就别用脚本。
- ★★ **白名单转发字段**：`/api/run` 只转发白名单 ⇒ 新字段**必须显式加进解构 + Body 类型**，否则**静默丢弃**；前端 `runAction` opts 同理（`#306` 第三次踩）。
- ★★ **写状态前先问「这份数据落在哪、会被谁覆盖」**：`hub.storage`（KV）**300ms 防抖**写 ⇒ 进程被杀就丢；「配套标记」的数据**绝不能挂 KV**（`#238`）。
- ★★ **判「功能没生效/源坏了」前先量「跑的是哪一份」**：没重启 ⇒ 旧 bundle 无新字段，前端 `?? 默认值` 把**全部**数据伪装成同一个值（`#239`）⇒ 判据是 `curl`。
- ★★ **服务端「假死/拒新连接」先看 `/api/diag` 的 `blocks`**（真因 = 事件循环被同步阻塞，`#194`）。
- ★ **「文档承诺」与「实际行为」相反时，先信文档去查为什么**（`#246`）。

### 数据 / 契约
- 类型放契约层 `@yuedu/core/contract`；★ **运行时值也走深路径入口**（根入口带进 node 模块 ⇒ vite build 失败，`#266`）。
- **源唯一键 = `id` = `bookSourceUrl` 规范化**；`ShelfBook` **无** `lastRead`（是 `durChapterTime`）；**累加型 API 不能用于「恢复备份」**。
- 列表项作者在 **`payload.author`**（顶层恒空）⇒ 读 `utils/list-item.ts`。
- **本地书（`#202`）**：`bookUrl` 由**前端**算；**正文不落库**（只存定位）。
- **临时数据目录不带源变量** ⇒ 依赖源变量的源要 `YUEDU_KV_FILE` **副本**做种。
- ★★ **上游「同槽按类型复用」的字段，搬到 Web 通常要拆开**（`bgStr` ⇒ 另开 `bgImgPath` 三件套）。
- ★★ **照抄上游数据格式前，先核对本仓校验正则认不认**（`#249`：8 位 ARGB vs 白名单 3/6 位 ⇒ 静默丢弃）。
- ★★ **判「这是不是我家的文件」要把所有实际形态列全**（`#206`：两种形态都得认，否则「导入成功但什么也没变」）。
- ★★ **「字段数对不上」的测试失败先当它是真信号**（`#249`：core 防空转断言**故意**拦未登记字段）。
- ★★ **新引擎接入前先核对前端 `detail` 传的是 payload 还是 id**（`#304`：RSS 把 `JSON.stringify(payload)` 当 feed URL ⇒ **点文章必失败**）。

### 界面 / CSS
- ★★★ **「只有 X 不生效」⇒ 先查 X 的个体数据，别怀疑共用代码路径**（`#248`）；**同一判据写侧/读侧各写一遍必然漂移**（`#247`）⇒ 抽成契约纯函数。
- ★★ **用 `v-if` 藏元素前先问「出问题时它是不是唯一出路」**（`#247`）。
- ★★ **按钮「能点但不能用」也是缺陷**（`#298c`）：识别得出却无通道的选项，`disabled` 必须算进**能力门控**。
- ★★★ **「绝对定位治重叠」只做一半 = 新 bug**（`#250`）：必须同时给正文预留等高 padding，**两种视图模式共用同一份**。★ **padding 造不出「固定不动的屏幕区域」**，只有布局可以。
- ★★★ **`background-image` 没有独立 alpha** ⇒ 想「只淡背景图」必须**图片独占一层** + 那层 `opacity`；**取色函数别偷偷混 alpha**。
- ★★ **背景/主题改动顺着「兄弟关系」找挂载点**（`#250`：挂 `.se-scroll` 铺不到兄弟 `.se-head` ⇒ 用共同父级）。
- ★★ **上游 CSS 抄「整条链」**（`#249`：子节点**自身无 background** 才让图透上来）；⚠️ 让子节点透明**别用 `inherit`**。
- ★★ **flex 里让「某个组件」靠右，`margin` 写在它的根元素上**（`#245`）。
- ★★ **要「确定高度」的容器，先查祖先是不是也只有 `max-height`**（`#244`）；**inline 样式清理不能放调用方分支** ⇒ 写与清同函数。
- ★★ **`column-width`/`column-gap` 用百分比 = 静默失效** ⇒ 数值**只由 JS 量一次写 inline**；**切模式必须 `removeProperty`**。
- **CSS `border-style` 是四边简写** ⇒ 只声明一条边的 `*-width` 会让其余三边（≈3px）一起显形。
- ★★ **同父级同 `z-index` 时 DOM 靠后的画在上层**（`#250`→`#251`）。
- ★★ **静态资源要断言 `Content-Type`，不能只断言 200**（`#249`）。
- ★ **「布局完成后再量」（列数/页数/offsetTop）⇒ `nextTick` + 双 rAF**。
- ★★ **浮层的朝向与位置必须「量」**（`#255`）；一级按钮必须是浮层容器的**直接 button 子级**。

### 引擎 / 净化 / RSS
- ★★ **净化规则绝不能 `new RegExp(p,'g')`** ⇒ 走 `utils/regex-android.ts` 的 `compileRuleRegex()`（ICU 的 `\w` **含中文** ⇒ 反向命中、整章吞字，`#252`）。
- ★★ **`\b`/`\B` 同类坑（`#259` 已修）**：Android `\b` 基于 `\w` ⇒ Unicode 词边界。⚠️ **别按「Java SE 默认 ASCII」改回去**；类内 `\b` 是退格字符、不折算。
- ★★ **`@js:` 沙箱必须 `with(Proxy)` 外套一层 IIFE**（`#257`）；⚠️ **别**改成「只认自有属性」。
- ★★ **JS bindings 传 `java: env.javaExtra` 会遮蔽求值器的 java Proxy**（`#211`②）⇒ bindings 只传 source/baseUrl/page/key/result，**java 让求值器自己注入**。
- ★★ **替换串的 `$N` 是 Java 语义**（`#257`）：`$0` = 整个匹配 · 未参与分组拼 `null` · 走 `expandJavaReplacement`。
- ★★ **上游能「超时中断」JS 做不到** ⇒ 改用**后果兜底**（单条删 >50% 且 >200 字 ⇒ 不采用 + `warnOnce`）。
- ★★ **查「净化后内容不对」先取证**：临时实例 + 用户 DB/kv/源**副本**抓真章，再 import **真内核**逐条量。
- ★★ **「发现页」是两步**：`home` 只回分类 ⇒ 还要打 `category{filters:{explore:…}}`。
- ★ GBK/GB2312 源「搜索恒 0 条」= **引擎缺陷**（`#197` 已修，症状静默）。
- ★ 基线关键词只用 `我的`；判「源真坏了」只看硬证据（DNS/拒连/重置/证书/404·410）。
- ★★ **「对整类生效」必做两件事**：① 真数据 A/B（判据含**方向**）；② 断言**对偶**（相反结论且**不落同一位置**）。
- ★★ **功能面交付必须有一跑「真数据 × 真语料」**（`#257`：单测/typecheck 全绿都抓不到 shadow 缺陷）。
- ★★ **RSS（`#211` 三批 + `#304`~`#306`）**：`sortUrl` = **单 feed**（非分类列表）；翻页两语义 = URL `{{page}}` 递增 **或** `ruleNextPage` 解析出 `nextUrl` **跨请求回传**；`rssArticle` 靠 `AnalyzeEnv.rssData` 注入（此前恒空桩）。
- ★ 批量纪律：带宽 ≤45% · 静默后台 · 跑前 `/api/diag?reset=1` · 禁并发 · 每段新实例 + 就绪门 + 心跳 30s + 停滞看门狗 300s · **换端口复核**。

### 高亮样式（`#256`/`#258` — 全文 `notes-conventions-highlight.md`）
- **高亮样式 ≠ 全局下划线**（`BookHighlight.style` vs `GlobalReaderPrefs.underlineMode/*`）**互不读写**；旧字符串线型**必须兼容解析**。三条：删除线走 `background-image`（非 `text-decoration`，多层 image 层序/size/position/repeat 一一对应）· 带子类形状只用 `linear-gradient`（**留空 `background-color`**）· `emphasis` 与下划线**互斥** · `box` 要 `box-decoration-break: clone` · `shadow` 缺字段回落 3/2/2。

### 探针（详版 `notes-probe.md`/`notes-probe-ui.md` · 技能 `yuedu-ui-probe`）
- ★★ **判「inline style 有无残留」读 `el.style.x`，不读 `getComputedStyle`**（后者**必然假失败**）；**别拿「我拼进去的字符串」当 expected**（computed 会规范化）⇒ 断言写**语义**；**探针不要并行跑**（互抢 CPU ⇒ 另一个输出为空）。
- ★★★ **点视口外元素必须先滚进视口，且不能用 `window.scrollBy`** —— `body{overflow:hidden}`（`#190`），滚动由 `.omni-content` 承担 ⇒ `window.scrollBy` **恒 no-op**。正解 **`el.scrollIntoView({block:'center'})`**（`getBoundingClientRect()` 与 CDP 鼠标**都是视口坐标**）。
- ★★ **验「能不能点」用真实 CDP 鼠标**（`el.click()` 绕过命中测试 ⇒ 遮挡类 bug 全假通过）；★ **合成 click 冒泡到 `document` 会立刻收起浮层**（`#297`）。
- ★★ **CDP 连 target 级 ws（`/json/new?about:blank` 的 debuggerUrl）、命令不带 `sessionId`**（带会报 `'Page.enable' wasn't found`）；**临时实例必须 `run_in_background` 起**（`&` 随 shell 退出被杀）。
- ★★ **`pageSrc` 只序列化被调用的那一个函数** ⇒ 辅助函数/常量**必须内联进函数体**。
- ★★ **store 缓存短路 / 能力生效后 UI 自己收摊**（`#297`）⇒ 先 `pinia._s.get('sources').loadMeta(true)`（**放导航之后**）；连验多件事必须**重开对话框**；★ **pinia `_s` 是 Map**（未引用的 store 不实例化）。
- ★★ **要打开一本书才能验的探针走内置 demo 源**（零网络）；⚠️ **详情页标题栏没有「样式」「更多」**（只有正文页）；**探针会改真数据** ⇒ `persistSource` 类操作先拷源目录副本 + 收尾 `git status --porcelain -- data/sources` 自检。
- ★ **真值要轮询等落盘**；「什么都没发生」的断言必须配**同时刻阳性对照**；★ **验滚动/溢出必须把视口压小**（`Emulation.setDeviceMetricsOverride`）；★ **一个 mock 进程演多个外部系统**（`#297`）；★ **写断言前先读模板确认 DOM 嵌套**。
- ★★ **排查「数据没传到后端」两招**：① 拦截 `window.fetch` 记请求体（看字段带没带）；② 手动置位 + 调函数做**决定性实验**（通道没问题 ⇒ 问题在写入时序）。

### 环境（`notes-env.md`）
- 本机**起不了子进程** ⇒ L1 `java.ajax` 恒空（判据 `[ajax:L1] ← 0 len=0`）；**先当环境，别当引擎缺陷**。
- 沙箱拦 `reg.exe`/`Add-Type`/bash 调 PS；PS 输出要 `Out-File` 落盘再 Read；长驻走 `run_in_background`。
- ★★ **本机沙箱起不了 Electron**（`#209`）⇒ 验证走阶梯：纯逻辑抽 `desktop-lib.js` 单测 + Electron **桩**真跑 `main.js` + 真机自检 `scripts/probe-209-desktop.mjs`。
- ★★ **源目录与数据目录是两套变量**（`#302`）：`YUEDU_BOOK_DIR` 缺省回落**语料目录**、不随 `YUEDU_DATA_DIR` 走 ⇒ 临时实例必须带全 `BOOK_DIR`/`CMS_DIR`/`DATA_DIR`/`KV_FILE`，否则假 `SOURCE_NOT_FOUND`。
- ★★ **别用 `F:\tmp` 类盘根目录开 SQLite/写文件** ⇒ 用 `os.tmpdir()`；副本冒烟 finally **别 rmSync 删副本**（Windows 删数千文件可挂十几分钟）。

### 桌面端（`notes-desktop.md`，`#209`）
- 三层：`main.js`（系统能力）/ `desktop-lib.js`（纯逻辑可单测）/ `preload.js`（白名单桥 `window.yuedu`）；web 侧 `desktop.ts` 唯一出口，浏览器全降级。
- 快捷键**双判据**（`register` 返回值 + `isRegistered` 复核）；托盘建不起来就不建、也不拦关；HKCU 文件关联不劫持默认程序；开机自启**必须回读核验**。
- ★★ **Electron 真跑**：事件顺序 `before-quit` → 关窗 → `will-quit`（退出标记放错 ⇒ **退不掉**）；portable 每次解压随机 `%TEMP%` ⇒ 配置用 `userData/`。
- ★★ **重打包（`#299`）**：① safe-delete shim 拦删旧 `win-unpacked` ⇒ 用 `-c.directories.output=<新目录>` 绕行；② **`app.asar` 会被 WorkBuddy 索引器长期锁住**（重启 WorkBuddy 后新实例照样扫、删还被 genie-trash 拦）⇒ 只能重启**电脑**后立即删；③ `YUEDU_RELEASE=1 prepare-dist.mjs` = 发布模式（无源）；④ **exe 时间戳 ≠ 代码新鲜度**：验收前先看打包日期。

### docs
- ★ **`#263` 已交付**：`pnpm check:docs`（`scripts/docs-size.mjs`）口径 = **非空白字符**，live 容忍 **5000**；**已封存 logs 豁免**（仅 **mtime 最新**那个适用 8000）；**确需再拆分优于硬压**。
- **logs 命名 = `agent-changelog-<日期>.md`**（用户 2026-10-04 拍板；同日加 `-2`）；旧 `202609`~`202612` **保留不动**；**logs 只追加**。

## 索引
`docs/live/agent-notes.md` → 14 个 `notes-*.md` · `.workbuddy/memory/topics/` = 主题长文（`00` 铁律 / `10` 架构 / `20` RULE_PARSE / `30` 沙箱 / `40` 反爬 / `50` DOM / `60` 存储 / `80` 基线 / `90` 环境）。
技能：`legado-source-triage` · `yuedu-ui-probe` · `yuedu-batch-baseline` · `legado-entity-contract` · `numbered-backlog-workflow` · `pnpm-symlink-doctor` · `tool-echo-integrity`。
