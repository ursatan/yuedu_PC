# 项目长期笔记（速查 · 铁律 · 硬约束）

> 详版：`docs/live/agent-notes.md` → 14 个 `notes-*.md`；`backlog.md` = **编号唯一源**（可用号见表头）；
> `project-status.md` = 状态；`docs/README.md` = 阈值；`.workbuddy/memory/topics/` = 主题长文。
> ⚠️ **本文件必须短**（注入上限 **10 000 字符**）：只留「结论 + 编号」，论证在 `notes-*` / `logs/` / git 历史。

## 项目
插件式解析引擎（Legado 书源 / AppleCMS 影视 / RSS 订阅）；Electron 与 Web 自托管**共用一个 Fastify 服务**。
TS / Node ≥22 · Vue 3 · Fastify · pnpm。仓库 `F:\yuedu_PC`（本地 git，**无远端**）；参考源码 `F:\legado`（**不入库**）。

## 三条铁律
1. **不猜测、不虚构**：字段名/数量/默认值读源码逐条提取；第三方能力查文档；**别把旧结论当事实**。
2. **不做「源报错才修」**：先归因到**缺陷类别**、修对**整类**；判「站点侧」前必须引擎内复现。
3. **兜底必须留痕**：catch 兜底必须 `warnOnce`/可观测；静默兜底 = 问题反复出现的温床。

## ★ 交付纪律（详版 `docs/live/memory.md`）
- **改服务端**（`core`/`engine-*`/`apps/server`）：改码 → `sh apps/desktop/build-server.sh` → **临时实例冒烟** → **告知重启 3000**。本仓**无热更新**。
- ★ **只改前端**：`pnpm --filter @yuedu/web build` 重建 `apps/web/dist` 即可、**不用重启 3000**（`web-dist.ts:10-11` 每请求 `readFileSync`）。⚠️ 该结论曾**两度写反**。
- ★ `build-server.sh` **不碰 web dist** ⇒ 前端改动不必重打 bundle；`server-bundle.mjs` 时间戳不说明前端的事。
- 例外：**Electron 打包态** `YUEDU_WEB_DIST` 指 `resources/web-dist` **副本** ⇒ 重跑 `prepare-dist.mjs`。
- ⚠️ `vite.config.ts` 要 `host:true` · bash curl 本机端口要 `--noproxy '*'` · 改完 `.vue` **模板**必须 build · 改前端也要 `pnpm -r typecheck`。
- ⚠️ 沙箱拦**批量删除**（>50 文件）⇒ 重建 `apps/web/dist` / 跑 `prepare-dist.mjs` 前先 `mv` 旧目录出仓库。

## ★ 协作要点（全文 `notes-collab.md`）
- **编号唯一源 = `docs/live/backlog.md`**（`#141` 起；`#66`~`#140` 冻结；待拍板 `D11` 起；**下一可用号 = `#314`**）⇒ 指定任务**报编号**。★ `D` 只装「用户拍板」。
- **不新建分支**（全在 `main`）；用户 Add 的支线**完成即三步归档** + **写明回到主线的哪条编号**。
- ★ **每轮小步提交**；提交前 `git diff --numstat` 自检行尾未翻转；**提交信息里的验证数字必须先真跑过**。
- ★ **收尾同步五处**：`backlog.md`（**含表头「下一个可用号」**）· `logs/agent-changelog-<日期>.md` · `project-status.md` · `.workbuddy/memory/YYYY-MM-DD.md` · 本文件。
- ★★ **3000 归用户实际使用**：基线/护栏/批量/冒烟**一律临时实例**（换端口 + 独立 `YUEDU_DATA_DIR` + `YUEDU_KV_FILE` 副本）；**禁 `taskkill /F /IM node.exe`**。

## ★★ 高频坑速查

