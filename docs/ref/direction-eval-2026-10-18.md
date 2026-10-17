# 方向评估：性能病因实证 × 重写与否 × AI/定制化增值路线（2026-10-18 · `#497`）

> 用户口径：兼容 legado 书源，但**不停留在「legado 桌面化」**；全新重构也可考虑，先找正确方向。
> 考量面：① 书源支持 ② 浏览速度（发现页切源卡顿，stall 实证）③ 动态网站解析与内容获取；
> 另加：GitHub 同类（网页定制化浏览、AI 增强）借鉴。
> 本文是**评估**，不动代码；路线 P0~P4 待拍板。项目内结论均带 文件:行号 或数据出处；外部来源见 §8。

---

## 0. 结论速览

1. **不重写。** 真正难且已经做成的是「legado 语义的高保真 TS 重实现 + 657+223 测试锁」与「真浏览器反爬通路」（§4 资产盘点）。同类项目无一例外都在重实现语义层（hectorqin/reader=JVM、KOReader 插件=Lua）——这正是护城河，重写等于弃守两年取证沉淀。
2. **发现页卡顿是真缺陷且已定位到类别**：主线程同步阻塞家族（L1 求值内的 `execFileSync('curl')` 与 `spawnSync` 渲染）。legado 上游用 `Dispatchers.IO` 把同样的阻塞隔离在 IO 线程池（`WebBook.kt:44`），我们缺的就是这个等价物。**修整类 = L1 求值下 worker 线程**，不是逐源修（§1）。
3. **性能上限由四件事决定，全部在现有架构内可达**：主线程永不阻塞 · 浏览器资源按 context 伸缩 · 数据层缓存/预取 · 直连/渲染双通路自动分流（§1.4/§3/§7）。
4. **迭代飞轮在 AI 侧**：源医生（失败日志→规则补丁→沙箱验证→人审）是最高杠杆；站点定制层是「不止 legado 桌面化」的正解（§5/§6）。
5. 建议路线 P0~P4 见 §7，**待拍板，未开工**。

---

## 1. 发现页切源卡顿：实证归因（本轮新增取证）

### 1.1 数据面

来源 `data/stall-report.log`（10-14~10-17，543 行）与 `data/server.log`；聚合脚本 `tmp/497-stall-aggregate.mjs`。

- 四天 **272 次 stall**（10-15 单日 206）；全部是「**事件循环停摆**」事件，不是单请求慢。`server.log` 另有 **466 条「slow（循环仍活）」**（长尾慢源/封面图代理，属「慢」不属「卡」）。
- stall ms 恒在 5.0~5.5s（p50=5147，272 中 270 落此区间）——这是**看门狗阈值截断**（`index.ts:216` `startStallWatch`，独立线程心跳，报「主线程停摆 ≥5s」+ 在飞清单）。真实停摆时长看 recover：**p50=4.0s · p90=21.8s · max=112.9s**。
- 带 src 在飞的事件 150 个，动作分布（一事件可含多个动作）：**category 111（74%，发现页）** · search 59 · detail 50 · content 49 · home 34——与体感（发现页切源卡）一致。
- 在飞清单里大量 `req POST /api/run@19s/27s/38s`、`proxy:…@13s` ⇒ 停摆期间**所有**并发请求（别的源、封面代理、影视封面）一起冻住 ⇒ 用户看到的「切源卡顿」是**全页冻结**，不是单源慢。
- top stall 源与 L1 强留名单**部分重合**（m.63sg.com、jmcomicqa.cc 同时在两榜；13txt、twkan、cdngwc 等居前）。
- 对照干净时段：当前实例重启后 19min 的 `/api/diag` blocks：`l1-eval` n=1893 但 total 仅 2.8s、max 9ms ⇒ **小求值无害**；冻结只在 L1 脚本真发 `java.ajax`/渲染时发生。
- ⚠️ 归因诚实说明：inflight= 是**受害者名单**不是凶手名单；风暴时段的 block 计数器随重启丢失。机制认定靠 §1.2 代码链 + 历史实测（render 单次 8896ms）+ 干净窗口对照。**P0 应顺手补一个埋点：stall 触发时把 block-stats 摘要写进 stall-report.log**，彻底闭合归因回路。

### 1.2 机制链（代码直读）

1. `needsJavaBridgeL1()`（`packages/core/src/selector/java-bridge.ts:782`）：脚本含 `JavaImporter/Bitmap/Canvas/Bitmap` 或 `Packages.`（白名单豁免除外）⇒ 强制 L1。当前库 246 源中 **37 源（15%）**（历史语料 485 源测得 32 源≈6.6%，`java-bridge.ts:760`）。
2. L1 = **主线程进程内求值**（`js.ts:2996` `return l1(code, bindings)`）。其 `java.ajax` = `execFileSync('curl')`（`js.ts:419` syncHttp；`block-stats.ts:4` 明文：「会同步阻塞 Node 事件循环」）；`java.webView` 同步路径 = `spawnSync` Chromium `--dump-dom`（`js.ts:777` → `render.ts:187`，**单次实测 8896ms**）。
3. 一只 L1 源在发现页连续拉分类/分页 ⇒ 主线程连续阻塞 5~100s ⇒ 看门狗连续报 stall、全站请求冻结。
4. 第二个 L1 强留原因：脚本引用 `document`（`HOST_DOCUMENT_RE`）——只有宿主进程持有 jsdom Document。
5. 已修掉的同类前科：**TTY conhost 同步写**（#476，`log-sink.ts` 日志卸载 worker 后消失）——证明「按类清阻塞」这条路走得通，L1 是剩余的最大一类。

