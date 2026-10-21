# 2026-10-21（`#553` 源桩收敛：`makeSourceStub` 提到 core，探针与引擎同一份）

> `#551` 交付时留下的一笔账：试跑探针的 `source` 只给了**字段快照 + 自补 `getKey`**，
> 而真桩（含 `getVariable` / `get/put` / `getLoginInfoMap` / `getHeaderMap` / `hasLogin`）
> 长在 `engine-legado/src/engine.ts` 里、**未导出** ⇒ 两份实现，必然漂移。
> 这一刀把真桩提到 core，探针改吃同一份。

## 1. 症状 → 真因

**症状**：`#551` 端到端实测时，`@js: source.getKey()` 在探针里**静默返回空串**
（`typeof source.getKey === 'function'`，值却是 `''`），只能临时在服务端补 `getKey`。

**真因**：`selector/analyze.ts` 的 `entityStub` 对**取不到的方法**会回落成
「调用返回 `''`」的可下钻空桩 —— 于是「桩里没有这个方法」和「方法返回空」**长得一模一样**。
探针给的是纯字段快照 ⇒ 所有方法都落到这条回落路径。

> ★ 本轮实测到一条更狠的：**没有 source 绑定**时 `typeof source.getKey` **也是 `'function'`**
> （同样的可下钻空桩）。所以「用 `typeof` 判断桩在不在」必然判错 —— 这正是 `#551` 那个 bug
> 当初没被检查抓到、只能靠端到端撞出来的原因。已写成回归锁（`source-stub-553.test.ts` ④）。

## 2. 交付

| 件 | 落点 | 说明 |
|-|-|-|
| 源桩唯一实现 | `packages/core/src/source-stub.ts`（新） | `makeSourceStub` / `SourceStubOpts` / `SOURCE_KV_SLOT` / `readSourceKv` / `sourceKvGet` / `sourceKvPut` |
| 最小上下文 | `contract/engine.ts` 的 `SourceStubCtx` | 只含 `variables` / `loginInfo` / `cookies`；`EngineContext` 结构性满足 |
| 引擎 | `engine-legado/src/engine.ts` | 删掉本地 141 行（桩 + kv 三个函数），改 `import { makeSourceStub, SOURCE_KV_SLOT } from '@yuedu/core'`；唯一带 header 的调用点改成 `{ sourceHeaders, onPutConcurrent }` |
| 探针 | `core/diag/probe.ts` | `source` 语义改为**原始 JSON**（未桩化），内部 `makeSourceStub` 建桩；`sourceFields` 用 `cloneableFieldsOf(stub)`，与引擎同形 |
| 服务端 | `apps/server/src/index.ts` | 删掉 `probeSourceOf`（21 行半套桩），直接把 `raw` 交给探针 |
| 澄清 | `selector/js.ts` 的 `defaultSourceStub` | 加注：那是「**根本没有源**」的兜底，**不是**第二份桩；加方法要改 `source-stub.ts` |
| 回归锁 | `core/src/__tests__/source-stub-553.test.ts`（新） | 16 例，四类（桩面 / 副作用隔离 / 探针端到端 / 反例） |

**顺带收益**：登录信息族（`makeSourceLoginStub` 及其 3 个内部函数）参数类型也放宽到
`SourceStubCtx` —— 它们本来只用 variables/loginInfo，之前跟着 `EngineContext` 一起被绑死。

## 3. 三个设计点（写在文件头，改之前先读）

**① 参数是 `SourceStubCtx`，不是 `EngineContext`。**
探针没有 `http` / `sandbox` / `trace`。若签名要完整上下文，探针只能 `as unknown as` 硬塞 ——
之后谁在桩里用 `ctx.http`，在探针里就是静默 `undefined`（「假装有」的典型形态）。
给最小接口 ⇒ 缺什么编译期就报什么。

**② `putConcurrent` 的落点必须注入，不能写死。**
引擎语义 = `updateConcurrentRate(getKey(), v)`（真改本进程限频表）；但**试跑不该改限频**
——验证一条字段规则不是「运行期调参」。默认 no-op，脚本仍拿到 `true`（与真跑同形），
副作用隔离在探针之外。已用 `concurrentRateState()` 锁住（默认不写、注入后才写）。