### 通用 / 工程
- ★★★ **`grep -c "^not ok"` 在 `pnpm -r test` 上恒为 0**（`#309` 踩）：pnpm 给每行加 `packages/<pkg> test: ` 前缀 ⇒ 锚定 `^` 必然不匹配 ⇒ **别据此判「无失败」**。正解：`grep -an "not ok"`，或直接读尾部 `# fail N` + `ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL`。
- ★★ **读中文别用 shell 文本工具**（`#263`）⇒ 一律 Read；块注释里写 `notes-xxx / x`（`*/` 会提前结束注释）。
- ★ **模板串源码注释禁反引号**（累计 8 次）⇒ 有 `pnpm check:probes`；`D8`=B 已根治（`d25f425`）。★ 源码注释里**写 `</script>` 会提前闭合 SFC**（`#308`）。
- ★★ **禁用 `execFileSync`/`spawnSync`**：本机同步 spawn `EBUSY`、输出全空 ⇒ 必须异步 `spawn`。
- ★★ **别在仓库 `tmp/` 建 SQLite 库** ⇒ 卡死在 `migrate()`（无报错）⇒ 用 `scripts/_probe-env.mjs` 的 `probeTmp()`；也别用盘根（`F:\tmp`）⇒ 用 `os.tmpdir()`；**Git Bash 的 `/tmp` ≠ Windows 原生** ⇒ 传 node/python 前 `cygpath -w`。
- `.bat` 括号块内 `%VAR%` 是**解析期展开** ⇒ 用平铺 `label` + `goto`。★ 「**typecheck 0 错**」要**写明跑了哪几包**（`#264` 漏跑 core ⇒ `#265` 才暴露）。
- **保留原行尾**（docs / memory 全 LF；脚本写文件要 `newline=''`）⇒ 能用 Edit 就别用脚本。★★ **别用 `grep -c $'\r'` 判行尾** —— `$'\r'` 在该 shell **不展开** ⇒ 返回的是**行数**（据此误把 5 个文档翻成 CRLF）⇒ 正解 `git show HEAD:<f> | od -c`。
- ★★ **白名单转发字段**：`/api/run` 只转发白名单 ⇒ 新字段**必须显式加进解构 + Body 类型**，否则**静默丢弃**；前端 `runAction` opts 同理（`#306` 第三次踩）。
- ★★ **写状态前先问「这份数据落在哪、会被谁覆盖」**：`hub.storage`（KV）**300ms 防抖**写 ⇒ 进程被杀就丢；「配套标记」的数据**绝不能挂 KV**（`#238`）。
- ★★ **判「功能没生效/源坏了」前先量「跑的是哪一份」**：没重启 ⇒ 旧 bundle 无新字段，前端 `?? 默认值` 把**全部**数据伪装成同一个值（`#239`）⇒ 判据是 `curl`。
- ★★ 服务端「假死/拒新连接」先看 `/api/diag` 的 `blocks`（真因 = 事件循环被同步阻塞，`#194`）。★ 「文档承诺」与「实际行为」相反时，**先信文档去查为什么**（`#246`）。

### 数据 / 契约
- 类型放契约层 `@yuedu/core/contract`；★ **运行时值也走深路径入口**（根入口带进 node 模块 ⇒ vite build 失败，`#266`）。
- **源唯一键 = `id` = `bookSourceUrl` 规范化**；`ShelfBook` **无** `lastRead`（是 `durChapterTime`）；**累加型 API 不能用于「恢复备份」**。★ 源数据文件形态 = `{version, sources:[{id,kind,name,raw,state}], removed, states}`。
- 列表项作者在 **`payload.author`**（顶层恒空）⇒ 读 `utils/list-item.ts`。
- **本地书（`#202`）**：`bookUrl` 由**前端**算；**正文不落库**（只存定位）。
- ★★ **上游「同槽按类型复用」的字段，搬到 Web 通常要拆开**（`bgStr` ⇒ 另开 `bgImgPath` 三件套）。
- ★★ **照抄上游数据格式前，先核对本仓校验正则认不认**（`#249`：8 位 ARGB vs 白名单 3/6 位 ⇒ 静默丢弃）。
- ★★ **判「这是不是我家的文件」要把所有实际形态列全**（`#206`）。★ **「字段数对不上」的测试失败先当它是真信号**（`#249`：core 防空转断言**故意**拦未登记字段）。
- ★★ **新引擎接入前先核对前端 `detail` 传的是 payload 还是 id**（`#304`：RSS 把 `JSON.stringify(payload)` 当 feed URL ⇒ **点文章必失败**）。
- ★★ **改上游求值入口时先扫「谁在用这套 API」**（`#309`）：`jsonGetList` 收紧成「只认数组」是正确的，但它**同时**是 `getElements` 的底座 ⇒ 打断了 `ruleBookInfo.init`（应为 `getElement`/`getObject`）。★★ **而且要看「有几条执行路径」**：`java.getElement` 桥若只改**同步**侧，就会与 **worker 路径**（`ruleBridge` 只有 `elements`/`strings`）分岔 ⇒ 单边改对 = 造新缺陷（`#313` 因此「两侧都不动 + 用测试钉住偏离」）。
- ★ **判「列表是不是空的」用 `size()`，不是 `.length`**（`#313`）：`bridgeDom` 对空数组返回 `bridgeList([])`，它的 `length` 是 **`undefined`** ⇒ 拿 `.length` 断言得到 `NaN` 的**假失败**。

