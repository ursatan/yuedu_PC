# 项目长期笔记（索引 + 铁律 + 硬约束）

> **详细版在仓库**：`docs/live/agent-notes.md`（索引）→ 8 个 `notes-*.md`（`#213` 拆 · `#260` 加 `notes-replace.md`）：
> collab 协作 · probe 排查 · env 环境与批量 · conventions-ui 界面约定 · conventions-data 数据约定 ·
> ops 服务端与源实测 · local-book 本地书 · replace 净化/替换。
> `backlog.md`（**编号唯一源**）· `project-status.md`（状态/阻塞/已完成）· `docs/README.md`（阈值与文件规则）。
> ⚠️ 本文件是**注入式速查**（必须短）：每条只留**结论 + 编号**，论证与被删的举例在 `logs/`、`archive/` 与 git 历史里。
> 2026-10-06 压缩（25.5KB→ 见文件大小）：**逐条保留全部教训**，只删推导过程与举例。

## 项目
插件式解析引擎（Legado 书源 / AppleCMS 影视）；Electron 与 Web 自托管**共用一个 Fastify 服务**。
TS / Node ≥22 · Vue 3 · Fastify · pnpm。仓库 `F:\yuedu_PC`（本地 git，**无远端**）；参考源码 `F:\legado`（**不入库**）。

## 三条铁律
1. **不猜测、不虚构**：字段名/数量/默认值读源码主构造器逐条提取；第三方能力查文档。**也别把文档里的旧结论当事实**（已多次出现「文档写的真因是错的」）。
2. **不做「源报错才修」**：先归因到**缺陷类别**、修对**整类**生效的能力；判「站点侧」前必须引擎内复现。
3. **兜底必须留痕**：catch 兜底必须 `warnOnce`/可观测；静默兜底是「反复出现形同问题」的温床。

## ★ 交付纪律（详版 `docs/live/memory.md` §交付纪律）
- **改服务端**（`core`/`engine-*`/`apps/server`）：改代码 → `sh apps/desktop/build-server.sh` → **冒烟（临时实例：换端口 + 独立 `YUEDU_DATA_DIR`）** → **明确告知重启 3000**。本仓**无热更新**（要热更新走 `start-web-dev.bat`，**不碰 3000**）。
- ★ **只改前端**：`pnpm --filter @yuedu/web build` 重建 `apps/web/dist` 即可、**不用重启 3000** —— `app.get('/*')` 是**每请求** `resolveWebDist()` + `readFileSync`（`web-dist.ts:10-11`、`index.ts:2572`、`web-dist.ts:39-56` 只返回目录路径）。
- ★ **`build-server.sh` 不碰 web dist**（只打 `apps/server/src/index.ts`；注释里的「内联」指 **jsdom**）⇒ 前端改动不必重打 bundle；反之，`server-bundle.mjs` 的时间戳**不说明任何前端的事**。
  ⚠️ **该结论曾两度写反**（「改前端也要重启 3000／服务端启动时才读 dist」是 `c991256` **之前**的事实）——**别再把旧结论当事实**。
- 唯一例外：**Electron 打包态** `YUEDU_WEB_DIST` 指向 `resources/web-dist` **副本** ⇒ 要重跑 `node apps/desktop/prepare-dist.mjs`。
- ⚠️ `vite.config.ts` 要 `host: true` · bash curl 本机端口要 `--noproxy '*'` · 改完 `.vue` **模板**必须 build 一次 · 改前端也要 `pnpm -r typecheck`（`vue-tsc` 覆盖 `.vue`）。

## ★ 协作要点（全文 `notes-collab.md`）
- **编号唯一源 = `docs/live/backlog.md`**（`#141` 起；`#66`~`#140` 冻结不复用；待拍板 `D1` 起）⇒ 指定任务**报编号**，别维护第二份清单。
- **不新建分支**（全在 `main`）；用户 Add 的支线**完成即三步归档**（project-status 一行 → backlog §9 → logs），并**写明回到主线的哪条编号**。
- ★ **每轮小步提交**（防 429 截断后回不到进程）；提交前 `git diff --numstat` 自检行尾未翻转。
- ★ **收尾同步五处**：`backlog.md` · `logs/agent-changelog-<日期>.md` · `project-status.md` · `.workbuddy/memory/YYYY-MM-DD.md` · 本文件。
- ★★ **3000 归用户实际使用**：基线/护栏/批量/冒烟**一律临时实例**（换端口 + 独立 `YUEDU_DATA_DIR` + `YUEDU_KV_FILE` 副本）；**禁 `taskkill /F /IM node.exe`**，只关**自己记下的 PID**。例外：明确要验「用户那台服务」时才打 3000，且先征得同意。

