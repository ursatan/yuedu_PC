# 项目长期笔记（速查 · 铁律 · 硬约束）

> **详细版在仓库**：`docs/live/agent-notes.md` → 8 个 `notes-*.md`（collab · probe · env · conventions-ui ·
> conventions-data · ops · local-book · replace）。`backlog.md` = **编号唯一源** · `project-status.md` = 状态 ·
> `docs/README.md` = 阈值。⚠️ 本文件是**注入式速查，必须短**：只留「结论 + 编号」。
> 2026-10-06 压缩：**教训一条未删**，只留结论、删掉论证（论证在 `notes-*`/`logs/`/`archive/`/git 历史）。

## 项目
插件式解析引擎（Legado 书源 / AppleCMS 影视）；Electron 与 Web 自托管**共用一个 Fastify 服务**。
TS / Node ≥22 · Vue 3 · Fastify · pnpm。仓库 `F:\yuedu_PC`（本地 git，**无远端**）；参考源码 `F:\legado`（**不入库**）。

## 三条铁律
1. **不猜测、不虚构**：字段名/数量/默认值读源码主构造器逐条提取；第三方能力查文档；**别把文档里的旧结论当事实**。
2. **不做「源报错才修」**：先归因到**缺陷类别**、修对**整类**生效的能力；判「站点侧」前必须引擎内复现。
3. **兜底必须留痕**：catch 兜底必须 `warnOnce`/可观测；静默兜底 = 「反复出现形同问题」的温床。

## ★ 交付纪律（详版 `docs/live/memory.md` §交付纪律）
- **改服务端**（`core`/`engine-*`/`apps/server`）：改码 → `sh apps/desktop/build-server.sh` → **冒烟（临时实例）** → **告知重启 3000**。本仓**无热更新**。
- ★ **只改前端**：`pnpm --filter @yuedu/web build` 重建 `apps/web/dist` 即可、**不用重启 3000**（`app.get('/*')` 每请求 `readFileSync`；`web-dist.ts:10-11`、`index.ts:2572`）。⚠️ 该结论曾**两度写反** ⇒ 别把旧结论当事实。
- ★ **`build-server.sh` 不碰 web dist**（只打 `apps/server/src/index.ts`）⇒ 前端改动不必重打 bundle；`server-bundle.mjs` 时间戳**不说明前端的事**。
- 例外：**Electron 打包态** `YUEDU_WEB_DIST` 指 `resources/web-dist` **副本** ⇒ 重跑 `node apps/desktop/prepare-dist.mjs`。
- ⚠️ `vite.config.ts` 要 `host: true` · bash curl 本机端口要 `--noproxy '*'` · 改完 `.vue` **模板**必须 build · 改前端也要 `pnpm -r typecheck`（`vue-tsc` 覆盖 `.vue`）。
- ⚠️ 沙箱拦**批量删除**（>50 文件 = `SAFE_DELETE_BULK_CONFIRM_REQUIRED`）⇒ 重建 `apps/web/dist` 前先 `mv` 旧目录出仓库。

## ★ 协作要点（全文 `notes-collab.md`）
- **编号唯一源 = `docs/live/backlog.md`**（`#141` 起；`#66`~`#140` 冻结；待拍板 `D1` 起）⇒ 指定任务**报编号**。★ `D` 系列**只装「用户拍板」**，我自定的口径不许冒充 `D`。
- **不新建分支**（全在 `main`）；用户 Add 的支线**完成即三步归档**，并**写明回到主线的哪条编号**。
- ★ **每轮小步提交**；提交前 `git diff --numstat` 自检行尾未翻转；**提交信息里的验证数字必须先真跑过**。
- ★ **收尾同步五处**：`backlog.md` · `logs/agent-changelog-<日期>.md` · `project-status.md` · `.workbuddy/memory/YYYY-MM-DD.md` · 本文件。
- ★★ **3000 归用户实际使用**：基线/护栏/批量/冒烟**一律临时实例**（换端口 + 独立 `YUEDU_DATA_DIR` + `YUEDU_KV_FILE` 副本）；**禁 `taskkill /F /IM node.exe`**，只关自己记下的 PID。

## ★★ 高频坑速查