**③ `getHeaderMap()` 缺省 `{}`，是诚实边界。**
引擎注入「源 header 规则 ⊕ 登录头」；探针没有请求上下文。依赖签名头的脚本，
试跑结果可能与真跑不同 —— 已写进路由注释与设计文档的边界表。

## 4. 实测（临时 `PORT=3101` + 独立 `YUEDU_DATA_DIR`，真实源 `7296`＝🌸爱丽丝书屋）

| 探针表达式 | 结果 |
|-|-|
| `source.getKey()` / `source.key` | `https://xn--vcsx64d.alicesw12.xyz/` ✓ |
| `String(source.getVariable())` / `source.variable` | `''` ✓（空串，不是 `'{}'` —— `#148` 的判据） |
| `(source.put('k','v-553'), source.get('k'))` | **`'v-553'`** ★ 收敛前只能得到 `''`（write 落在空桩里） |
| `source.get('nope')` | `''` + `EMPTY_CONTENT`（可见，不静默） |
| `JSON.stringify(source.getHeaderMap())` | `{}` |
| `JSON.stringify(source.getLoginInfoMap())` | `{}` |
| `source.getComment()` | `国内发布页：https://www.asw2.cc/` ✓ |
| `String(source.hasLogin())` | `true` ✓ |
| `String(source.putConcurrent("2/1000"))` | `true`，且限频表未改 ✓ |
| `source.bookSourceName` | `🌸爱丽丝书屋(免翻)` ✓ |

**回归**：core **818/818**（802 + 16）· engine-legado **232/232** · server 151（150 过，
1 = `#554` 既有抖动）· `tsc` 三包干净 · `server-bundle.mjs` 重建 ✓。
本轮无前端改动 ⇒ 不重跑 web build。

## 5. 诚实边界

| 项 | 现状 |
|-|-|
| worker 侧重建的 `source` | **仍是另一份**（`__yueduPrepareBindings` 按 `SOURCE_FIELDS_KEY` 重建 + 方法经 RPC 回流）。这是**跨线程不可克隆**的物理限制，不是重复实现 —— 方法面须与宿主桩同步，暂无自动校验 |
| `defaultSourceStub` | 「无源绑定」兜底形态，非第二份桩（已加注） |
| 探针的 `getHeaderMap()` | `{}`（见设计点 ③） |
| 探针的限频副作用 | 不写（设计点 ②），脚本返回值一致 |

## 6. 留账

- **`#554`**：`login-window.test.ts` 抖动（本轮全量又一次失败、单独跑通过，与 `#553` 无关）。
- 下一个可用号：**`#555`**。

---

## 7. 文档：源医生使用说明（`notes-doctor.md`，无编号）

**起因**：用户问「源医生怎么工作的、怎么在源管理和规则工坊接入、有没有使用说明」——
`#550`~`#553` 只交付了功能，**面向使用者的说明一直是缺的**（设计与判据在
`ref/doctor-editor-assist-2026-10-20.md`，但那是给写代码的人看的）。

**产出**：`docs/live/notes-doctor.md`（4709 非空白字符）· `docs/README.md` 索引 +1 行 ·
`backlog.md` §8 一条指针（明确「`#550`~`#553` 全部已落地，无后续编号」）。

**内容骨架**（按用户的三问组织，不是按代码模块）：
1. 判/验/报三步表 + 六件事 A~F 对照「用户能看到什么」；
2. 三条链路：判据只有一份（lint 11 条同供 CLI/接口/巡检）· 验用引擎同一份 `AnalyzeRule` 与同一份源桩 ·
   报只报变化（首轮建基线 · 按缺陷码差分 · 只 error · fixed 也给正反馈 · `since` 游标去重）；
3. 源管理：`?doctor=1` 只列异常源（显示层过滤，不动 store 口径），编辑跳工坊；
4. 规则工坊：三色点含义 + 11 条码归到红/黄/蓝 · 「修复」是字节级补丁需人工点「保存」·
   试跑物料两步（取页/粘贴）· 0 命中自动接候选「采用」· 纯 JS 规则 `hitCount=null` · 诊断卡 10 码；
5. 三个真实剧本（搜索无结果 / 详情崩目录 0 章 / 突然变异常）；
6. 开关·接口·文件一览；7. 边界与常见误解（含 worker 侧 `source` 是另一份、`L010` 不是坏）。