## ★★ 高频坑速查（一条一句；详版见 `notes-*`）

### 通用 / 工程
- 「**typecheck 0 错**」要**写明跑了哪几包**（`#264` 漏跑 core ⇒ `noUncheckedIndexedAccess` 错漏网，`#265` 才暴露）；测试文件也在 `pnpm -r typecheck` 覆盖内。
- **保留原行尾**（本仓 CRLF/LF **混用**）：能用 Edit 就别用脚本；脚本读写传 `newline=''`；改完 `git diff --stat` 核规模（爆表＝行尾翻转）。
- **模板字符串源码**（`WORKER_SRC`/`URL_PREP_SOURCE`/`sqlite.ts` DDL）**注释禁反引号**；探针内层同理（累计 7 次）⇒ 已有 `pnpm check:probes`。
- ★★ **脚本内不能用 `execFileSync`/`spawnSync`**（本机同步 spawn `EBUSY`、stdout/stderr 全空 ⇒ 看着像「全部文件语法错」）⇒ 必须**异步 `spawn`**。
- ★★ **别在仓库 `tmp/` 下新建 SQLite 库** ⇒ 卡死在 `migrate()` 首句（同步阻塞事件循环 ⇒ `app.listen` 都不返回、日志停「已加载源」、**无报错**）⇒ 用系统临时目录（`scripts/_probe-env.mjs` `probeTmp()`）。
- ★★ **Git Bash 的 `/tmp` ≠ Windows 原生 node/python 的 `/tmp`**（后者是 `F:\tmp`）⇒ 传路径给 node/python 前先 `cygpath -w`。
- `.bat` 里 `if (...)` 括号块内 `%VAR%` 是**解析期展开**（块内设的值读出来是空）⇒ 写成**平铺 `label` + `goto`**。
- ★ **「文档承诺」与「实际行为」相反时，先信文档去查为什么**（`#246`）。
- ★★ **写状态前先问「这份数据落在哪、会被谁覆盖」**：`hub.storage`（KV）是 **300ms 防抖**写（`store.ts:62-68`）⇒ **进程被杀就丢**。
  「顺序/原值这类**已同步写到别处**、而这份只是配套标记」的数据 **绝不能挂 KV**（丢了 = 状态不一致且不可逆，`#238`）。
- ★★ **判「源真坏了/功能没生效」前先量「跑的是哪一份」**：改完没重启 ⇒ 旧 bundle 里**新字段压根不存在**，前端 `?? 默认值` 会把**全部**数据伪装成同一个值（`#239`）⇒ 判据是 `curl` 看真实响应。
- ★★ **服务端「假死/拒绝新连接」先看 `/api/diag` 的 `blocks`**（真因＝**事件循环被同步阻塞**，`#194`）⇒ 分段 + 低并发。

### 数据 / 契约
- 前端要用的类型放**契约层** `@yuedu/core/contract`；★ **运行时值也走深路径入口**（根入口 `from '@yuedu/core'` 会带进 node 模块 ⇒ vite build 失败，`#266`）。
- **源唯一键 = `id` = `bookSourceUrl` 规范化**；`ShelfBook` **没有** `lastRead`（是 `durChapterTime`）；**累加型 API 不能用于「恢复备份」**（见 `notes-conventions-data.md` 末节）。
- 列表项作者在 **`payload.author`**（顶层 `author` 恒空）⇒ 统一读 `utils/list-item.ts`。
- **本地书（`#202`）**：`bookUrl` 由**前端**算；**正文不落库**，章表只存定位（txt 字符偏移 / epub href+fragment）。
- **临时数据目录不带源变量** ⇒ 依赖源变量的源要 `YUEDU_KV_FILE` **副本**做种。
- ★★ **判「这是不是我家的文件」要把所有实际存在的形态列全**（`#206`：备份 `getSnapshot()` **没有 kind**，另一形态却带 ⇒ 两种都得认，否则「导入成功但什么也没变」）。
- ★★ **照抄上游数据格式前，先核对本仓的校验/解析正则认不认那个格式**（`#249`：上游 **8 位 ARGB** vs 预设白名单只认 3/6 位 ⇒ 抄来的被静默丢弃）。
- ★★ **上游「同槽按类型复用」的字段，搬到 Web 前端通常要拆开**（上游 `bgStr` 装色值**或**路径；本仓 `bgStr` 已进**类型敏感**消费点 ⇒ 另开 `bgImgPath` 三件套）。
- ★★ **看到「字段数对不上」的测试失败，先当它是真信号**（`#249`：那正是 core 的「防空转」断言在**故意**拦未登记字段）。

