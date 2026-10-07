# 项目长期笔记（速查 · 铁律 · 硬约束）

> 详版：`docs/live/agent-notes.md` → 14 个 `notes-*.md`；`backlog.md` = **编号唯一源**（可用号见表头）；`project-status.md` = 状态；`docs/README.md` = 阈值。
> ⚠️ **本文件必须短**（注入上限 **10 000 非空白字符**）：只留「结论 + 编号」，论证一律在 `notes-*` / `logs` / git 历史。

## 项目
插件式解析引擎（Legado 书源 / AppleCMS 影视 / RSS 订阅）；Electron 与 Web 自托管**共用一个 Fastify 服务**。
TS / Node ≥22 · Vue 3 · Fastify · pnpm。仓库 `F:\yuedu_PC`（本地 git，**无远端**）；参考源码 `F:\legado`（**不入库**）。

## 三条铁律
1. **不猜测、不虚构**：字段名/数量/默认值读源码逐条提取；第三方能力查文档；别把旧结论当事实。
2. **不做「源报错才修」**：先归因到**缺陷类别**、修对**整类**；判「站点侧」前必须引擎内复现。
3. **兜底必须留痕**：catch 兜底必须 `warnOnce`/可观测。

## ★ 交付纪律（详版 `docs/live/memory.md`）
- **改服务端**（`core`/`engine-*`/`apps/server`）：改码 → `sh apps/desktop/build-server.sh` → **临时实例冒烟** → **告知重启 3000**。本仓**无热更新**。
- ★ **只改前端**：`pnpm --filter @yuedu/web build` 重建 `apps/web/dist`、**不用重启 3000**（`web-dist.ts:10-11` 每请求 `readFileSync`）。⚠️ 曾**两度写反**。
- ★ `build-server.sh` **不碰 web dist** ⇒ 前端改动不必重打 bundle。例外：**Electron 打包态** `YUEDU_WEB_DIST` 指 `resources/web-dist` **副本** ⇒ 重跑 `prepare-dist.mjs`。
- ⚠️ `vite.config.ts` 要 `host:true` · bash curl 本机端口要 `--noproxy '*'` · 改完 `.vue` **模板**必须 build · 改前端也要 `pnpm -r typecheck`。
- ⚠️ 沙箱拦**批量删除**（>50 文件）⇒ 重建 `apps/web/dist` / `prepare-dist.mjs` 前先 `mv` 旧目录出仓库。

## ★ 协作要点（全文 `notes-collab.md`）
- **编号唯一源 = `docs/live/backlog.md`**（`#141` 起；`#66`~`#140` 冻结；待拍板 `D` 号；**下一可用号见表头**）⇒ 指定任务**报编号**。
- **不新建分支**（全在 `main`）；用户 Add 的支线**完成即三步归档** + **写明回到主线的哪条编号**。
- ★ **每轮小步提交**；提交前 `git diff --numstat` 自检行尾未翻转；**提交信息里的验证数字必须先真跑过**。
- ★ **收尾同步五处**：`backlog.md`（含表头「下一个可用号」）· `logs/agent-changelog-<日期>.md` · `project-status.md` · `.workbuddy/memory/YYYY-MM-DD.md` · 本文件。
- ★★ **3000 归用户实际使用**：基线/护栏/批量/冒烟**一律临时实例**（换端口 + 独立 `YUEDU_DATA_DIR` + `YUEDU_KV_FILE` 副本）；**禁 `taskkill /F /IM node.exe`**。

## ★★ 高频坑速查