### 界面 / CSS
- ★★★ **「只有 X 不生效」⇒ 先查 X 的个体数据，别怀疑共用代码路径**（`#248`）；**同一判据写侧/读侧各写一遍必然漂移**（`#247`）⇒ 抽成契约纯函数；**用 `v-if` 藏元素前先问「出问题时它是不是唯一出路」**（`#247`）。
- ★★ **按钮「能点但不能用」也是缺陷**（`#298c`）⇒ `disabled` 必须算进**能力门控**。
- ★★ **门控（启用 / 发现 / 搜索 / 能力位）必须只有一个实现**（`#310`）：前端 `apps/web/src/utils/source-gate.ts`（`searchUsable`/`exploreUsable`/`*SwitchEnabled`/`hasExploreSwitch`），服务端 `apps/server/src/source-caps.ts` 按**引擎同表达式**算 `hasSearch`/`hasExplore`。★ 语义：源禁用 ⇒ 全都不可用**且不可改设置**；无规则 ⇒ 滑块**自动禁用态**；**禁用搜索 ≠ 从源管理页消失**（「更多」菜单仍给 🔍）；**RSS 无「发现」概念**（`hasExploreSwitch('rss') === false`）。★ 服务端能力位**别把 legado 的写法串到 rss**（对偶已锁）。
- ★★★ **「绝对定位治重叠」只做一半 = 新 bug**（`#250`）⇒ 必须同时给正文预留等高 padding、**两种视图模式共用同一份**；★ padding 造不出「固定不动的屏幕区域」，只有布局可以；★ **同父级同 `z-index` 时 DOM 靠后的画在上层**。
- ★★★ **`background-image` 没有独立 alpha** ⇒ 「只淡背景图」必须**图片独占一层** + 那层 `opacity`；取色函数别偷偷混 alpha。
- ★★ **背景/主题改动顺着「兄弟关系」找挂载点**；**上游 CSS 抄「整条链」**（子节点**自身无 background** 才让图透上来）；⚠️ 让子节点透明**别用 `inherit`**。
- ★★ **flex 里让某组件靠右，`margin` 写在它的根元素上**（`#245`）；**要「确定高度」的容器先查祖先是不是也只有 `max-height`**（`#244`）；**`column-width`/`column-gap` 用百分比 = 静默失效** ⇒ 数值**只由 JS 量一次写 inline**、切模式 `removeProperty`。
- **CSS `border-style` 是四边简写** ⇒ 只声明一边的 `*-width` 会让其余三边（≈3px）一起显形；★ 静态资源要断言 `Content-Type`，不能只断言 200（`#249`）；★ **「布局完成后再量」⇒ `nextTick` + 双 rAF**；浮层朝向与位置必须「量」（`#255`）；**inline 样式清理不能放调用方分支**（写与清同函数）。