**实测取数**（写文档时不靠记忆，直接打接口）：`GET /api/doctor/patrol` ⇒
`at` 有值 · `runs=1` · `fresh=true` · `sources=715` · `counts={error:68,warn:18,info:65}` ·
`issues=35` 源 · `ms=736` · `delta.baseline=false` 且 `persisted` 35 个 · `toast=null`（无变化不播报）·
基线 `data/doctor-patrol.json` 8141 字节已在盘上 ⇒ **巡检确实在跑，且已从基线差分过一轮**。

**护栏**：`pnpm check:docs` 156 个 md **0 超标**（原 155 + 新 1）。

---

## 8. 文档：主线口径纠偏（用户指出「主线早已调整，你为什么还在看 10-06」）

**症状**：我汇报主线进度时说「Phase 0~8 全部交付（10-06）」——10-06 是**三周前**的事。
用户 10-18 已拍板换轨到 `docs/ref/roadmap-2026-10-18.md`（A 流畅 / B 省心 / C 丰富 / D AI 旁路，阶段 P0~P4）。

**真因不在记性，在文档结构**（三层叠加，任何人都会踩）：
1. 新路线图落在 `docs/ref/`，而 `README.md` 把 `ref/` 定义为「静态参考区 · 原始 JSON / 长脚本 / 只读」，
   且 `ref/` 索引只列了 3 份老文档 —— **roadmap 与 direction-eval 都不在索引里**，等于没有入口。
2. `live/` 三件套（`backlog.md` §1/§2、`project-status.md` 摘要+核心目标+里程碑、`dev-plan.md`
   「当前正在执行」）的主线章节**从 10-06 起一个字没改**，仍在说「主线 Phase 1~8」。
3. `roadmap-2026-10-18.md` 自己的文件头写着「本文是**规划**；代码未动。路线 P0~P4 **待拍板**」——
   实际已执行三周（P0/P1/P2 全交付），却在自我降级成「草案」。
⇒ 结论：`handover` 必读清单按 README 走，读到的「主线」必然是 Phase 1~8。**误读是文档让人误读的**。

**改法（6 处，只改口径与指针，不动历史结论）**：
| 文件 | 改什么 |
|---|---|
| `ref/roadmap-2026-10-18.md` | 文件头声明：**本文 = 当前主线唯一路线图**（已拍板执行中）；进度不在本文维护（防第二份真相源） |
| `live/backlog.md` | **§1 重写**为「当前主线」状态表（A/B/C/D × P0~P4 + 编号 + 状态）；§2 标题改「历史阶段 · Phase 1→8（已交付，非当前主线）」；§8 加注「本节是流水，不是主线定义」 |
| `live/project-status.md` | 摘要 + §当前核心目标① + §关键里程碑：当前主线 P0~P2 一行、Phase 0~8 改标「历史阶段」 |
| `live/dev-plan.md` | 「当前正在执行」由 `#211→#212→#217→#228`（早已完成）改为指向路线图 + 待排编号；摘要同步 |
| `live/agent-handover.md` | 必读清单 + 自检项：**能说出主线是 P0~P4，不是 Phase 1~8** |
| `README.md` | `ref/` 区补 roadmap（★★ 当前主线）/ direction-eval / 源医生设计 三行；`porting-roadmap` 与 `backlog` 两行标注历史/主线归属 |

**顺带核准的阶段状态**（写进 §1 表，均有归档或日志支撑）：
P0 ✅（`#499` 埋点 · `#500`/`#501`/`#503` L1 worker 化）· P1 ✅（`#505`/`#506` 反检测 · `#514` context ·
`#515` 凭证，`#525` 改默认待评估）· P2 ✅（a `#522` · b `#523` · c `#542` + 六件事 `#550`~`#553`；**d 不做**）·
**P3 ◐ 仅 `#465`**（per-site CSS/JS 注入 · 阅读模式 · 3 样板站判据均未立项）· **P4 ⬜ 未开工**。

**防复发一条**：主线定义源**唯一** = `ref/roadmap-2026-10-18.md`；`backlog` §1 只放状态表不放论证。
下次再有人问「主线到哪」，先读那份，再读 §1 —— 别从 `project-status` 的里程碑表往下推。

**护栏**：`pnpm check:docs` 156 个 md **0 超标**；`git diff` 38 增 / 13 删（无行尾噪声）。

---

## 9. 事故恢复：tmp/ 里 10-08 前的脚本被误删（用户按清理清单执行后反问）