### 通用 / 工程
- ★★★ **同一判据写两处必然漂移**（`#247`/`#312`）⇒ 抽**唯一实现**；**重复实现也要收敛**（`ruleBridge`/`describeRuleNode` 曾在 core 桩 / engine-legado / engine-rss **三处各一份**且类型已漂移 ⇒ 现统一 `core/src/selector/rule-bridge.ts`）。★ 更**别自己发明判据**：上游「是不是书源」唯一判据 = `bookSourceUrl` 非空（`BookSourceImport.kt:122-126`），**没有**「还要有搜索侧规则」。
- ★★★ **`grep -c "^not ok"` 在 `pnpm -r test` 上恒为 0**（`#309`；pnpm 加 `packages/<pkg> test: ` 前缀）⇒ 用 `grep -an "not ok"` 或读尾部 `# fail N`。
- ★★ **读中文别用 shell 文本工具**（`#263`）⇒ 一律 Read（★ **验 bundle 文案只认 `\uXXXX`** —— esbuild 只转义**运行时串**、注释留原文 ⇒ 原文 grep 假 MISS）。★ 块注释里写 `notes-xxx / x`（`*/` 提前结束注释）；★ 模板串源码注释**禁反引号**（累计 8 次）⇒ 有 `pnpm check:probes`；★ 源码注释里写 `</script>` 会提前闭合 SFC（`#308`）。
- ★★ **禁用 `execFileSync`/`spawnSync`**：本机同步 spawn `EBUSY`、输出全空 ⇒ 用异步 `spawn`。★ **别在仓库 `tmp/` 或盘根建 SQLite 库** ⇒ 卡死在 `migrate()`（**无报错**）⇒ 用 `probeTmp()` / `os.tmpdir()`；★ **Git Bash 的 `/tmp` ≠ Windows 原生** ⇒ 传 node/python 前 `cygpath -w`。
- `.bat` 括号块内 `%VAR%` 是**解析期展开** ⇒ 用平铺 `label` + `goto`。★ 「**typecheck 0 错**」要**写明跑了哪几包**（`#264` 漏跑 core ⇒ `#265` 才暴露）。★ **保留原行尾**（docs / memory 全 LF）⇒ 能用 Edit 就别用脚本；⚠️ **别用 `grep -c $'\r'` 判行尾**（`$'\r'` 不展开 ⇒ 返回**行数**）⇒ 正解 `git show HEAD:<f> | od -c`。
- ★★ **白名单转发字段**：`/api/run` 只转发白名单 ⇒ 新字段**必须显式加进解构 + Body 类型**，否则**静默丢弃**；前端 `runAction` opts 同理（`#306` 第三次踩）。
- ★★ **写状态前先问「这份数据落在哪、会被谁覆盖」**：`hub.storage`（KV）**300ms 防抖** ⇒ 进程被杀就丢；「配套标记」的数据**绝不能挂 KV**（`#238`）。
- ★★ **判「功能没生效/源坏了」前先量「跑的是哪一份」**：没重启 ⇒ 旧 bundle 无新字段，前端 `?? 默认值` 把**全部**数据伪装成同一个值（`#239`）⇒ 判据是 `curl`。★ 服务端「假死/拒新连接」先看 `/api/diag` 的 `blocks`（= 事件循环同步阻塞，`#194`）；「文档承诺」与「实际行为」相反时**先信文档去查为什么**（`#246`）。

### 数据 / 契约
- 类型放 `@yuedu/core/contract`；★ **运行时值也走深路径入口**（根入口带进 node 模块 ⇒ vite build 失败，`#266`）。
- **源唯一键 = `id` = `bookSourceUrl` 规范化**；`ShelfBook` **无** `lastRead`（是 `durChapterTime`）；**累加型 API 不能用于「恢复备份」**。★ 源文件形态 = `{version, sources:[{id,kind,name,raw,state}], removed, states}`。
- 列表项作者在 **`payload.author`**（顶层恒空）⇒ 读 `utils/list-item.ts`。★ **本地书（`#202`）**：`bookUrl` 由**前端**算；**正文不落库**（只存定位）。
- ★★ **照抄上游格式/字段前先核对**：上游「同槽按类型复用」的字段搬到 Web 通常要**拆开**（`bgStr` ⇒ `bgImgPath` 三件套）；校验正则认不认（`#249`：8 位 ARGB vs 白名单 3/6 位 ⇒ 静默丢弃）。★ **判「这是不是我家的文件」要把所有实际形态列全**（`#206`）。
- ★ **「字段数对不上」的测试失败先当它是真信号**（`#249`：core 防空转断言**故意**拦未登记字段）。★ **有兜底的函数不能用来反推判据**（`#312`：`detectImportFormat()` 末尾 `return 'legado'`）⇒ 防空转断言必须落在**可观测后果**（`rows`/`errors`）上。
- ★★ **新引擎接入前先核对前端 `detail` 传的是 payload 还是 id**（`#304`：RSS 把 `JSON.stringify(payload)` 当 feed URL ⇒ **点文章必失败**）。
- ★★ **改上游求值入口先扫「谁在用这套 API」+「有几条执行路径」**（`#309`/`#313`）：`jsonGetList` 收紧成「只认数组」是对的，但它**同时**是 `getElements` 底座 ⇒ 打断了 `ruleBookInfo.init`（应为 `getObject`）；单改同步侧会与 **worker 路径**分岔 ⇒ 单边改对 = 造新缺陷。★★ **「L1 与 worker 一致地错」≠「对」**。