### 界面 / CSS
- ★★ **浮层的朝向与位置必须「量」，不能用估计值推断**（`#255`）⇒ 渲染后量实际矩形，放不下就把**整组**挪到另一侧；一级按钮必须是浮层容器的**直接 button 子级**。
- ★★★ **用户说「只有 X 不生效 / 其他都正常」⇒ 先查 X 的个体数据，别怀疑共用代码路径**（`#248`：共用逻辑坏了必然**全体**坏）；
  配套：**同一判据被「写侧」和「读侧」各写一遍时必然漂移**（`#247`）⇒ 抽成契约里的纯函数让两侧共用。
- ★★ **用 `v-if` 藏 UI 元素前先问「出问题时它是不是唯一的出路」**（`#247`：`blocked` 恰恰在需要它的时刻为真 ⇒ 出路被堵死）。
- ★★★ **「绝对定位治重叠」只做完一半就是新 bug**（`#250`）：absolute 覆盖式**必须同时给正文预留等于它高度的 padding**；**两种视图模式共用同一份预留逻辑**。
  ★ 推论：**padding 永远造不出「固定不动的屏幕区域」**，只有布局本身可以（用文档流块级 + 内容格自己 `overflow:auto`）。
- ★★★ **CSS 的 `background-image` 没有独立 alpha 通道** ⇒ 想「只淡背景图」**必须让图片独占一层** + 那层 `opacity`；⚠️ 给元素加 `opacity` 会**连同层文字一起淡**。
  ★ 推论：**取色函数不要偷偷混 alpha**，要混就在调用点显式混。
- ★★ **背景/主题类改动要顺着「兄弟关系」找挂载点**（`#250`：背景挂 `.se-scroll` 而标题栏 `.se-head` 是它的**兄弟** ⇒ 铺不到；正解是共同父级）。
- ★★ **上游 CSS/布局要抄「整条链」，不只抄一层**（`#249`：子节点**自身无 background** 才让图透上来）；⚠️ 让子节点透明**别用 `inherit`**（会拿到父元素 background **简写**含 image ⇒ 再铺一遍、两层错位）。
- ★★ **flex 容器里要让「某个组件」靠右，`margin` 要写在它的根元素上**（`#245`）⇒ 动手前先看 DOM 确认组件根元素。
- ★★ **要「确定高度」的容器，先查祖先是不是也只有 `max-height`**（`#244`）⇒ 正确关系是**容器定高、内容填满**。
- ★ **inline 样式的清理不能放在调用方的分支里**（`#244`）⇒ **写与清发生在同一个函数里**，它内部判断。
- ★★ **`column-width`/`column-gap` 用百分比 = 静默失效**（前者只接受 `<length>`，丢弃后回落 `auto`）⇒ 分页数值**只由 JS 量一次写 inline style**、多消费点共用；**切模式必须 `removeProperty`**（inline 优先级高于样式表）。
- **CSS `border-style` 是四边简写** ⇒ 只声明一条边的 `*-width` 时会让其余三边（≈3px）一起显形。
- ★★ **同一父级下两个元素同 `z-index` 时，DOM 靠后的画在上层**（`#250`→`#251`：悬垂子菜单被盖住 ⇒ 命中测试落到 B ⇒ A 的 mouseleave 误触发）。
- ★★ **静态资源要断言 `Content-Type`，不能只断言 200**（`#249`：MIME 表缺 jpg ⇒ 发 `application/octet-stream` ⇒ **浏览器拒绝渲染**）。
- ★ **需要「布局完成后再量」的量**（列数、页数、offsetTop…）⇒ `nextTick` + **双 rAF**。

