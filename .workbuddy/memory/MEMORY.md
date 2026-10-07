# 项目长期笔记（速查 · 铁律 · 硬约束）

> 详版：`docs/live/agent-notes.md` → 14 个 `notes-*.md`；`backlog.md` = **编号唯一源**（可用号见表头）；`project-status.md` = 状态；`docs/README.md` = 阈值。
> ⚠️ **本文件必须短**（注入上限 **10 000 非空白字符**）：只留「结论 + 编号」，论证一律在 `notes-*` / `topics/` / `logs` / git 历史。

## 项目
插件式解析引擎（Legado 书源 / AppleCMS 影视 / RSS 订阅）；Electron 与 Web 自托管**共用一个 Fastify 服务**。
TS / Node ≥22 · Vue 3 · Fastify · pnpm。仓库 `F:\yuedu_PC`（本地 git，**无远端**）；参考源码 `F:\legado`（**不入库**）。

## 三条铁律
1. **不猜测、不虚构**：字段名/数量/默认值读源码逐条提取；第三方能力查文档；别把旧结论当事实。
2. **不做「源报错才修」**：先归因到**缺陷类别**、修对**整类**；判「站点侧」前必须引擎内复现。
3. **兜底必须留痕**：catch 兜底必须 `warnOnce`/可观测。

## ★ 交付纪律（详版 `docs/live/memory.md`）
- **改服务端**（`core`/`engine-*`/`apps/server`）：改码 → `sh apps/desktop/build-server.sh` → **临时实例冒烟** → **告知重启 3000**。本仓**无热更新**。
- ★ **只改前端**：`pnpm --filter @yuedu/web build` 重建 `apps/web/dist`、**不用重启 3000**（每请求 `readFileSync`）。⚠️ 曾**两度写反**。
- ★ `build-server.sh` **不碰 web dist**。例外：Electron 打包态 `YUEDU_WEB_DIST` 指 `resources/web-dist` 副本 ⇒ 重跑 `prepare-dist.mjs`。
- ⚠️ `vite.config.ts` 要 `host:true` · bash curl 本机端口要 `--noproxy '*'` · 改完 `.vue` **模板**必须 build · 改前端也要 `pnpm -r typecheck`。
- ⚠️ 沙箱拦**批量删除**（>50 文件）⇒ 重建 `apps/web/dist` / `prepare-dist.mjs` 前先 `mv` 旧目录出仓库。

## ★ 协作要点（全文 `notes-collab.md`）
- **编号唯一源 = `docs/live/backlog.md`**（`#141` 起；`#66`~`#140` 冻结；待拍板 `D` 号）⇒ 指定任务**报编号**。
- **不新建分支**（全在 `main`）；支线**完成即三步归档** + **写明回到主线的哪条编号**。
- ★ **每轮小步提交**；提交前 `git diff --numstat` 自检行尾；**提交信息里的验证数字必须先真跑过**。
- ★ **收尾同步五处**：`backlog.md` · `logs/agent-changelog-<日期>.md` · `project-status.md` · `.workbuddy/memory/YYYY-MM-DD.md` · 本文件。
- ★★ **3000 归用户实际使用**：冒烟/基线**一律临时实例**（换端口 + 独立 `YUEDU_DATA_DIR` + `YUEDU_KV_FILE` 副本）；**禁 `taskkill /F /IM node.exe`**。

## ★★ 高频坑速查