### 界面 / CSS
- ★★★ **「只有 X 不生效」⇒ 先查 X 的个体数据，别怀疑共用代码路径**（`#248`）；**用 `v-if` 藏元素前先问「出问题时它是不是唯一出路」**（`#247`）。★★ **按钮「能点但不能用」也是缺陷**（`#298c`）⇒ `disabled` 算进**能力门控**。
- ★★ **门控（启用 / 发现 / 搜索 / 能力位）必须只有一个实现**（`#310`）：前端 `apps/web/src/utils/source-gate.ts`，服务端 `apps/server/src/source-caps.ts`（按**引擎同表达式**算 `hasSearch`/`hasExplore`）。语义：源禁用 ⇒ 全不可用**且不可改设置**；无规则 ⇒ 滑块**自动禁用态**；**禁用搜索 ≠ 从源管理页消失**（「更多」仍给 🔍）；**RSS 无「发现」**。★ 服务端能力位**别把 legado 写法串到 rss**（对偶已锁）。
- ★★★ **「绝对定位治重叠」只做一半 = 新 bug**（`#250`）⇒ 必须同时给正文预留等高 padding、**两种视图模式共用同一份**；★ padding 造不出「固定不动的屏幕区域」；★ **同父级同 `z-index` 时 DOM 靠后的画在上层**。
- ★★★ **`background-image` 没有独立 alpha** ⇒ 「只淡背景图」必须**图片独占一层** + 该层 `opacity`；取色函数别偷偷混 alpha。★ **背景/主题改动顺着「兄弟关系」找挂载点**；**上游 CSS 抄「整条链」**（子节点**自身无 background** 才让图透上来）；⚠️ 让子节点透明**别用 `inherit`**。
- ★★ **flex 里让某组件靠右，`margin` 写在它的根元素上**（`#245`）；**要「确定高度」的容器先查祖先是不是也只有 `max-height`**（`#244`）；**`column-width`/`column-gap` 用百分比 = 静默失效** ⇒ 数值**只由 JS 量一次写 inline**、切模式 `removeProperty`。
- **CSS `border-style` 是四边简写** ⇒ 只声明一边的 `*-width` 会让其余三边（≈3px）一起显形；★ 静态资源要断言 `Content-Type`，不能只断言 200（`#249`）；★ **「布局完成后再量」⇒ `nextTick` + 双 rAF**；浮层朝向与位置必须「**量**」（`#255`）；**inline 样式清理不能放调用方分支**（写与清同函数）。

