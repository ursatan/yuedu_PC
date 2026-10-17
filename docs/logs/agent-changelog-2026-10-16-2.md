# 2026-10-16 卷 2（卷 1 满 8000 字符轮转，承接卷 1）

### ① `#472` 全量基线交付（700 源：书源 600 / RSS 48 / CMS 52）
- **怎么跑**（用户口径：分段 + 提高并发 + 30 分钟内）：`.tmp-472/run-segments.mjs`
  100 源/实例换新端口（3230~3235）· 并发 20 · 独立 `YUEDU_DATA_DIR` 副本（不动 :3000 数据）
  ⇒ 700 源 **38 分钟**，进度增量落盘（`results.jsonl`）可续跑。
- **★ 三轮口径修正（不修，数字全是反的）**
  1. **CMS 终段 = `play` 不是 `content`**：maccms 引擎只有 home/category/search/detail/**play**
     （`packages/engine-maccms/src/engine.ts`）—— 首轮一律发 `content` ⇒ 52 个 CMS **100% 撞
     `UNSUPPORTED_ACTION@validate: content`**，看着像「CMS 全灭」，实为**量具错**。
     修：终段发 `play`（`extra.playRaw = chapters[0].payload.raw`），判据 = 返回 `url` 非空
     ⇒ 整批重跑后 CMS **0 通 → 23/52**。
  2. **订阅源正文 = `UnifiedContent.html`**：契约里 `html` 与 `paragraphs` **互斥**
     （`packages/core/src/contract/types.ts:309`）—— 只数段落数 ⇒ 真有正文的 RSS 全被判
     「正文空（0 段且无媒体）」。修：判据加 `html` 非空 ⇒ RSS **5 通 → 10/48**。
     （legado 的 `content` 只回 `paragraphs`、不产 `html` ⇒ 口径不受影响，600 个书源不用重跑。）
  3. **能力缺失 ≠ 故障**：`SOURCE_DISABLED@validate: exploreEnabled`（**用户自己关的发现开关**
     **130 个**）与 `发现规则为空`（源本来没有 `exploreUrl`，38 个）共 **168 段次**，
     与「RSS 无 `searchUrl`」同族记 **n/a**：不进站点侧 CSV、不算规则侧缺陷、不拉低通率。
  4. ★ **中文网络错误此前一条都认不出**：引擎报的是 `NETWORK@request ("Error: 连接被重置 …")`、
     `… TLS 证书已过期 …`、`… DNS 解析失败 …`、`正文页 HTTP 403/404` —— 分类正则只认 errno
     （ECONNRESET/ENOTFOUND…）⇒ **90 条真·站点侧**被当成规则侧，站点清单凭空少一大块。
     修：判据按中文描述逐条补齐（先 404/403，后 TLS/DNS/重置/超时）⇒ 站点侧 344 → **388 条**。
- **★ 并发 20 是不是把源压超时了？**（不然清单会误导用户删源）
  抽样 30 个「首轮含超时段」的源，用**并发 6 + 顺序打散 + 独立实例 3240** 复跑
  （`.tmp-472/recheck.mjs`）：**仍超时 20 · 通过 2 · 换成非超时失败 8**
  ⇒ 超时主要是**站点真慢/被墙**，不是我们压出来的，**清单可以照删**。
- **结果**（[汇总](../../live/baseline-472-summary.md) · [站点侧 CSV 263 行](../../live/baseline-472-site-side.csv) · [并发复检](../../live/baseline-472-recheck.md)）
  | 类型 | 源数 | 两链全通 | 通率 | 含站点侧 | 含规则侧 |
  | --- | ---: | ---: | ---: | ---: | ---: |
  | 书源 legado | 600 | 202 | 33.7% | 197 | 233 |
  | RSS 订阅 | 48 | 10 | 20.8% | 34 | 8 |
  | CMS 影视 | 52 | 23 | 44.2% | 24 | 8 |
  规则侧 TOP：**搜索 0 结果 96**（关键词是上游默认词「我的」，需换真实书名复测）·
  **分类 0 卡片 57** · **目录 0 章 47** · RULE_PARSE 34 · 正文空 25 · JS 运行期异常 17。
- **`sourceUrl` 曾全员空 / 剩 23 行**：`/api/sources` 对 maccms 既不下发顶层 `url` 也不下发 `raw`，
  而 id 是 `safeSourceId` **有损**压出来的（`[^\w.-]`→`_`，`:` 与 `/` 同形 ⇒ 不可逆）
  ⇒ 直接读数据副本 `imported-sources.json` 的 `raw.apiUrl` 补齐（现 **0 行缺失**）。

---

# 2026-10-17（`#483` 反爬重放收尾 + `#480-b` 真批量 IPC）— commit `1455857`

### ① `#483` 138阅读网（13txt.net）真站实测四处缺陷
用户报：「发现页点源弹一次浏览器，切分类又弹、点卡片又弹、点目录也弹」+ 每步 `[stall] 9s`。

- **① cookie 恢复早于源注册**：`hub.setSourceCookies()` 首行 `if (!sources.has(id)) return false`
  —— 恢复块原本排在 `hub.loadDir()` **之前** ⇒ 重启后 `cf_clearance` **静默全丢**（无任何 warn）。
  修：挪到 `overlay.apply()` 之后 + 未注册源 warn。冒烟日志由「0 个源」变「已恢复 1 个源」。
- **② cookie store 抓快照**：`makeCookieStore` 用 `sourceCookies.get(id) ?? {}` 抓到**游离** `{}`；
  `mergeSourceCookies` 写进**另一个**对象 ⇒ 重放中途回收的 cookie 本次/后续请求都看不见
  （日志一直「回收 cookie 4 条」，但每个 URL 依旧撞 CF）。修：惰性登记实时 map；加单测锁（hub 35/35）。
- **③ 收尾关掉最后一个标签页**：反爬重放收尾 = 关渲染 tab + `closeBlankTabs` ⇒ 标签页归零
  ⇒ **Chromium 整只退出** ⇒ 下次动作重新拉起浏览器（用户看到的「弹一下又关」）。
  修：两处恒留 ≥1 标签页；启动加 `--disable-background-timer-throttling` 等反节流三件套
  ⇒ 后台 tab 也跑得动 CF 的 timer 挑战，**不必再 `activate` 抢前台**。
- **④ 每 URL 都走 6.5s 完整 CF 等待**：加主机级「已清关」记忆（30min）⇒ 后续 `delayMs` 1200 +
  不 activate + 短页面（<500 字节）兜底重试。
- **实测**（隔离实例 3871，自有 `YUEDU_DATA_DIR`）：首次 13.4s/60 卡，之后 **1.2~2.4s/60 卡，全程不弹窗**。

### ② 附带实测结论：CF 放行绑 UA/TLS 指纹，cookie 救不了直连
矩阵（`probe*.mjs`）：`EngineHub/0.1` + clearance → **200**；源自带 Android Chrome 120 + 同一 cookie
→ **403**；中性 UA 直连某些分页 → **404 + CF 挑战页**。⇒ 这个站**每个请求都必须走渲染**，
「清关后 http 直连」不成立 ⇒ 保留「热会话短等待重放」作为通路。

### ③ `#480-b` 真批量 IPC（`bench-ipc`，真 worker 池，1310 章 × 2 次 JS）
- **纠偏**：池 4→8→16 **几乎无效**（1.80→1.65s）⇒ 卡的是**消息条数**，不是并行度。
- 批量合流（`setImmediate` 合批，默认 32/批，`YUEDU_SANDBOX_BATCH` 可调；批内顺序执行、
  RPC 按 `job` 路由、预算按批计且同 timeout 才合批）⇒ conc=8 1.72→**1.54s**、conc=32 1.72→**1.36s**；
  `TOC_EVAL_CONC` 8→16（16 最优 1.41s，24 回退 1.67s）。core 全量 **737/737**。
- ★ **未达 <2s**：JS 求值段只 1.6s→~1.4s。微基准显示单次 eval 固定开销里 **编译仅 0.005ms**（可忽略）、
  全局快照 `Reflect.ownKeys` 0.044ms，其余 ≈ 每次重建 `javaNs`/`orgNs`/`androidNs` + bindings 克隆
  ⇒ 挂 **`#484`**（命名空间常量外提）。

---

# 2026-10-17（`#482` 内嵌验证窗 + `#480-c` 抽查回归）— commit `545cd61`

## ① `#482` Web 端内嵌验证窗（用户口径：过 CF/验证码**不要弹独立 Chrome**）

### 选型：为什么是 SSE + 服务端抓屏，而不是 iframe / WebSocket
- `<iframe>`：CF 带 `X-Frame-Options: DENY` / `frame-ancestors 'none'` ⇒ **必然被拒**，这条路是死的。
- **WebSocket**：仓库**没有 ws 依赖**（`CdpClient` 用的是 Node 内置客户端）。SSE 与现有
  `/api/aggregate/search` 的流式聚合**同一套机制** ⇒ 零新依赖、代理友好；输入是低频事件，走 POST 即可。

### 实现（三处）
- **a** `apps/server/src/verification.ts`（新）：`openVerification` **只登记会话就返回**（拉一只
  Chromium 要 3~8s，同步等会把每个撞 CF 的 URL 都拖进长尾）；同一 `sourceId` 复用同一只浏览器；
  帧流订阅即起 screencast、退订即停；`Page.screencastFrameAck` **必须回**（不回 Chrome 就停发后续帧）；
  输入走 `Input.dispatchMouseEvent/insertText/dispatchKeyEvent`（坐标 = 页面 CSS 像素）；
  每 900ms 轮询 `document.documentElement.outerHTML.slice(0,3000)` 判「清关」（挑战页 <2KB 且带特征词）。
- **b** `VerificationOverlay.vue`（帧画面 + 点击/滚轮/填字 + 状态条）+ `utils/verification-gate.ts`
  （**按源去重**：分类页/详情页/目录页连撞 CF 会同时回来好几个 `needVerification`，不去重就叠好几个浮层）。
- **c** 接线：`/api/run` 的**成功与失败** body 都带 `needVerification` ⇒ `api.ts` 的 `runAction`
  等浮层 ⇒ 通过后**自动重跑一次**（`noVerifyRetry` 防无限重放）；`App.vue` 挂全局宿主。

### 两处实测踩到的坑
1. **★★「不弹窗」的真招是启动参数，不是 CDP**：`Browser.getWindowForTarget` 常因窗口还没创建完
   拿不到 `windowId` ⇒ `moveOffscreen` 静默返回 false ⇒ **窗口真的弹在用户眼前**（首次冒烟
   `offscreen=false`，进程命令行里也没有位置参数）。修：`AcquireOptions.extraArgs`
   ⇒ 验证会话传 `--window-position=-3200,-2400`（**新建进程即屏幕外**），CDP 兜底只管「复用已有浏览器」。
   判据：`offscreen = moved || !reused`（只有「复用 + CDP 也失败」才算真会弹）。
2. **screencast 早订阅竞态**：前端在 `boot` 完成前就连帧流 ⇒ `subscribeVerification → setCasting`
   时 `live.cdp` 还是 undefined ⇒ `Cannot read properties of undefined (reading 'send')`。
   修：`setCasting` 见 `!live.cdp` 直接返回（`boot` 末尾按 `subs.size` 补启）。

### 实测（隔离实例 3885，13txt.net，自有 `YUEDU_DATA_DIR`）
start **81ms 不阻塞** · 首帧 **2.9s** · 97KB/帧 · 输入 5 类（move/click/wheel/text/key）全 200 ·
harvest 回收 4 条含 `cf_clearance` · `close` ok · **`offscreen=true`**（并核对进程命令行确带 `--window-position=-3200,-2400`）。
★ 判 `offscreen` 必须读**实时** meta（`GET /api/sources/:id/verify`）：SSE 的 `hello` 是浏览器就绪
**之前**的快照，拿它判会误判成 false。

## ② `#480-c` 基线抽查回归：**无回归**

方法（关键在「样本怎么选」与「怎么排除站点抖动」）：
- **样本**：从 10-02 全量基线（`fb1~fb11`，627 源）里挑**改动前 toc/content 通过**的源，均匀抽 100
  ⇒ 对「由通过变失败」最敏感（若样本含本来就失败的源，diff 会被噪声淹没）。
- 结果：search 88% · detail 100% · **toc 100%** · content 83% · home 85%
  （10-02 全量口径 68 / 99 / 100 / 85 / 67 ⇒ **无下降面**，toc/detail 持平）。
- diff 出 **8 处**疑似 ⇒ 两道排除：
  ① **低并发复检**（conc=1，新实例）⇒ 8 处仍在（1 处「轻小说」转好 = 并发抖动）；
  ② **关掉批量 IPC 对照**（`YUEDU_SANDBOX_BATCH=1`，即退回 `#480-b` 之前的逐条发送）
     ⇒ 与开启时**结果逐字相同**（`--diff` 报「回归 0 / 转好 0」）⇒ 与 `#480-b` 无关。
- 归因（全部站点侧，有据）：DNS 解析失败 1（`来读读小说`）· 正文接口 HTTP 403 付费 1（`宜搜小说（优）`）·
  `HTML_AS_JSON` 1（`番茄小说聚合API`）· 「需要登录才能继续使用」1（`懒人听书`）·
  空响应 1（`言情港吧（优）`）· 规则失效/站点改版 3。
- ★ 另一条旁证：回归**集中在 search 段（7/8）**，而 `#480-a` 只动 `parseChapters`（目录段）、
  `#480-b` 只动 worker 合批（且对照已证伪）⇒ 改动面与失败面不重叠。

环境纪律：三个隔离实例（3881 基线 / 3883 复检 / 3884 对照）全部独立端口 + 独立 `YUEDU_DATA_DIR`
副本，**不碰 3000**；收尾按 PID 停进程 + 清掉冒烟遗留的 Chromium（只杀命令行含 `tmp-483` 的）。

---

# 2026-10-17（`#484` 命名空间常量外提 · 部分完成 + `#487` 挂账）

## 做了什么
worker 侧把**五个无状态命名空间**提到模块级只建一次（`__ORG_NS` / `__COM_NS` / `__NET_NS` /
`__JAVAX_NS` / `__PACKAGES_NS` / `__JSOUP_NS`），`full` 里改引用；`java.getElements/getElement`
里的 `__yueduJsoup().list(...)` 也改复用 `__JSOUP_NS.list(...)`。
stateful 的 `java`（ruleState.content / localVars）、`cookie`、`cache` **仍按求值构造**。

## 实测（A/B 同负载交替 3 轮取最小，1310 章 × 2 次 JS，size=4 conc=8）
| 版本 | 墙钟 | ms/eval |
|---|---|---|
| 外提前（git stash 对照） | 4.05s | 1.547 |
| **外提后** | **3.60s** | **1.374** |

⇒ 省 **0.17ms/eval**（装配段 0.51 → 0.34ms/次）。**未达 #484 的 <0.6s 判据。**

## ★ 分段计时定位了真大头（临时插桩，测完已撤）
size=1 串行跑 90 次求值，worker 内分段累计：
- **IPC / 排队 = 3.34ms/次（88%，串行口径）**
- 装配 = 0.338ms/次（9%）· 求值 = 0.078ms/次（2%）· 结果与恢复 = 0.025ms/次（1%）

并发口径（conc=8）折算：IPC/排队 ≈ **0.95ms/eval（68%）**、装配 0.34ms（32%）、求值仅 0.078ms（6%）。
⇒ **编译/装配早就不是瓶颈，跨线程往返才是** ⇒ 挂 **`#487`**（候选：runEval 同步路径 /
合流窗口提前 / 去程回程再合流 / SAB 直回），判据 = 空脚本 0.66ms/eval → <0.35ms/eval。

## 两个工程坑（都记进 MEMORY）
1. **`WORKER_SRC` 是 `String.raw` 模板，注释里写反引号会截断模板**（TS1127）—— 本轮又踩一次
   （第 6 次）。清理时**别把起始的那个反引号也换掉**（第一版清理脚本就这么干 ⇒ 整文件报 39 行 Invalid character）。
2. 用「按锚点切片」删代码时，**endMark 也会被消费**：删 `const orgNs = (function(){...})();` 段时
   把后面的 `const full = {` 一起吃掉 ⇒ `...thisScope` 报 Rest parameter must be last formal parameter。
   诊断法：把 `WORKER_SRC` dump 成 .js（占位符换成合法值）再 `node --check`，比看 tsc 报错行快得多。

## 回归
- core 全量 **737/737**（外提版）
- 沙箱相关单测 38/38 · engine-legado 全量（跑完见提交信息）

---

# 2026-10-17（`#478` 复核 · `#485` 文档体积回落 · `#486②` 判据）

## ① `#478` 每源校验关键词：**复核完成，影响面比预期小得多**
- 实现**早就在**：`hub.verifySource` 与 `scripts/baseline.mjs` 都已按上游 `getCheckKeyword()`
  语义优先用源自带 `ruleSearch.checkKeyWord`（并逐字过滤 `http` / `::` / `++` / `--` 开头的「校验用」词）。
- 本轮补的是**复核**：把 10-02 全量基线里 search 失败/0 结果的源提出来（199 个），
  在隔离实例上用服务端 `POST /api/sources/:id/verify` 重跑（隔离端口 3891 + 独立 `YUEDU_DATA_DIR`）。
- **结果：转好 42 / 199（21%）** —— 但拆开看，只有 **4 个**能归因「关键词不适用」
  （自带非默认词，如「剑来」「一人之下」），**36 个是站点侧恢复**（时段性失败后自己好了）。
- ⇒ 真因分布：**站点侧 118（59%）**：搜索真失效 73 · 网络错误 36 · 规则解析 9；
  **能力缺失 31（16%）**：源根本没配搜索规则；**关键词 4（2%）**。
- ★ 结论：`#478` 挂着「96 个搜索 0 结果待复核（关键词不适用每源）」这个猜测**不成立为主因** ——
  它只解释 2%。**别再把它们当引擎缺陷追**（站点侧 59% 才是大头，按 §站点侧清单处理）。

## ② `#485` live 文档体积回落到口径内（`check:docs` 超标 0）
- `backlog.md` **8702 → 5000 内**：6 个已完成条目（`#472`/`#476`/`#479`/`#481`/`#482`/`#483`）
  整行移入 `docs/archive/backlog-done-index.md` §BB（**条目一条未删**，原文可溯）；
  说明段/状态段压缩（Phase 交付说明、Trae 交接段、D 系列、各 in_progress 状态）。
- `project-status.md` **6014 → 4355**：早期批次行压成一行摘要（明细见 done-index），近三批保留结论与 commit。
- 工具：`scripts/docs-size.mjs`（口径 = 非空白字符，live 容忍 5000）。
- ★ 过程坑：用 `node -e` + bash 双引号写含反引号的匹配串时，`\`` 会被 bash 吃成命令替换 ⇒
  `indexOf` 返回 -1 ⇒ `slice(0,-1)` 把文件写坏（backlog 一度 10135）。**凡是要匹配反引号的改动，
  一律写 .mjs 脚本文件再 `node` 跑**（本轮为此 git checkout 恢复过一次）。

## ③ `#486②` 桌面端通路判据（已定，① 仍待用户真机）
- **桌面端继续走 `WebContentsView` 内嵌**（`embedded-webview`）：真浏览器、页内跳转/脚本执行完整；
  **Web 纯浏览器端走 `#482` screencast 浮层**。两侧**共用 cookie 回传端点**
  （`/api/sources/:id/login/cookies` 客户端送 · `/api/verify/:id/harvest` 服务端抓）。
- 判据：Electron `persist:` partition 的 cookie **取不回服务端**（浏览器安全模型，不是实现取舍）
  ⇒ 桌面端不需要、也不应该改走 screencast。