### 引擎 / 净化
- ★★ **净化规则绝不能 `new RegExp(pattern,'g')` 直接跑** ⇒ 必须走 `utils/regex-android.ts` 的 `compileRuleRegex()`：ICU 的 `\w` **含中文**（JS 恒 ASCII）⇒ `[^\w…]+`、行尾垃圾清理类规则**反向命中**、整章吞字（`#252`）；内联标志 `(?i)/(?m)/(?s)` 要折算。
- ★★ **`\b`/`\B` 与 `\w` 是同一类坑，`#259` 已修**：**Android 的 `\b` 也是 Unicode 词边界**（定义**基于 `\w`**）。⚠️ **别按「Java SE 默认 `\w` 是 ASCII」的印象改回去**。
  **类内 `\b` 是退格字符、不折算**；`\b{...}` 不折算 + 留痕（`notes-replace.md` §11）。
- ★★ **`@js:` 沙箱：`with(Proxy)` 必须再套一层 IIFE**（`#257`）——`with` 的对象环境在**最内层**、脚本的 `var`/`function` 进的是**更靠外**的变量环境 ⇒ `has` 恒真的 Proxy 会把**脚本自己声明的名字**全 shadow 成 `undefined`。
  修法 = `with (s) { return (function(){ return eval(src) })() }`。⚠️ **别**改成「`has` 只认自有属性」（「不声明就赋值」会漏到 `globalThis`，per-match 隔离就没了）。
- ★★ **替换串里的 `$N` 是 Java（`Matcher.appendReplacement`）语义，不是 JS**（`#257`）：`$0` = 整个匹配（**JS `String.replace` 不认 `$0`**）· 分组**存在但未参与** ⇒ Android 拼 `null` · `\` 是字面量 ⇒ 走 `utils/js-replace.ts` 的 `expandJavaReplacement`。
- ★★ **上游能「超时中断并自动禁用规则」，JS 单线程做不到** ⇒ 本仓改用**后果兜底**（单条删 >50% 且 >200 字 ⇒ 不采用 + `warnOnce` 点名）。
- ★★ **查「净化后内容不对」要先取证再改**：临时实例 + 用户 DB/kv/源**副本**抓真章原文，再**直接 import 本仓真内核**逐条量 —— 自己照抄口径会测出假结论。
- ★★ **「发现页」是两步**：多数源 `home` 只回分类清单 ⇒ 还要打 `category{filters:{explore:…}}`。
- ★ GBK/GB2312 源「搜索恒 0 条」= **引擎缺陷**（`#197` 已修，症状静默）。
- ★ 基线关键词只用 `我的`（`CheckSource.kt:17`）；判「源真坏了」只看硬证据（DNS/拒连/重置/证书/404·410）。
- ★★ **「改引擎对整类生效」两个必做动作**：① **真数据 A/B**（折算版 vs 对照版都跑，判据要含**方向**）；② 断言的**对偶**（两条规则给出**相反**结论，且**不能落在同一位置**）。
- ★★ **功能面交付必须有一跑「真数据 × 真语料」**（`#257`：单测/全量/typecheck 全绿**都没抓到** shadow 缺陷）⇒ 脚本要**逐条打印**命中/未命中/报错。
- ★ 批量纪律：带宽 ≤ 线路 45% · 静默后台 · 跑前 `/api/diag?reset=1` · 期间禁并发 · 每段新实例 + 就绪门 + 心跳 30s + 停滞看门狗 300s · **换端口复核**（技能 `yuedu-batch-baseline`）。

### 高亮样式（`#256`/`#258`）
- **高亮样式 ≠ 全局下划线**：前者存 `BookHighlight.style`（**自由 JSON 串**，改字段**零加列零迁移**）；后者是 `GlobalReaderPrefs.underlineMode/*`（`#164`）。两者**互不读写**，单测用「只有底色时不许产出任何 `text-decoration*`」钉死；旧的**字符串线型**必须兼容解析（否则老数据**静默消失**）。
- 三条铁律：① **删除线走 `background-image`、不走 `text-decoration`**（后者整条线共用 color/style/thickness）⇒ 多层 image 的**层序 + size/position/repeat 必须一一对应**；② 带子类形状只能用 `linear-gradient`、**必须留空 `background-color`**；③ `emphasis` 与下划线**互斥**（判据照抄上游 `underline == null`）；`box` 要 `box-decoration-break: clone`；`shadow` 缺字段回落 3/2/2。