### 引擎 / 净化 / RSS（详版 `notes-replace*.md` / `notes-conventions-*.md`）
- ★★ **JSONPath 三条语义、别合成一条**（`#309`）：`getList`(`ctx.read<List>`，**非数组抛异常 → 空**，`||` 不短路继续试) · `getStringList`(非 List 走 `toString()`) · **`getObject`/`getElement`(`ctx.read` 原文，对象也算命中)**。`ruleBookInfo.init` 走 `getObject`（`BookInfo.kt:58-62`）。
- ★★★ **上游 `getElement` 有「两种」返回形态**（`AnalyzeRule.kt:384-414`）：`Json` → **原值**（对象/标量/数组都命中）；`Css`/`XPath` → **整个列表**。本仓旧实现「统一取 `[0]`」**错两处**。⚠️ 本仓 `RuleMode` 里 CSS 写作 **`'Default'`（无 `'Css'`）**、别照上游 `Mode.Css` 猜；两形态在 JSON 里会重合 ⇒ 桥必须**显式**区分（`#313` 用 `op:'object'` + `{kind:'nodes'|'value'}`）。★ **判「列表是不是空的」用 `size()` 不是 `.length`**（`#313`：`bridgeList([])` 的 `length` 是 **`undefined`** ⇒ `NaN` 假失败）。
- ★★ **净化/替换的 Java 语义**：净化绝不能 `new RegExp(p,'g')` ⇒ 走 `compileRuleRegex()`（ICU 的 `\w` **含中文** ⇒ 反向命中、整章吞字，`#252`）；`\b`/`\B` 同源坑（Android `\b` 基于 `\w`，`#259` 已修，⚠️ **别按「Java SE 默认 ASCII」改回去**；类内 `\b` 是退格符）；替换串 `$N` 走 `expandJavaReplacement`（`$0`=整个匹配 · 未参与分组拼 `null`，`#257`）。★ 上游能「超时中断」JS 做不到 ⇒ 改用**后果兜底**（单条删 >50% 且 >200 字 ⇒ 不采用 + `warnOnce`）。
- ★★ **`@js:` 沙箱**：必须 `with(Proxy)` 外套一层 IIFE（`#257`，⚠️ **别**改成「只认自有属性」）；bindings **只传 source/baseUrl/page/key/result** —— 传 `java: env.javaExtra` 会**遮蔽**求值器的 java Proxy（`#211`②）。
- ★★★ **RSS `sortUrl` 是「分类表」而非单 feed**（`#307`）：每行 `分类名::url`、`&&`/换行分隔 ⇒ **整段当 URL 必 0 条**（语料 174/330）；`@js:`/`<js>` 动态分类先跑脚本；全空才回落 `sourceUrl`。「发现页」两步 = `home` 只回分类 ⇒ 再打 `category{filters:{explore:…}}`；★ `singleUrl=true` 且无 `ruleArticles` ⇒ 真形态是网页（webView）**不是坏 feed** ⇒ 判 `webViewOnly`+UNSUPPORTED（别报「非标准 RSS2.0」假诊断）；正文三通路 = 内嵌 description → `ruleContent` → 抓 link 页。
- ★★★ **订阅源正文 = 完整 HTML**（`#308`；上游 `clHtml` → `loadDataWithBaseURL`，**本就交给 WebView 执行**）：`UnifiedContent.html`/`htmlBaseUrl`（与 `paragraphs` 互斥）· 引擎下发原文 + `injectSourceStyle` · 前端 **`<iframe srcdoc>`**（★ `v-html` **不执行** `<script>`）+ `postMessage` 回报高度。⚠️ 取含 `<script>` 的 HTML **必须 `@all`**（上游 `@html` 分支会**主动删** script/style）。
- ★★ **源脚本的 `getLoginInfoMap()` 是所有源的公共能力**（上游 `BaseSource.kt:257`，BookSource/RssSource/HttpTTS 都有）⇒ 脚本第一行就用它；本仓 rss stub 缺该方法 ⇒ **整个脚本崩 ⇒ 分类退化**（症状像「登录没生效」，实为 `is not a function`）。★★ **上游 Rhino 把 `java.util.Map` 桥成可用 `["键"]` 的对象**（`RhinoWrapFactory.kt:80-81`）⇒ 本仓 L1 返 JS `Map`（方括号恒 `undefined`）、worker 返摊平对象 ⇒ **两路径又分岔**。
- ★★ **「对整类生效」必做两件事**：① 真数据 A/B（判据含**方向**）；② 断言**对偶**（相反结论且**不落同一位置**）。★ **功能面交付必须有一跑「真数据 × 真语料」**（单测/typecheck 全绿都抓不到 shadow 缺陷）。
- ★ **高亮样式（`#256`/`#258`）≠ 全局下划线**（**互不读写**、旧线型**必须兼容解析**）：删除线走 `background-image` · 带子类形状只用 `linear-gradient`（留空 `background-color`）· `emphasis` 与下划线互斥 · `box` 用 `box-decoration-break: clone`。
- ★ GBK/GB2312 源「搜索恒 0 条」= **引擎缺陷**（`#197`）。★ 基线关键词只用 `我的`；判「源真坏了」只看硬证据（DNS/拒连/重置/证书/404·410）。★ 批量纪律（技能 `yuedu-batch-baseline`）：带宽 ≤45% · 静默后台 · 跑前 `/api/diag?reset=1` · 禁并发 · 每段新实例 + 就绪门 + 心跳 30s + 停滞看门狗 300s · **换端口复核**。