### 引擎 / 净化 / RSS
- ★★ **JSONPath 有三条**（`#309`）：`getList`(`ctx.read<List>`，**非数组抛异常 → 空**，`||` 不短路继续试) · `getStringList`(非 List 走 `toString()`) · **`getObject`/`getElement`(`ctx.read` 原文，对象也算命中)** —— **三条语义不同、别合成一条**。`ruleBookInfo.init` 走 `getObject`（`BookInfo.kt:58-62`）；⚠️ **`java.getElement` 桥仍是 `getList` 语义**（同步侧 + worker 侧**一致地**如此，偏离上游但故意保留，`#313` —— 单边改对会与 worker 分岔）。
- ★★ **净化/替换的 Java 语义**：净化绝不能 `new RegExp(p,'g')` ⇒ 走 `utils/regex-android.ts` 的 `compileRuleRegex()`（ICU 的 `\w` **含中文** ⇒ 整章吞字，`#252`）；`\b`/`\B` 同源坑（Android `\b` 基于 `\w`，`#259` 已修，⚠️ **别按「Java SE 默认 ASCII」改回去**）；替换串 `$N` 走 `expandJavaReplacement`（`$0`=整个匹配 · 未参与分组拼 `null`，`#257`）。
- ★★ **`@js:` 沙箱**：必须 `with(Proxy)` 外套一层 IIFE（`#257`，⚠️ **别**改成「只认自有属性」）；bindings **只传 source/baseUrl/page/key/result** —— 传 `java: env.javaExtra` 会**遮蔽**求值器的 java Proxy（`#211`②）。
- ★★ 上游能「超时中断」JS 做不到 ⇒ 改用**后果兜底**（单条删 >50% 且 >200 字 ⇒ 不采用 + `warnOnce`）。
- ★★★ **RSS `sortUrl` 是「分类表」而非单 feed**（`#307`）：每行 `分类名::url`，`&&`/换行分隔；**整段当 URL 必 0 条**（语料 174/330）⇒ 先切分再选；`@js:`/`<js>` 动态分类先跑脚本；全空才回落 `sourceUrl`。★ 单条且无名 ⇒ **不渲染分类条**。
- ★★★ **订阅源正文 = 完整 HTML**（`#308`；上游 `ReadRssActivity` → `clHtml` → `loadDataWithBaseURL`，**本就是交给 WebView 执行**）：契约 `UnifiedContent.html`/`htmlBaseUrl`（与 `paragraphs` 互斥）· 引擎下发原文 + `injectSourceStyle`（style 自带 `<style>` 时不重复包）· 前端 **`<iframe srcdoc>`**（★ `v-html` **不执行** `<script>`；`sandbox` **不给 `allow-same-origin`**）+ `postMessage` 高度回报。⚠️ 取含 `<script>` 的 HTML **必须 `@all`**（上游 `@html` 分支会**主动删** script/style）。
- ★★ **RSS 另三条**（`#307`）：`singleUrl=true` 且无 `ruleArticles` ⇒ 真形态是网页（webView）、不是坏 feed ⇒ 判 `webViewOnly` + UNSUPPORTED（**别报「非标准 RSS 2.0」**假诊断）；正文三通路 = 内嵌 description → `ruleContent`（可 `@js:` 用 `org.jsoup.Jsoup.parse`）→ 抓 link 页，webView 型走 `ctx.webRenderer`；「发现页」两步 = `home` 只回分类 ⇒ 再打 `category{filters:{explore:…}}`。
- ★★ **「对整类生效」必做两件事**：① 真数据 A/B（判据含**方向**）；② 断言**对偶**（相反结论且**不落同一位置**）。★ **功能面交付必须有一跑「真数据 × 真语料」**（单测/typecheck 全绿都抓不到 shadow 缺陷）。
- ★ GBK/GB2312 源「搜索恒 0 条」= **引擎缺陷**（`#197` 已修，症状静默）。★ 基线关键词只用 `我的`；判「源真坏了」只看硬证据（DNS/拒连/重置/证书/404·410）。★ 批量纪律：带宽 ≤45% · 静默后台 · 跑前 `/api/diag?reset=1` · 禁并发 · 每段新实例 + 就绪门 + 心跳 30s + 停滞看门狗 300s · **换端口复核**。

### 高亮样式（`#256`/`#258` — 全文 `notes-conventions-highlight.md`）
**高亮样式 ≠ 全局下划线**（`BookHighlight.style` vs `GlobalReaderPrefs.underlineMode/*`）**互不读写**；旧字符串线型**必须兼容解析**。三条：删除线走 `background-image`（非 `text-decoration`）· 带子类形状只用 `linear-gradient`（**留空 `background-color`**）· `emphasis` 与下划线**互斥**。

### 探针（详版 `notes-probe.md`/`notes-probe-ui.md`）
- ★★ **判「inline style 有无残留」读 `el.style.x`**；**别拿「我拼进去的字符串」当 expected** ⇒ 断言写**语义**；**探针不要并行跑**（互抢 CPU ⇒ 另一个输出为空）。
- ★★★ **点视口外元素必须先滚进视口，且不能用 `window.scrollBy`** —— `body{overflow:hidden}`（`#190`）⇒ 正解 `el.scrollIntoView({block:'center'})`。
- ★★ **验「能不能点」用真实 CDP 鼠标**；★ **合成 click 冒泡到 `document` 会立刻收起浮层**（`#297`）。
- ★★ **CDP 连 target 级 ws（`/json/new?about:blank` 的 debuggerUrl）、命令不带 `sessionId`**；**临时实例必须 `run_in_background` 起**；★ **`pageSrc` 只序列化被调用的那一个函数** ⇒ 辅助函数/常量**必须内联进函数体**。
- ★★ **store 缓存短路 / 能力生效后 UI 自己收摊**（`#297`）⇒ 先 `pinia._s.get('sources').loadMeta(true)`（**放导航之后**）；连验多件事必须**重开对话框**。
- ★★ 要打开一本书才能验的探针走**内置 demo 源**（零网络）；⚠️ **详情页标题栏没有「样式」「更多」**；**探针会改真数据** ⇒ `persistSource` 类操作先拷源目录副本 + 收尾 `git status --porcelain -- data/sources` 自检。
- ★★★ **诊断数据别在页面侧 `slice`**（`#308`）：我把记录器返回值 `.slice(-8)` 之后又拿它统计，打出「共 8 条」—— 而**最早那条恰好被截掉**，于是得出「源码脚本没发消息」的**错误归因**。诊断宁**全量**。
- ★★★ **别用「假值」去验真机制**（`#308`）：mock 里手写 `postMessage({yueduHtmlH:1357})`，而真机制量到的真值是 720（内容不足时 `documentElement.scrollHeight` = iframe 视口高）⇒ 下一个 tick 覆盖假值，断言**绿不绿都说明不了任何事**。正解：让被验对象**真的**变化（加 1500px 占位）再断言。
- ★★ **`sandbox` 不带 `allow-same-origin` ⇒ iframe 是 opaque origin**（`#308`）：对照实验**不能跨源写属性**（`parent.x = 1` 必被拦 ⇒ 得 `0` 的假结论）⇒ 只能「子页 `postMessage` → 父页监听」。★ 同理 `v-html` **不执行** `<script>`，要执行必须 `srcdoc`/真文档；验「脚本跑了」读**它自己创建的 DOM** 或它发的消息。
- ★ 真值要轮询等落盘；「什么都没发生」的断言必须配**同时刻阳性对照**；★ 验滚动/溢出必须**把视口压小**；★ 一个 mock 进程可**演多个外部系统**；★★ **排查「数据没传到后端」两招**：① 拦 `window.fetch` 记请求体；② 手动置位 + 调函数做**决定性实验**。