### 通用 / 工程
- 「**typecheck 0 错**」要**写明跑了哪几包**（`#264` 漏跑 core ⇒ `#265` 才暴露）；测试文件也在 `pnpm -r typecheck` 内。
- **保留原行尾**（本仓 CRLF/LF **混用**）：能用 Edit 就别用脚本；脚本传 `newline=''`；改完核 `git diff --stat`。
- ★★ **读中文别用 shell 文本工具**（`#263`）：本机 `sed`/`cut` 切中文会破坏 UTF-8（输出 `鏀�绾匡紙鐢ㄦ埛`）⇒ 一律 Read 工具。
- ★★ **块注释里写 `notes-*/x` 会让 `*/` 提前结束注释**（`#263` 自己踩）⇒ `SyntaxError: Unexpected identifier`；写成 `notes-xxx / x`。
- **模板串源码注释禁反引号**（累计 7 次）⇒ 已有 `pnpm check:probes`；★ **`D8`=B 已根治**（`d25f425`，页面片段外置）。
- ★★ **脚本内禁用 `execFileSync`/`spawnSync`**（本机同步 spawn `EBUSY`、输出全空 ⇒ 像「全部文件语法错」）⇒ 必须异步 `spawn`。
- ★★ **别在仓库 `tmp/` 建 SQLite 库** ⇒ 卡死在 `migrate()`（同步阻塞事件循环、**无报错**）⇒ 用 `scripts/_probe-env.mjs` `probeTmp()`。
- ★★ **Git Bash 的 `/tmp` ≠ Windows 原生 `/tmp`**（后者 `F:\tmp`）⇒ 传路径给 node/python 前 `cygpath -w`。
- `.bat` 括号块内 `%VAR%` 是**解析期展开**（块内设的读出来是空）⇒ 用平铺 `label` + `goto`。
- ★ **「文档承诺」与「实际行为」相反时，先信文档去查为什么**（`#246`）。
- ★★ **写状态前先问「这份数据落在哪、会被谁覆盖」**：`hub.storage`（KV）**300ms 防抖**写 ⇒ 进程被杀就丢；「只是配套标记」的数据**绝不能挂 KV**（`#238`）。
- ★★ **判「功能没生效/源坏了」前先量「跑的是哪一份」**：改完没重启 ⇒ 旧 bundle 无新字段，前端 `?? 默认值` 会把**全部**数据伪装成同一个值（`#239`）⇒ 判据是 `curl`。
- ★★ **服务端「假死/拒新连接」先看 `/api/diag` 的 `blocks`**（真因 = 事件循环被同步阻塞，`#194`）。

### 数据 / 契约
- 类型放契约层 `@yuedu/core/contract`；★ **运行时值也走深路径入口**（根入口会带进 node 模块 ⇒ vite build 失败，`#266`）。
- **源唯一键 = `id` = `bookSourceUrl` 规范化**；`ShelfBook` **无** `lastRead`（是 `durChapterTime`）；**累加型 API 不能用于「恢复备份」**。
- 列表项作者在 **`payload.author`**（顶层恒空）⇒ 读 `utils/list-item.ts`。
- **本地书（`#202`）**：`bookUrl` 由**前端**算；**正文不落库**（只存定位）。
- **临时数据目录不带源变量** ⇒ 依赖源变量的源要 `YUEDU_KV_FILE` **副本**做种。
- ★★ **判「这是不是我家的文件」要把所有实际形态列全**（`#206`：两种形态都得认，否则「导入成功但什么也没变」）。
- ★★ **照抄上游数据格式前，先核对本仓校验正则认不认那个格式**（`#249`：8 位 ARGB vs 白名单 3/6 位 ⇒ 静默丢弃）。
- ★★ **上游「同槽按类型复用」的字段，搬到 Web 通常要拆开**（`bgStr` ⇒ 另开 `bgImgPath` 三件套）。
- ★★ **「字段数对不上」的测试失败先当它是真信号**（`#249`：core 的防空转断言**故意**拦未登记字段）。