### 探针（详版 `notes-probe.md` / `notes-probe-ui.md`，技能 `yuedu-ui-probe`）
- ★★★ `body{overflow:hidden}`（`#190`）⇒ 滚动全归 `.omni-content`，**`window.scrollBy` 恒 no-op** ⇒ 滚进视口用 `el.scrollIntoView({block:'center'})`。★ **验「能不能点」必须真 CDP 鼠标**（`el.click()` 绕过命中测试 ⇒ 遮挡类 bug **全假通过**）；★ 合成 click 冒泡到 `document` 会立刻收起浮层（`#297`）。
- ★★ **判 inline 残留读 `el.style.x`**（`getComputedStyle` **必然假失败**）；**断言写语义、别拿「我拼的字符串」当 expected**（会被规范化）；**探针禁并行**（互抢 CPU ⇒ 另一个输出为空）；`pageSrc` **只序列化被调的那一个函数** ⇒ 辅助函数/常量必须内联。
- ★★★ **别用「假值」验真机制**（`#308`）⇒ 让被验对象**真的**变化再断言（如加 1500px 占位）；**诊断数据别在页面侧 `slice`**（会**恰好截掉最早那条** ⇒ 错误归因，宁全量）；★ `sandbox` 无 `allow-same-origin` ⇒ iframe 是 opaque origin ⇒ 对照实验只能走 `postMessage`。
- ★★ CDP 连 **target 级 ws**（`/json/new?about:blank` 的 debuggerUrl）、命令**不带 `sessionId`**（带了报 `'Page.enable' wasn't found`）；临时实例必须 `run_in_background` 起。★ store 缓存短路（`#297`）⇒ 先 `pinia._s.get('sources').loadMeta(true)`（放导航之后）、连验多件事要**重开对话框**；★ 探针会改真数据 ⇒ 先拷源目录副本 + 收尾 `git status --porcelain -- data/sources`；⚠️ 详情页标题栏**没有**「样式」「更多」。
- ★ 真值要轮询等落盘；「什么都没发生」必须配**同时刻阳性对照**；★ 验滚动/溢出要**把视口压小**；★ 排查「数据没传到后端」两招：① 拦 `window.fetch` 记请求体；② 手动置位 + 调函数做**决定性实验**。

### 环境 / 桌面端（`notes-env.md` · `notes-desktop.md`）
- 本机**起不了子进程** ⇒ L1 `java.ajax` 恒空（判据 `[ajax:L1] ← 0 len=0`）；**先当环境，别当引擎缺陷**。★ 沙箱拦 `reg.exe`/`Add-Type`/bash 调 PS；PS 输出要 `Out-File` 落盘再 Read；长驻走 `run_in_background`；Agent 侧**无管理员权限**。
- ★★ **本机沙箱起不了 Electron**（`#209`）⇒ 验证走阶梯：纯逻辑抽 `desktop-lib.js` 单测 + Electron **桩**真跑 `main.js` + 真机自检 `scripts/probe-209-desktop.mjs`。
- ★★ **源目录与数据目录是两套变量**（`#302`）：`YUEDU_BOOK_DIR` 缺省回落**语料目录**、不随 `YUEDU_DATA_DIR` 走 ⇒ 临时实例必须带全 `BOOK_DIR`/`CMS_DIR`/`DATA_DIR`/`KV_FILE`，否则假 `SOURCE_NOT_FOUND`。★ 副本冒烟 finally **别 `rmSync` 删副本**（Windows 删数千文件可挂十几分钟）。
- ★ 桌面端三层：`main.js`（系统能力）/ `desktop-lib.js`（纯逻辑可单测）/ `preload.js`（白名单桥 `window.yuedu`）；web 侧 `desktop.ts` 唯一出口，浏览器全降级。★ **Electron 真跑**：事件顺序 `before-quit` → 关窗 → `will-quit`（退出标记放错 ⇒ **退不掉**）；portable 每次解压随机 `%TEMP%` ⇒ 配置用 `userData/`。★★ **重打包（`#299`）**：旧 `win-unpacked` 被 safe-delete 拦 ⇒ 用 `-c.directories.output=<新目录>` 绕行；**`app.asar` 会被 WorkBuddy 索引器锁住** ⇒ 打包完**立刻**挪出仓库；`YUEDU_RELEASE=1` = 发布模式（无源）；**exe 时间戳 ≠ 代码新鲜度**。

### docs
- ★ `#263`：`pnpm check:docs` 口径 = **非空白字符**，live 容忍 **5000**；封存 logs 豁免（仅 **mtime 最新**那个适用 8000）；**确需拆分优于硬压**。⚠️ 超标主因 = `backlog.md` **表内长论证** ⇒ 交付行务必短、**长结论归档到 `archive/`**。★ **logs 命名 = `agent-changelog-<日期>.md`**（用户 10-04 拍板；同日多批加 `-2`/`-3`；旧 `202609`~`202612` 保留不动；**只追加**）。

## 索引
`docs/live/agent-notes.md` → 14 个 `notes-*` · `.workbuddy/memory/topics/` = 主题长文（`00` 铁律 `10` 架构 `20` RULE_PARSE `30` 沙箱 `40` 反爬 `50` DOM `60` 存储 `80` 基线 `90` 环境）。
技能：`legado-source-triage` · `yuedu-ui-probe` · `yuedu-batch-baseline` · `legado-entity-contract` · `numbered-backlog-workflow` · `pnpm-symlink-doctor` · `tool-echo-integrity`。