### 环境（`notes-env.md`）
- 本机**起不了子进程** ⇒ L1 `java.ajax` 恒空（判据 `[ajax:L1] ← 0 len=0`）；**先当环境，别当引擎缺陷**。
- 沙箱拦 `reg.exe`/`Add-Type`/bash 调 PS；PS 输出要 `Out-File` 落盘再 Read；长驻走 `run_in_background`；Agent 侧**无管理员权限**。
- ★★ **本机沙箱起不了 Electron**（`#209`）⇒ 验证走阶梯：纯逻辑抽 `desktop-lib.js` 单测 + Electron **桩**真跑 `main.js` + 真机自检。
- ★★ **源目录与数据目录是两套变量**（`#302`）：`YUEDU_BOOK_DIR` 缺省回落**语料目录**、不随 `YUEDU_DATA_DIR` 走 ⇒ 临时实例必须带全 `BOOK_DIR`/`CMS_DIR`/`DATA_DIR`/`KV_FILE`。
- ★★ 副本冒烟 finally **别 `rmSync` 删副本**（Windows 删数千文件可挂十几分钟）。

### 桌面端（`notes-desktop.md`，`#209`）
三层：`main.js`（系统能力）/ `desktop-lib.js`（纯逻辑可单测）/ `preload.js`（白名单桥 `window.yuedu`）；web 侧 `desktop.ts` 唯一出口，浏览器全降级。★ **Electron 真跑**：事件顺序 `before-quit` → 关窗 → `will-quit`（退出标记放错 ⇒ **退不掉**）；portable 每次解压随机 `%TEMP%` ⇒ 配置用 `userData/`。
- ★★ **重打包（`#299`）**：旧 `win-unpacked` 被 safe-delete 拦 ⇒ 用 `-c.directories.output=<新目录>` 绕行；**`app.asar` 会被 WorkBuddy 索引器锁住** ⇒ 打包完**立刻**挪出仓库；`YUEDU_RELEASE=1` = 发布模式（无源）；**exe 时间戳 ≠ 代码新鲜度**。

### docs
- ★ `#263`：`pnpm check:docs`（`scripts/docs-size.mjs`）口径 = **非空白字符**，live 容忍 **5000**；封存 logs 豁免（仅 **mtime 最新**那个适用 8000）；**确需拆分优于硬压**。⚠️ 超标主因 = `backlog.md` **表内长论证** ⇒ 交付行务必短。
- **logs 命名 = `agent-changelog-<日期>.md`**（用户 2026-10-04 拍板；同日加 `-2`/`-3`）；旧 `202609`~`202612` **保留不动**；**logs 只追加**。

## 索引
`docs/live/agent-notes.md` → 14 个 `notes-*.md` · `.workbuddy/memory/topics/` = 主题长文（`00` 铁律 / `10` 架构 / `20` RULE_PARSE / `30` 沙箱 / `40` 反爬 / `50` DOM / `60` 存储 / `80` 基线 / `90` 环境）。
技能：`legado-source-triage` · `yuedu-ui-probe` · `yuedu-batch-baseline` · `legado-entity-contract` · `numbered-backlog-workflow` · `pnpm-symlink-doctor` · `tool-echo-integrity`。