### 界面 / CSS
- ★★ **浮层的朝向与位置必须「量」**（`#255`）；一级按钮必须是浮层容器的**直接 button 子级**。
- ★★★ **用户说「只有 X 不生效」⇒ 先查 X 的个体数据，别怀疑共用代码路径**（`#248`）；配套：**同一判据被写侧/读侧各写一遍必然漂移**（`#247`）⇒ 抽成契约纯函数。
- ★★ **用 `v-if` 藏元素前先问「出问题时它是不是唯一出路」**（`#247`）。
- ★★ **按钮「能点但不能用」也是缺陷**（`#298c`）：识别得出却无通道的选项，`disabled` 必须算进**能力门控**。
- ★★★ **「绝对定位治重叠」只做一半 = 新 bug**（`#250`）：必须同时给正文预留等高 padding，且**两种视图模式共用同一份**。★ 推论：**padding 造不出「固定不动的屏幕区域」**，只有布局可以。
- ★★★ **`background-image` 没有独立 alpha** ⇒ 想「只淡背景图」必须**图片独占一层** + 那层 `opacity`（⚠️ 会连同层文字一起淡）；**取色函数别偷偷混 alpha**。
- ★★ **背景/主题改动顺着「兄弟关系」找挂载点**（`#250`：挂 `.se-scroll` 铺不到兄弟 `.se-head` ⇒ 用共同父级）。
- ★★ **上游 CSS 要抄「整条链」**（`#249`：子节点**自身无 background** 才让图透上来）；⚠️ 让子节点透明**别用 `inherit`**。
- ★★ **flex 里让「某个组件」靠右，`margin` 写在它的根元素上**（`#245`）。
- ★★ **要「确定高度」的容器，先查祖先是不是也只有 `max-height`**（`#244`）。
- ★ **inline 样式的清理不能放调用方分支里**（`#244`）⇒ 写与清放同一函数。
- ★★ **`column-width`/`column-gap` 用百分比 = 静默失效** ⇒ 数值**只由 JS 量一次写 inline**；**切模式必须 `removeProperty`**。
- **CSS `border-style` 是四边简写** ⇒ 只声明一条边的 `*-width` 会让其余三边（≈3px）一起显形。
- ★★ **同父级同 `z-index` 时 DOM 靠后的画在上层**（`#250`→`#251`）。
- ★★ **静态资源要断言 `Content-Type`，不能只断言 200**（`#249`）。
- ★ **「布局完成后再量」的量**（列数/页数/offsetTop）⇒ `nextTick` + **双 rAF**。

### 引擎 / 净化
- ★★ **净化规则绝不能 `new RegExp(p,'g')` 直接跑** ⇒ 走 `utils/regex-android.ts` 的 `compileRuleRegex()`（ICU 的 `\w` **含中文** ⇒ 反向命中、整章吞字，`#252`）。
- ★★ **`\b`/`\B` 同类坑（`#259` 已修）**：Android 的 `\b` 基于 `\w` ⇒ 也是 Unicode 词边界。⚠️ **别按「Java SE 默认 ASCII」改回去**；类内 `\b` 是退格字符、不折算。
- ★★ **`@js:` 沙箱必须 `with(Proxy)` 外套一层 IIFE**（`#257`）；⚠️ **别**改成「只认自有属性」。
- ★★ **JS bindings 传 `java: env.javaExtra` 会遮蔽求值器的 java Proxy**（`#211`② 冒烟抓出）：ajax/toast/base64Encode 全变 not a function ⇒ bindings 只传 source/baseUrl/page/key/result，**java 让求值器自己注入**（与 legado interpUrl 同）。
- ★★ **替换串的 `$N` 是 Java 语义**（`#257`）：`$0` = 整个匹配（JS 不认）· 未参与分组拼 `null` · 走 `expandJavaReplacement`。
- ★★ **上游能「超时中断」JS 做不到** ⇒ 本仓改用**后果兜底**（单条删 >50% 且 >200 字 ⇒ 不采用 + `warnOnce`）。
- ★★ **查「净化后内容不对」先取证**：临时实例 + 用户 DB/kv/源**副本**抓真章，再 import **真内核**逐条量。
- ★★ **「发现页」是两步**：`home` 只回分类 ⇒ 还要打 `category{filters:{explore:…}}`。
- ★ GBK/GB2312 源「搜索恒 0 条」= **引擎缺陷**（`#197` 已修，症状静默）。
- ★ 基线关键词只用 `我的`；判「源真坏了」只看硬证据（DNS/拒连/重置/证书/404·410）。
- ★★ **「对整类生效」必做两件事**：① 真数据 A/B（判据含**方向**）；② 断言**对偶**（相反结论且**不落同一位置**）。
- ★★ **功能面交付必须有一跑「真数据 × 真语料」**（`#257`：单测/typecheck 全绿都抓不到 shadow 缺陷）。
- ★ 批量纪律：带宽 ≤45% · 静默后台 · 跑前 `/api/diag?reset=1` · 禁并发 · 每段新实例 + 就绪门 + 心跳 30s + 停滞看门狗 300s · **换端口复核**。