### 探针（详版 `notes-probe.md` · 技能 `yuedu-ui-probe`）
- ★★ **判「inline style 有没有残留」必须读 `el.style.x`，不能读 `getComputedStyle`**（样式表已有该值时 computed 恒等 ⇒ **必然假失败**）；`getComputedStyle().columnWidth` 返回**带单位串** ⇒ 要 `parseFloat`。
- ★★ **别拿「我拼进去的字符串」当 `expected`**（`#258`）：`getComputedStyle` 会**规范化**（gradient 展开停靠点、`transparent`→`rgba(0,0,0,0)`、DPR=1 下 `1.5px`→`1px`）⇒ 断言写**语义**，宽度类用 **inline** 值兜底。
- ★ **探针不要并行跑**（各自起「临时实例 + headless Chromium」，端口不同也互抢 ⇒ 另一个输出为空）。
- ★★ **验「能不能点」用真实 CDP 鼠标事件**（`Input.dispatchMouseEvent`）；**浮层一律用真实鼠标验**（`#256`）—— `el.click()` **只派发 click / 绕过命中测试**（遮挡类 bug 全假通过），且漏掉「被下一次事件收掉」「点击前元素被移除 ⇒ 不再派发 click」这类**真缺陷**。
  ★ **两套浮层必须各自一套收起函数**（`hideSelMenu()`/`hideHlMenu()`）—— 一个函数顺手收全部，必然「收 A 把 B 也收了」。
- ★★ **验滚动/溢出必须把视口压小**（`Emulation.setDeviceMetricsOverride`，如 900x560）—— 大视口一屏装下 ⇒ 断言全假通过（`#251`）。
- ★★ **pinia 的 `_s` 是 Map**：没被组件引用过的 setup store **不会被实例化** ⇒ `_s.get(id)` 为 `undefined` 而 `Object.keys(_s)` 只回**空数组**（极易误判「应用没挂载」）⇒ 用 `[...pinia._s.keys()]`。
- ★★ **要打开一本书才能验的探针，一律走内置 demo 源**（`apps/server/src/demo-engine.ts`，零网络）；⚠️ **详情页标题栏没有「样式」「更多」按钮**（只有正文页）⇒ 必须真的有 `chapter`。
- ★ **探针会改真数据**：任何会 `persistSource` 的操作都要**先拷源目录副本**（`openDetail` 失败会触发 `markVerifyFailure` 往源 JSON 写 `//error:`，**走真源也躲不掉**）⇒ 收尾 `git status --porcelain -- data/sources` 零改动自检。
- ★ **真值要轮询等落盘**；「什么都没发生」的断言必须配**同时刻的阳性对照**（`notes-probe.md` 18~20 条）。

### 环境（详版 `notes-env.md`）
- 本机**起不了子进程** ⇒ L1 `java.ajax` 恒空（判据 `[ajax:L1] ← 0 len=0`）；**先当环境，别当引擎缺陷**。
- 沙箱拦 `reg.exe`/`Add-Type`/bash 调 PS；PS 输出要 `Out-File` 落盘再 Read；长驻走 `run_in_background`。

### docs
- ★ **阈值已严重超**（`#257` 实测**非空白字符**：`project-status.md` 19762 · `backlog.md` 39177 · logs 54504；阈值 logs 8000 / live 5000）⇒ 已登记 **`#263`**（待办）。
- **logs 命名 = `agent-changelog-<日期>.md`**（用户 2026-10-04 拍板，**不是**月序号 `YYYYMM`；同日第二次轮换加 `-2`）；旧文件 `202609`~`202612` **一律保留不动**；**logs 只追加**，新条目写在文件顶部指针表之后。

## 索引
`docs/live/agent-notes.md` → 8 个 `notes-*.md` · `.workbuddy/memory/topics/` = 主题长文
（`00` 铁律 / `10` 架构 / `20` RULE_PARSE / `30` 沙箱 / `40` 反爬 / `50` DOM / `60` 存储 / `80` 基线 / `90` 环境）。
技能：`legado-source-triage` · `yuedu-ui-probe` · `yuedu-batch-baseline` · `legado-entity-contract` · `numbered-backlog-workflow` · `pnpm-symlink-doctor` · `tool-echo-integrity`。