**症状**：用户说「把 10-08 以前的都删掉了」——而 `CLEANUP-2026-10-21.md` 里 A 级只让删 `tmp/` 的**一次性产物**，
并明确「脚本（`*.mjs`/`*.mts`/`*.py`/`*.sh`）保留」。实际连脚本一起删了，问「有影响吗，能找回吗」。

**先定性：有没有影响？**
- **功能面零影响**：无任何代码 `import` tmp/，`package.json` 里没有 tmp 脚本，服务端/测试/typecheck 都不碰它。
- **受影响的是「可复现性」**：`skills/` 与 `docs/live`、`docs/ref` 里把 tmp 脚本当**标准工具**引用
  （`probe-chain.mts` 10 处、`diag-sources.mjs` 4 处、`scan-br-attr-case.mjs`、`scan-js-brace.mjs` 等）。
- **回收站无货**：`F:/$RECYCLE.BIN` 里 `yuedu_PC\tmp` 命中 **0 条** ⇒ 是永久删除（`Remove-Item`/`rm` 不入回收站）。

**恢复手段与结果**：
- 关键事实：`.gitignore` 第 73~77 行专门给 tmp 开了三条例外 —— `tmp/*` 忽略，但 `!tmp/*.mjs` `!tmp/*.mts` `!tmp/*.py`
  ⇒ **脚本一直是入库的**。`git status` 显示 tmp 下 **239 个 `D`**（114 `.mjs` + 102 `.mts` + 17 `.py` + 3 `.md` + 2 `.log` + 1 `.json`）。
- `git restore -- tmp/` ⇒ 239 个全部回来，`git status -- tmp/` 中 `D` 归零，`.mjs/.mts` 由 78 → **288**。
- **永久丢失 ~128 个未入库脚本**（`.js`/`.cjs`/`.sh` 不在三条例外内；另有些 `.mjs` 从未 commit）。
  逐个核对引用后，**只有 2 个仍在被当前文档/skill 引用**：
  `tmp/scan-br-attr-case.mjs`（skill 0d3）· `tmp/scan-js-brace.mjs`（`notes-387-rss-login.md` §5）。

**重建这 2 个（并诚实标注口径差异，不伪造等价）**：
- `scan-br-attr-case.mjs`：485 源 ✓、值需 trim 1 处 ✓；但全量口径 **971 处 / 大写 17 处·7 源** vs 原记录 834 / 11 处·7 源
  ⇒ 比例 1.75% vs 1.3%，**「语料可观测面极小、不值得动手」的结论不变**。
- `scan-js-brace.mjs`：**复现不出** 183/109。现版给两个口径：纯 JS 段 81 处/39 源、整条规则 119 处/60 源
  ⇒ 文件头与 `notes-387` 均写明「183/109 为 09-28 原版记录，口径不可考，勿拿新数字推比例」。
- 教训写进 skill：**重建脚本 ≠ 原脚本**，数字对不上先怀疑口径，别改文档去迁就脚本。

**防复发建议（未擅自改）**：`.gitignore` 的 tmp 例外只覆盖 `.mjs/.mts/.py`，`.sh`/`.cjs`/`.js` 仍会被静默删除且不可恢复；
清理清单里「脚本保留」这条也应从「按扩展名说」改成「先 `git status -- tmp/` 看有没有 `D`」。

**护栏**：`pnpm check:docs` 156 个 md 0 超标；`skills`/`docs/live`/`docs/ref` 引用的 tmp 脚本 **缺失 = 0**。

---

## 10. 用户拍板的两条防复发措施（`.gitignore` 通用化 + 收尾清理工具）

### 10.1 `.gitignore`：`.tmp-diag*/` → 通用 `.tmp-*`

- 改前只有 `.tmp-diag*/` 一条，实际有 `.tmp-332-*`、`.tmp-472`、`.tmp-r3`、`.tmp-dbg8.mts`、
  `.tmp-data-backup/` 等一堆形态 ⇒ `git status` 长期被 14 行 `?? .tmp-*/` 污染（91 行 → 79 行，`.tmp-*` 匹配归 0）。
- 用一条 `.tmp-*`（无前导 `/`，任意层级生效，文件与目录都盖）替换；`git check-ignore` 验证
  `packages/core/.tmp-dbg8.mts`、`.tmp-data-backup` 均命中第 92 行。