### 通用 / 工程
- ★★★ **同一判据写两处必然漂移**（`#247`/`#312`）⇒ 抽**唯一实现**（ruleBridge 三份曾漂移 ⇒ 现 `core/src/selector/rule-bridge.ts`）。★ **别自己发明判据**：上游「是不是书源」唯一判据 = `bookSourceUrl` 非空（`BookSourceImport.kt:122-126`）。
- ★★★ **`grep -c "^not ok"` 在 `pnpm -r test` 上恒为 0**（`#309`，pnpm 有前缀）⇒ 用 `grep -an "not ok"` 或读尾部 `# fail N`。
- ★★ **读中文别用 shell 文本工具**（`#263`）⇒ 一律 Read / node。★ **验 bundle 文案只认 `\uXXXX`**（esbuild 只转义**运行时串**、注释留原文 ⇒ 原文 grep 假 MISS）。★ 块注释写 `notes-xxx / x`（`*/` 提前结束）；★ 模板串源码注释**禁反引号**（8 次，有 `pnpm check:probes`）；★ 源码注释写 `</script>` 提前闭合 SFC（`#308`）。
- ★★ **禁用 `execFileSync`/`spawnSync`**（本机 EBUSY 输出全空）⇒ 异步 `spawn`。★ **别在仓库 `tmp/` 建 SQLite 库** ⇒ 卡死在 `migrate()`（无报错）⇒ 用 `os.tmpdir()`；★ Git Bash `/tmp` ≠ Windows ⇒ `cygpath -w`。
- `.bat` 括号块内 `%VAR%` 是**解析期展开** ⇒ 平铺 `label`+`goto`。★「typecheck 0 错」要**写明跑了哪几包**（`#264`）。★ **保留原行尾**（全 LF）⇒ 能用 Edit 别用脚本；判行尾正解 `git show HEAD:<f> | od -c`。
- ★★ **白名单转发字段**：`/api/run` 新字段必须显式加进解构 + Body 类型，否则**静默丢弃**（`#306` 三踩）。
- ★★ **写状态前先问「这份数据落在哪、会被谁覆盖」**：KV **300ms 防抖** ⇒ 进程被杀就丢；「配套标记」**绝不能挂 KV**（`#238`）。
- ★★ **判「功能没生效」先量「跑的是哪一份」**：没重启 ⇒ 旧 bundle 无新字段（`#239`）⇒ 判据是 `curl`。★ **「bundle 已重打」≠「含最新改动」**——源码可能后改 ⇒ 拿**本轮新符号** grep 产物（0 ⇒ 旧，`#318` 实证）。★ 服务端「假死」先看 `/api/diag` 的 `blocks`（`#194`）；文档与实际相反时**先信文档查为什么**（`#246`）。★ 冒烟挑源按 **raw 字段**（`raw.singleUrl===true`），别按名字猜（`24凹凸` 同名两源）。

### 数据 / 契约
- 类型放 `@yuedu/core/contract`；★ **运行时值也走深路径入口**（根入口带进 node 模块 ⇒ vite build 失败，`#266`）。
- **源唯一键 = `id` = `bookSourceUrl` 规范化**；`ShelfBook` **无** `lastRead`（是 `durChapterTime`）；**累加型 API 不能用于「恢复备份」**。源文件形态 = `{version, sources:[{id,kind,name,raw,state}], removed, states}`。
- 列表项作者在 **`payload.author`**（顶层恒空）。★ 本地书（`#202`）：`bookUrl` 前端算；**正文不落库**。
- ★★ **照抄上游字段前先核对**：`bgStr` ⇒ `bgImgPath` 三件套；8 位 ARGB vs 白名单 3/6 位 ⇒ 静默丢弃（`#249`）。★ 判「是不是我家的文件」把**所有形态列全**（`#206`）。★ **「字段数对不上」的失败先当真信号**（core 防空转断言故意拦，`#249`）。★★ **有兜底的函数不能反推判据**（`detectImportFormat()` 末尾 `return 'legado'`，`#312`）⇒ 断**可观测后果**（`rows`/`errors`）。
- ★★ **新引擎接入前核对前端 `detail` 传 payload 还是 id**（`#304`：RSS 传 `JSON.stringify(payload)` 当 feed URL ⇒ 点文章必失败）。
- ★★ **改上游求值入口先扫「谁在用」+「几条路径」**（`#309`/`#313`）：`jsonGetList` 只认数组但它同时是 `getElements` 底座；单改同步侧会与 **worker 路径**分岔。★★ **「L1 与 worker 一致地错」≠「对」**。

### 界面 / CSS（详版 `notes-conventions-ui.md`）
- ★★★ **「只有 X 不生效」⇒ 先查 X 的个体数据**（`#248`）；`v-if` 藏元素前问「是不是唯一出路」（`#247`）；**按钮「能点但不能用」也是缺陷**（`#298c`，`disabled` 算能力门控）。
- ★★ **门控只有一个实现**（`#310`）：前端 `source-gate.ts` · 服务端 `source-caps.ts`。语义：源禁用 ⇒ 全不可用；无规则 ⇒ 滑块自动禁用；**禁用搜索 ≠ 源管理页消失**；**RSS 无「发现」**。
- ★★★ 「绝对定位治重叠」只做一半 = 新 bug（`#250`）⇒ 正文预留等高 padding、两视图共用；同父级同 z-index 时 **DOM 靠后的画在上层**。
- ★★★ `background-image` 无独立 alpha ⇒ 图片独占一层 + `opacity`；上游 CSS 抄「整条链」；子节点透明**别用 `inherit`**。
- ★★ flex 靠右 ⇒ `margin` 写组件根元素（`#245`）；祖先只有 `max-height` ⇒ 高度不定（`#244`）；`column-*` 百分比静默失效 ⇒ JS 量一次写 inline（`#253`）。
- `border-style` 是四边简写；静态资源断言 `Content-Type`（`#249`）；「布局完成后再量」⇒ `nextTick`+双 rAF；浮层必须「量」（`#255`）；inline 样式清理与写入同函数。