### 1.3 legado 上游对照（不猜语义，源码为证）

- `JsExtensions.kt:176/200/219`（ajax/ajaxAll/ajaxTestAll）→ OkHttp `.execute()`（:594/:621/:649）——脚本视角**同样同步阻塞**。
- 但所有书源任务跑在协程 IO 线程池：`WebBook.kt:44/124/194` `context: CoroutineContext = Dispatchers.IO` ⇒ **阻塞被隔离在 IO 线程，UI 线程永不被堵**。
- 结论：legado 的答案不是「消灭阻塞」，是「阻塞不许落在主线程」。

### 1.4 修复选项（修整类）

| 方案 | 做法 | 收益 | 代价/风险 | 判定 |
|---|---|---|---|---|
| **A. L1 求值下 worker 线程** | `l1()` 改 `await l1InWorker()`；2~4 条常驻 Node worker，worker 内保留 spawnSync/execFileSync 同步语义，**脚本零改动** | 主线程永不冻结，stall→0 | 审计面①：`document` 绑定（HTML 串传 worker 内建 jsdom）；②共享单例（cookie/限流状态跨线程）。~2~3 人日+回归 | ★ P0 主修 |
| B. 白名单扩容（并行增益） | 按 `WORKER_EQUIVALENT_NS_RE`（`java-bridge.ts:771`）先例，逐个把「只用 worker 已实现类」的 `Packages.` 源放回 worker（先例已放行 6 源） | 立竿见影减 L1 面 | 逐源取证、面窄、治标 | 顺手做 |
| C. V6 全 worker（#463①/#473） | Java 类桥完整进 worker，废除 L1 | 根治 | 工作量大、缺语料 | 长期线继续挂账 |
| D. 不修 | — | — | stall 持续 | ❌ |

配套体验层（治「慢」不治「卡」）：发现页 store（`stores/discover.ts`）已有 abort+seq 防竞态（#241），但**无任何按源结果缓存与预取**——切回看过的源/分类 = 全量重拉。建议：home/category 结果按（源,筛选组）TTL 缓存 + 可见源预取（复用 #487 模式：源列表 1454ms→15~20ms 的同款）。判据：切源缓存命中 <200ms、冷启 <3s。

---

## 2. 书源支持：现状与迭代方向

- 现状：479 书源常载 + 1 CMS；基线（#472/#478）search 59% · toc/detail 高位 · content 87%；失败真因分布 = **站点侧 59% · 能力缺失 16% · 关键词 2%**——「兼容层已过最陡坡」的数据证据。
- 方向：① 保持「类别修 + 量具护航」（legado-source-triage 流程），不逐源救火；② 能力缺口按 `pnpm check:caps` 驱动；③ V6 长期线继续；④ §5 源医生给「站点侧 59%」一个自动化抓手。
- 护栏沿用：改动包 typecheck+测试绿、#480-c 抽查回归法（挑改动前通过项 + 低并发复检 + 关开关对照）。

## 3. 动态网站解析与内容获取

现状三层已验证可用：http 直连（`EngineHub/0.1`+cookie 阶梯）→ L2 无头 shell 渲染 → 真 Chrome 热会话重放（CF 清关+验证浮层+harvest）。缺口与方向：

1. **反检测补丁缺失**（audit §Q1 已定性）：`navigator.webdriver`/AutomationControlled 未屏蔽 ⇒ 部分指纹站必弹人工。补丁 = CDP `Page.addScriptToEvaluateOnNewDocument`，~0.5~1 人日。
2. **浏览器拓扑**（原 #491 P1，已回滚）：「一源一进程」10 源≈1.5~3GB；全局单 Browser+按源 context（CDP `Target.createBrowserContext`）探针已验证（备份分支 72fc2cf）。**重启条件 = 按 21:54 教训先给「设置开关 + 对照数据」，不直接改默认路径。**
3. **凭证标准化**：`Storage.getCookies/setCookies` 序列化统一 harvest 通道（Playwright `storageState` 的 CDP 平替）。
4. 远期可选：browser-use 式 AI 浏览代理跑在我们自己的 CDP 层（登录流/站内搜索自动化）——不引其 Python 栈，只借鉴交互范式。

## 4. 重写 vs 渐进：资产盘点后的结论