- 顺带清掉历史脏数据：`packages/core/.tmp-332-*/probe.mts` **7 个文件曾被误提交**（382 B 的一次性探针副本），
  `git rm --cached` 取消跟踪、磁盘保留 ⇒ 现在才真正「忽略得住」。

### 10.2 `pnpm clean:probes`：当轮 probe 现场收尾

- 新增 `scripts/clean-tmp-probes.mjs`（≈150 行）+ `package.json` 一条 `clean:probes`。
- **默认 dry-run**，`--force` 才真删；`--days N` 只清 N 天前（参数可直接透传，实测 `pnpm clean:probes --days 99` 生效）。
- 安全边界（这次误删的教训直接写进判据）：**只删目录**（名匹配 `^probe-?\d+`，如 `probe352` / `probe-451-xxxx`）
  和 `probe-*.log`；`tmp/probe-chain.mts`、`tmp/probe-header.mts` 这类**文件永不删** —— 它们名字同样以 `probe-` 开头，
  靠「只处理目录」区分。不跟随符号链接，不越出 `tmp/`。
- 实测：目录已被用户清过一轮，仍扫出 `probe352`（**30.1 MB / 294 文件**）+ `probe-551-server.log` ⇒ 删 2/2，
  释放 30.1 MB；再跑一次输出「干净」。
- 接进两个 skill 的收尾位：`yuedu-batch-baseline` 新增 §9（并在 §8 验收清单加一条「收尾已清」）、
  `yuedu-ui-probe` 新增 §6。两处都写明「别 `rm -rf tmp/*`」。

### 10.3 顺手补的：73 个未入库脚本入 git

- 用户问「128 个找不回的脚本还需不需要」。查下来 `tmp/` 还躺着 **73 个 10-08 之后新建、从未 commit 的脚本**
  （53 `.mjs` + 20 `.mts`，339 KB）——**它们和那 128 个是同一类风险**，下次任何「按目录清」都会再丢一遍。
- 已全部入库（`.gitignore` 本来就写着「tmp/ 只保留可复用脚本」，只是没人执行过）。
- 验证：`pnpm check:probes`（= `scripts/check-script-syntax.mjs`）**exit 0**，290 个脚本语法全绿，耗时 2m59s。

**遗留建议（未做）**：`.trae/`、`.workbuddy/` 仍未忽略（各 1 行 `??`，不影响使用）；`.tmp-data-backup` 已被忽略但仍是
唯一数据回滚点，别当垃圾删。

---

## 11. `#555` 规则工坊试跑分级：先分清「跑什么」，再决定按钮（用户评审四条）

**用户四条评审**：① 取页是静态还是渲染后？② 所有字段都挂试跑，但源名称/分组/类型/注释等**没有规则可匹配**；
③ 基本 tab 里源 URL 只需**连通测试**，JS 要跑 JS，纯文字跑匹配没意义；④ 搜索 tab：默认关键词（有 checkKeyWord 用
它）、`{{page}}` 要能验翻页；书籍列表该给**匹配到的目标 HTML**而不是整页文字；行内字段该**在列表项内**匹配。

### 11.1 先回答问题①：取页 = **静态 HTML**

`/api/proxy` → `proxyHttp.request` 直接拿**原始响应**（源 header / Cookie / 字符集检测齐全），
**不执行 JS、不渲染**（`probe.ts` 的能力边界注释也写明「探针没有 WebView，`java.webView` 走静态抓取」）。
⇒ 懒加载列表、`document.write`、CF 挑战页由 JS 生成的内容取不到；这类页面要先去站点探查复制渲染后 DOM 再粘贴。
文档 §4.2 已把这个边界写成显式提示，而不是藏在代码注释里。

### 11.2 能力矩阵（判据集中一处 `probeKindOf()`，不在模板里散落）