### 引擎 / 净化 / RSS（详版 `notes-replace*.md`）
- ★★ **JSONPath 三条语义**（`#309`）：`getList`（非数组抛异常→空，`||` 不短路）· `getStringList`（非 List 走 `toString()`）· **`getObject`/`getElement`（`ctx.read` 原文，对象也算命中）**。`ruleBookInfo.init` 走 `getObject`（`BookInfo.kt:58-62`）。
- ★★★ **`getElement` 两种返回形态**（`AnalyzeRule.kt:384-414`）：`Json` → **原值**；`Css`/`XPath` → **整个列表**。旧实现「统一取 `[0]`」错两处。⚠️ 本仓 `RuleMode` 里 CSS 叫 **`'Default'`（无 `'Css'`）**；桥显式区分（`#313` `op:'object'` + `{kind:'nodes'|'value'}`）。★ 判空列表用 `size()` 不是 `.length`（`bridgeList([])` length 是 `undefined` ⇒ NaN）。
- ★★ **净化/替换 Java 语义**：绝不 `new RegExp(p,'g')` ⇒ `compileRuleRegex()`（ICU `\w` 含中文 ⇒ 整章吞字，`#252`）；`\b`/`\B` 同源（Android 基于 `\w`，`#259` 已修，**别改回去**；类内 `\b` 是退格）；`$N` 走 `expandJavaReplacement`（`$0`=整个匹配，`#257`）。JS 做不到超时中断 ⇒ 后果兜底（删 >50% 且 >200 字 ⇒ 不采用 + `warnOnce`）。
- ★★ **`@js:` 沙箱**：`with(Proxy)` 外套 IIFE（`#257`，别改「只认自有属性」）；bindings 只传 source/baseUrl/page/key/result —— 传 `java: env.javaExtra` 会**遮蔽**求值器 Proxy（`#211`②）。
- ★★★ **RSS `sortUrl` 是「分类表」**（`#307`）：每行 `分类名::url`、`&&`/换行分隔 ⇒ 整段当 URL 必 0 条（语料 174/330）；`@js:` 动态分类先跑脚本；全空回落 `sourceUrl`。发现页两步 = `home` 只回分类 ⇒ `category{filters:{explore:…}}`；★ `singleUrl=true` = 整源一篇文章 ⇒ `singleUrlOnly`（home 1 项**合成分类** + category **本地**合成 1 条 article）；`startHtml`/`shouldOverrideUrlLoading` 只影响渲染层 ⇒ **都没有「整源不支持」语义**（`#318` 废 `webViewOnly`，曾误杀 7 源）；正文三通路 = description → `ruleContent` → 抓 link 页。
- ★★★ **订阅源正文 = 完整 HTML**（`#308`）：`UnifiedContent.html`/`htmlBaseUrl`（与 `paragraphs` 互斥）· 前端 **`<iframe srcdoc>`**（`v-html` 不执行 `<script>`）+ `postMessage` 高度。取含 `<script>` 的 HTML 必须 `@all`（`@html` 分支会删 script/style）。
- ★★ **`getLoginInfoMap()` 是所有源公共能力**（`BaseSource.kt:257`）⇒ rss stub 缺它 ⇒ 脚本崩 ⇒ 分类退化（像「登录没生效」实为 `is not a function`）。★★ **Rhino 把 `java.util.Map` 桥成可 `["键"]` 对象**（`RhinoWrapFactory.kt:80-81`）⇒ L1 返 JS `Map` 方括号恒 `undefined` ⇒ 两路径分岔。★★ **源桩补全 bean「属性」不只方法**（`get variable()`，`#319`；corpus `source.variable` 6 处）。
- ★★ **「对整类生效」必做两件事**：① 真数据 A/B（判据含**方向**）；② 断言**对偶**。★ 功能面交付必须跑「真数据 × 真语料」（单测全绿抓不到 shadow 缺陷）。
- ★ GBK 源「搜索恒 0 条」= 引擎缺陷（`#197`）。基线关键词只用 `我的`；判「源真坏」只看硬证据（DNS/拒连/重置/证书/404·410）。★ 批量纪律（技能 `yuedu-batch-baseline`）：带宽 ≤45% · 跑前 `/api/diag?reset=1` · 禁并发 · 每段新实例 + 就绪门 · 换端口复核。
- ★ **能力位/字段清点机器化**：`pnpm check:caps`（上游主构造器 vs 本仓契约，对不上 exit 1）+ `docs/live/capability-inventory.md`（`#317` 起；首跑抓到 `#321` `concurrentRate` 缺失）。