**护城河（重写即弃守）**：
- legado 语义 TS 重实现（选择器/jsoup 仿真/URL 规则/实体契约/worker JS），657 core + 223 legado 测试锁语义——两年带行号取证的沉淀；
- 真浏览器反爬通路（自研 CDP、会话重放、验证浮层、screencast）真站验证可用；
- 两端同一个 bundle 的单实现架构（audit §1.3）；
- 量具/基线体系（block-stats、stall 看门狗、#472 基线、check:caps/check:docs）——同类项目几乎没有。

**行业对照**：hectorqin/reader（Kotlin+Spring+Vert.x+Rhino 重实现）、KOReader legado 插件（Lua 重实现）、Readest（Tauri+Next.js，重心在 EPUB 排版非网络书源）——没有谁能省掉「语义层重实现」，我们已付过这笔成本。**结论：不做全新重构；做「换地基不换楼」的结构级迭代**（L1 worker 化、拓扑 context 化、数据层缓存、凭证标准化）。Tauri 换壳亦不做：WebContentsView 深度绑定 Electron（用户已拍板保留真内嵌）。

## 5. AI 增强方向（「不止 legado 桌面化」的主赛道）

原则：**AI 全走旁路，不进关键解析路径**（失败降级为现状）；provider 无关（本地 Ollama / 云 API 双通道，Karakeep 模式）。

| 层级 | 能力 | 为什么我们做（数据基础已在） | 量具 |
|---|---|---|---|
| **源医生**（P2，最高杠杆） | 失败源日志 → LLM 产规则补丁 → 沙箱自动验证 → diff 人审入库 | 沙箱可跑候选规则；基线量具可判通过率；imported-sources 有 raw；#478 已证失败可归因 | 补丁采纳率、199 失败源修复数 |
| 阅读伴侣（P3+） | 摘要/前情提要/角色卡/翻译/章节点播问答 | 章节文本已结构化；翻译对 asianfanfics/pixiv 类源是刚需（TranslateBooksWithLLMs 佐证需求形态） | 人工评估 |
| 浏览代理（远期） | 自然语言驱动的登录/追更/站内搜索自动化 | CDP 层现成 | 任务成功率 |

## 6. 网页定制化浏览（GitHub 同类借鉴）

- 净化/替换规则（legado 语义）⇒ 升级为**站点定制层**：per-site CSS/JS 注入（CDP `addScriptToEvaluateOnNewDocument`，渲染与 WebContentsView 双通路同时生效）、阅读模式、暗色/字体。
- **同源壳层渲染**（原 #465）：任一网页装进壳层 UI——「定制化浏览」与「动态站点」的交点，PC WebContentsView 优势的最大化场景。
- 规则市场：书源导入导出（passphrase 快照）扩展为「站点适配包」（书源+定制规则+**剔除凭证**），顺带修 audit R7（导出带 cookie）。

## 7. 建议路线（待拍板；每项独立可交付、带判据）

| 优先 | 项 | 工作量 | 判据 |
|---|---|---|---|
| **P0** | L1 求值 worker 化 + stall 时 block 计数器快照落盘 + 发现页按源缓存/预取 | 3~4 人日 | stall 看门狗 0 事件；切源命中 <200ms/冷 <3s；L1 源基线通过率不降 |
| P1 | 浏览器拓扑 context 化（带开关+对照）+ 反检测补丁 + 凭证标准化（原 #491 P1/P3 重启） | 3~5 人日 | 10 源并发进程数 10→1；免人工过验站提升；基线不降 |
| P2 | AI 源医生 MVP（旁路） | 2~3 人日 | 199 失败源 ≥10 个由 AI 补丁修复且人审通过 |
| P3 | 站点定制层 + 壳层渲染（#465 并入） | 2~3 人日 | 3 个样板站（去广告/暗色/正文抽取） |
| P4 | AI 阅读伴侣/翻译；AI 浏览代理 | 视需求 | — |

依赖：P0 独立立即可做；P1 内拓扑→凭证有先后；P2 依赖 P0 的干净观测（否则 stall 噪声污染归因）。

## 8. 外部参考（本轮调研来源）

- legado 上游：`JsExtensions.kt` / `WebBook.kt`（F:\legado，行号见 §1.3）
- [hectorqin/reader](https://github.com/hectorqin/reader)：阅读3服务器版（Kotlin+Spring+Vert.x，Vue+Element，多用户）——PC 用 legado 书源最主流的自部署方案
- [readest/readest](https://github.com/readest/readest)：Tauri v2+Next.js 富客户端阅读器（AI 辅助、跨端同步）
- [browser-use/browser-use](https://github.com/browser-use/browser-use)：AI 浏览代理事实标准（Python/TS，stealth/验证码处理）
- [karakeep-app/karakeep](https://github.com/karakeep-app/karakeep)：自托管 AI 标注/摘要（Ollama/云双通道）——「AI 旁路」模式范本
- [GitHub topics: legado](https://github.com/topics/legado)：含 KOReader 的 legado 兼容书源插件（又一例语义重实现）
- TranslateBooksWithLLMs：EPUB 整本翻译（Ollama/云）——AI 翻译需求形态佐证