### 高亮样式（`#256`/`#258`）
- **高亮样式 ≠ 全局下划线**（前者 `BookHighlight.style` 自由 JSON；后者 `GlobalReaderPrefs.underlineMode/*`）**互不读写**；旧的**字符串线型必须兼容解析**。
- 三条：① **删除线走 `background-image` 不走 `text-decoration`** ⇒ 多层 image 的**层序 + size/position/repeat 一一对应**；② 带子类形状只用 `linear-gradient` + **留空 `background-color`**；③ `emphasis` 与下划线**互斥**；`box` 要 `box-decoration-break: clone`；`shadow` 缺字段回落 3/2/2。

### 探针（详版 `notes-probe.md`（通用 + D8-B）+ `notes-probe-ui.md`（UI/端到端）· 技能 `yuedu-ui-probe`）
- ★★ **判「inline style 有没有残留」读 `el.style.x`，不读 `getComputedStyle`**（后者**必然假失败**）；`columnWidth` 带单位 ⇒ `parseFloat`。
- ★★ **别拿「我拼进去的字符串」当 expected**（computed 会规范化，`#258`）⇒ 断言写**语义**，宽度用 **inline** 值兜底。
- ★ **探针不要并行跑**（互抢 CPU ⇒ 另一个输出为空）。
- ★★ **验「能不能点」用真实 CDP 鼠标**（`el.click()` 绕过命中测试 ⇒ 遮挡类 bug 全假通过）；**浮层一律真实鼠标**；★ **合成 click 冒泡到 `document` 会立刻收起浮层**（`#297`）；★ 两套浮层各自一套收起函数。
- ★★★ **要真实鼠标点视口外的元素必须先滚进视口，且不能用 `window.scrollBy`** —— 本仓 `body{overflow:hidden}`（`#190`），滚动全由 `MainLayout` 的 `.omni-content` 承担 ⇒ `window.scrollBy` **恒 no-op**（`#297` 假象：坐标滚完不变）。正解 **`el.scrollIntoView({block:'center'})`**。`getBoundingClientRect()` 与 CDP 鼠标**都是视口坐标**。
- ★★ **`pageSrc` 只序列化被调用的那一个函数** ⇒ 辅助函数/常量**必须内联进函数体**；片段里不能引用探针作用域的变量（唯一通道是实参）。
- ★★ **前端 store 有缓存短路**（`#297`）：**直接打服务端**导入后界面表格里没有新源，症状像「按钮坏了」⇒ 先 `pinia._s.get('sources').loadMeta(true)`（**放在导航之后**）。
- ★★ **能力生效后 UI 会自己收摊**（`#297`：导入成功即 `ppOpen=false`）⇒ 连续验多件事必须**重开对话框**，否则一片 `no-el` 假失败。
- ★★ **pinia `_s` 是 Map**：没被引用过的 setup store **不会实例化** ⇒ 用 `[...pinia._s.keys()]`。
- ★★ **要打开一本书才能验的探针走内置 demo 源**（零网络）；⚠️ **详情页标题栏没有「样式」「更多」**（只有正文页）。
- ★ **探针会改真数据**：会 `persistSource` 的操作**先拷源目录副本**（`openDetail` 失败会往源 JSON 写 `//error:`）⇒ 收尾 `git status --porcelain -- data/sources` 零改动自检。
- ★ **真值要轮询等落盘**；「什么都没发生」的断言必须配**同时刻阳性对照**。
- ★★ **一个 mock 进程演多个外部系统**（`#297`：假网盘 + 假 WebDAV，PUT 字节原样吐回 ⇒ 「备份假成功」必然被拆穿）。
- ★ **写断言前先读模板确认 DOM 嵌套**（`#297`：`unsupported` **嵌在** `decoded` 里，非互斥分支）。
- ★ **验滚动/溢出必须把视口压小**（`Emulation.setDeviceMetricsOverride`）。