### 探针（详版 `notes-probe*.md`，技能 `yuedu-ui-probe`）
- ★★★ `body{overflow:hidden}`（`#190`）⇒ 滚动归 `.omni-content`，`window.scrollBy` 恒 no-op ⇒ `scrollIntoView`。★ 验「能不能点」必须真 CDP 鼠标（`el.click()` 绕过命中测试 ⇒ 遮挡类全假通过）；合成 click 冒泡到 `document` 会收起浮层（`#297`）。
- ★★ 判 inline 残留读 `el.style.x`（getComputedStyle 假失败）；断言写语义；**探针禁并行**；`pageSrc` 只序列化被调函数 ⇒ 辅助函数内联。
- ★★★ 别用「假值」验真机制 ⇒ 让对象**真的**变化再断言；诊断数据别页面侧 `slice`（截掉最早那条 ⇒ 错误归因）；`sandbox` 无 `allow-same-origin` ⇒ 对照实验走 `postMessage`。
- ★★ CDP 连 **target 级 ws**、命令**不带 `sessionId`**；临时实例 `run_in_background` 起。store 缓存短路 ⇒ 先 `pinia._s.get(...).loadMeta(true)`；探针会改真数据 ⇒ 先拷副本 + 收尾 `git status -- data/sources`。详情页标题栏**没有**「样式」「更多」。
- ★ 真值轮询等落盘；「没发生」配**同时刻阳性对照**；验滚动/溢出**压小视口**；查「数据没到后端」：拦 `fetch` 或手动置位做决定性实验。

### 环境 / 桌面端（`notes-env.md` · `notes-desktop.md`）
- 本机**起不了子进程** ⇒ L1 `java.ajax` 恒空（**先当环境**别当缺陷）。沙箱拦 `reg.exe`/`Add-Type`；PS 输出 `Out-File` 落盘再 Read；长驻走 `run_in_background`；Agent 无管理员权限。
- ★★ 本机沙箱起不了 Electron（`#209`）⇒ 验证阶梯：纯逻辑抽 `desktop-lib.js` 单测 + 桩真跑 `main.js` + 真机自检 `scripts/probe-209-desktop.mjs`。
- ★★ **源目录与数据目录是两套变量**（`#302`）：临时实例必须带全 `BOOK_DIR`/`CMS_DIR`/`DATA_DIR`/`KV_FILE`，否则假 `SOURCE_NOT_FOUND`；副本冒烟 finally **别 `rmSync`**（Windows 删数千文件挂十几分钟）。
- ★ 桌面三层：`main.js` / `desktop-lib.js`（可单测）/ `preload.js`（白名单桥）；web 侧 `desktop.ts` 唯一出口。Electron 真跑：退出顺序 `before-quit`→关窗→`will-quit`；portable 配置用 `userData/`。重打包：`-c.directories.output=<新目录>` 绕 safe-delete；`app.asar` 会被索引器锁 ⇒ 打包完立刻挪走；**exe 时间戳 ≠ 代码新鲜度**。

### docs
- ★ `#263`：`pnpm check:docs` 口径 = **非空白字符**，live 容忍 **5000**；logs 豁免（仅 mtime 最新适用 **8000**）；**确需拆分优于硬压**。超标主因 = 表内长论证 ⇒ 交付行短、长结论进 `logs/`/`archive/`。★ logs 命名 = `agent-changelog-<日期>.md`（同日多批加 `-2`/`-3`；**只追加**）。

## 索引
`docs/live/agent-notes.md` → 14 个 `notes-*` · `.workbuddy/memory/topics/` = 主题长文（`00` 铁律 `10` 架构 `20` RULE_PARSE `30` 沙箱 `40` 反爬 `50` DOM `60` 存储 `80` 基线 `90` 环境）。
技能：`legado-source-triage` · `yuedu-ui-probe` · `yuedu-batch-baseline` · `legado-entity-contract` · `numbered-backlog-workflow` · `pnpm-symlink-doctor` · `tool-echo-integrity`。