| 形态 | 字段 | 动作 |
|---|---|---|
| 连通测试 | `bookSourceUrl`、`loginUrl`（纯网址） | `POST /api/doctor/reach`：状态码/最终 URL/耗时/字节/`<title>`/疑似被挡 |
| 搜索试跑 | `searchUrl` | `POST /api/doctor/search-probe`：默认关键词 + 第 1/2 页对比 |
| 匹配元素 | `bookList` / `chapterList` / `exploreUrl` / `ruleArticles` | `probeField(mode='elements')` ⇒ 命中数 + 3 个元素片段 |
| 按项试跑 | 行内字段（`name`/`author`/`intro`/`lastChapter`/`bookUrl`/`coverUrl`/`wordCount`、`chapterName`…） | `probeField(scopeRule=bookList/chapterList)` ⇒ 逐项值 |
| 跑 JS | `loginCheckJs`、`*Js` 结尾 | 原样跑一次 |
| 界面预览 | `loginUi` | `POST /api/doctor/login-ui`：按钮/action/输入框 + 三件套联动检查 + **沙箱 iframe 排版预览**（sandbox="" 禁脚本） |
| **无按钮** | 源名称/分组/类型/注释/权重/并发率/请求头/JS 库/变量说明/排除正则… | 没有规则可匹配，给按钮只会误导 |

`tmp/` 侧新增 `packages/core/src/diag/url-probe.ts`（纯函数，无网络）：`classifyRuleField` · `parseUrlOptions`
（Legado `,{…}` 选项）· `interpSearchUrl`（只认 `{{key}}`/`{{page}}`/`{{page+1}}`，其余**如实报需要真跑**）·
`loginUrlKind` · `analyzeLoginUi`（静态解析，不执行）。

### 11.3 列表项作用域：这次真正修掉的「一大坨」

`probeField` 新增 `scopeRule` / `scopeLimit`：先取列表项，再**逐项**求值（`Element` 直接入参，零额外解析）。
返回 `itemCount` + `values[]`（每项一条），不再把整页同类节点用 `\n` 拼成用户看到的那段糊在一起的书名。
作用域 0 命中 ⇒ `SELECTOR_MISS` 并提示「先修列表规则」；只命中 1 项 ⇒ 提示「列表规则可能写窄了」；
部分项为空 ⇒ 报「N 项里有 M 项空」。

### 11.4 搜索试跑：翻页判据是「首项是否变了」

- 默认关键词：`checkKeyWord` 有就用它，否则「我的」（`defaultSearchKeyword`，core 单测锁定）。
- 有 `{{page}}` 才跑第 2 页；**比第 2 页首项与第 1 页首项**（比 HTML 会误报：很多站两页结构全同）。
- 没书名规则时用**第一个列表项元素片段**当身份，并加 `[片段]` 前缀（诚实标注，不冒充书名）。
- 第 2 页取不到 ⇒ `paging='unknown'` + 明确 problem（不默认「有效」也不说「一样」）。
- 取回的第 1 页自动填进「试跑物料」⇒ 紧接着就能逐条试行内字段。
- 静态构造不出的插值（`{{$.id}}`、URL 选项里的 JS body）⇒ 回 `NEED_REAL_RUN`，**不猜 URL**。

### 11.5 实测（真跑，不是推断）

- `POST /api/doctor/reach`（qidian 首页）：`ok:true` · `status:202` · `1791ms` · `209 B` · `content-type:text/html`
- `POST /api/doctor/login-ui`（手工 loginUi）：解析出 2 个按钮（`doLogin()` → `fn`，另一个 `none`）+ 1 个输入框 +
  `multi:true`，并给出「1 个按钮没写 action」与「没填登录地址」两条联动提示
- `POST /api/doctor/search-probe`（本地 mock 站，可复现）：`ok:true` · 两页 `listCount:2` ·
  `paging:'advanced'`（`书1-1` vs `书2-1`）· `firstItem` 带 `[片段]` 前缀
- 真实站 51acgs：第 1 页 200/212KB、第 2 页超时 ⇒ 如实报 `unknown` + 「第 2 页没取到」（网络抖动不改结论）
- `POST /api/doctor/probe` + `scopeRule`：`itemCount:2` · `values:['书1-A','书1-B']` ✅

**护栏**：server `tsc` 0 错 · web `vue-tsc` 0 错 · core `probe-551`+`probe-555` **32/32** · core 全量 **833/833**（9m5s）。

**踩坑**：Vue 模板里写 `'含 {{page}}'` 会被当成插值表达式 ⇒ 编译报 `Property 'page' does not exist`；
改为脚本常量 `PAGE_TPL_ON/OFF`。另一处：`/api/doctor/probe` 路由**没有转发** `scopeRule`（端点测出来才发现，
单测只测了 core）—— 铁律「探针 ≠ 端点」再验一次。

> ## 12 起移至 `agent-changelog-2026-10-21-3.md`（本文件已达 12000 字上限，拆卷而不是删内容）。