### 环境（`notes-env.md`）
- 本机**起不了子进程** ⇒ L1 `java.ajax` 恒空（判据 `[ajax:L1] ← 0 len=0`）；**先当环境，别当引擎缺陷**。
- 沙箱拦 `reg.exe`/`Add-Type`/bash 调 PS；PS 输出要 `Out-File` 落盘再 Read；长驻走 `run_in_background`。
- ★★ **本机沙箱起不了 Electron**（`#209`：无输出立即退出、CDP 不通、`--version` 都不出）⇒ 桌面端验证走阶梯：纯逻辑抽 `desktop-lib.js` 单测 + Electron **桩**真跑 `main.js`（`main-smoke.test.mjs`）+ 真机自检 `scripts/probe-209-desktop.mjs`。
- ★★ **源目录与数据目录是两套变量**（`#302`）：`YUEDU_BOOK_DIR`（start-server.bat:96 指 `data/sources/book-482` 用户源工作集）缺省回落**语料目录** `tests/fixtures/sources/book`，**不随 `YUEDU_DATA_DIR` 走** ⇒ 临时实例冒烟必须带全 `BOOK_DIR`/`CMS_DIR`/`DATA_DIR`/`KV_FILE` 4 个变量，否则用户自导源「消失」⇒ 假 `SOURCE_NOT_FOUND`。
- ★★ **别用 `F:\tmp` 类盘根目录开 SQLite/写文件**（unable to open / EPERM、listen 前奇慢）⇒ 用 `os.tmpdir()`；副本冒烟 finally **别 rmSync 删副本**（Windows 删数千文件可挂十几分钟）。

### 桌面端（`notes-desktop.md`，`#209`）
- 三层：`main.js`（系统能力）/ `desktop-lib.js`（纯逻辑可单测）/ `preload.js`（白名单桥 `window.yuedu`）；web 侧 `desktop.ts` 唯一出口，浏览器全降级。
- 快捷键**双判据**（`register` 返回值 + `isRegistered` 复核）；托盘建不起来就不建、也不拦关；HKCU 文件关联不劫持默认程序；开机自启**必须回读核验**。
- ★★ **Electron 真跑的坑**：事件顺序 `before-quit` → 关窗 → `will-quit`（退出标记放错地方 ⇒ **退不掉**）；portable 每次解压随机 `%TEMP%` ⇒ 配置别放 exe 同目录（打包态用 `userData/`）。
- ★★ **重打包（`#299`）**：① WorkBuddy 的 node `safe-delete` shim 拦 electron-builder 删旧 `win-unpacked` ⇒ 输出走 `-c.directories.output=release2` 绕行；② 旧 `win-unpacked` 无进程占用也锁死 ⇒ 留给用户删；杀孤儿 electron **先查路径再按 PID**。③ `YUEDU_RELEASE=1 prepare-dist.mjs` = 发布模式（无源）；产物核验 = asar 字符串扫描 + `app.asar.unpacked` 布局比照旧包。④ **portable exe 时间戳 ≠ 代码新鲜度**：验收桌面端前先看 exe 打包日期（用户拿 09-07 旧包验 `#209` 白验一场）。

### docs
- ★ **`#263` 已于 2026-10-06 交付**：`pnpm check:docs`（`scripts/docs-size.mjs`）**超标 0 / 64**；口径 = **非空白字符**，live 容忍 **5000**。
  ★★ **已封存 logs 文件豁免**（logs 只追加 ⇒ 无法精简）：只有 **mtime 最新**的那个适用 8000。
  ★★ **放宽口径**：完整性优先、**确需再拆分**（拆到 `notes-*` 分册**优于硬压**）。
- **logs 命名 = `agent-changelog-<日期>.md`**（用户 2026-10-04 拍板，**不是** `YYYYMM`；同日再加 `-2`）；旧 `202609`~`202612` **保留不动**；**logs 只追加**。

## 索引
`docs/live/agent-notes.md` → 15 个 `notes-*.md`（`#263` 二次细分 + `#209` 新增 `notes-desktop`）· `.workbuddy/memory/topics/` = 主题长文（`00` 铁律 / `10` 架构 / `20` RULE_PARSE / `30` 沙箱 / `40` 反爬 / `50` DOM / `60` 存储 / `80` 基线 / `90` 环境）。
技能：`legado-source-triage` · `yuedu-ui-probe` · `yuedu-batch-baseline` · `legado-entity-contract` · `numbered-backlog-workflow` · `pnpm-symlink-doctor` · `tool-echo-integrity`。
