# Backlog 挂账任务清单（**编号唯一源**）

> ★ **所有未完成事项的唯一编号源**（报编号即可：`做 #209` / `D9 选 A`）；其它 live 文档**只放指针** —— 两份清单必然漂移。
>
> **下一个可用号 = `#488`**（`#308`~`#487` 已登记，#480/#482 以 a/b/c 子阶段推进）· **下一个可用决断号 = `D15`**（`D11`=**C**；`D12`=**A**；`D13`=**A+B**；`D14`=**A**）。
>
> ★ 口径 = 目标 4500、**容忍 5000**；条目未删 —— 原文见 [done-index](../archive/backlog-done-index.md)。

---

## 0. 怎么用

### 0.1 编号规则

| 形式       | 指什么            | 规则                                           |
|-|-|-|
| `#141` 起 | **任务**         | 单调递增、**永不复用**；`#66`~`#140` 已冻结 |
| `D1` 起   | **待用户拍板的决断**   | ★ 只装「用户拍板」；我自定口径记普通任务编号            |
| `类BP` 起  | **缺陷类别**（不是任务） | 判据/探针见技能 `legado-source-triage`             |

`#129` 这类旧标签 = 历史工单（溯源见 logs/archive），**不是待办**。

### 0.2 工作流约定（**全文 [`notes-collab.md`](notes-collab.md)**）

完成即三步归档（project-status 加行 ⇒ 移 [done-index](../archive/backlog-done-index.md) ⇒ logs 追加），写明回主线编号；不建分支、小步提交。

> ★ **长度纪律**（`#263`）：一行 ≤ ~120 字，长论证只进 `logs/` 与 `notes-*`；护栏 `pnpm check:docs`。

---

## 1. 当前主线

**Phase 1~~8 + `#263` + `#299` 全部交付**；用户拍板顺序见 §8（不重复，防漂移）。
★ 10-09/10 批次（`#367`~`#384`）服务端有改 ⇒ **需重启 3000**。

---

## 2. 主线 · Phase 1 → Phase 8

> ★ **Phase 1~8 全部交付**（10-06 走完）。已交付明细见 [done-index](../archive/backlog-done-index.md) §G/§J/§K 与 [`project-status.md`](project-status.md)「已完成」表。

> ✅ **`#212`**（本地书增强 Step1-4：epub 内嵌图 · umd/pdf/mobi/azw3 · 压缩包批量导入 · 每章字数 · 超长拆章 · txt `tocUrl` JS 净化）已交付 ⇒ 原文见 [done-index](../archive/backlog-done-index.md)。
> 引擎字段缺口 ⇒ 改看 [`capability-inventory.md`](capability-inventory.md)（含机器核对 `pnpm check:caps`）。

---

## 3. 引擎 / 归因（长期共线，按**缺陷类别**修）

> 已交付：`#151`（gatekeeper PoW 全自动解证）· `#379`（bzmanga 图片=源站 CDN 失效）· `#380`（worker 规则桥预置内容）
> · `#381`（rss jsLib prime）· `#382`/`#383`（URL 中缀 `@js:` 全文扫描）· `#384`（gatekeeper 跨主机 302 剥 Cookie）
> · `#386`（封面域直连阻断 ⇒ system-proxy + 设置页开关）⇒ 原文见 done-index §G / §N。


---

## 4. 工程 / 交付 / 合规

**本段无待办** —— `#216`（✅ 10-02）/ `#263`（✅ 10-06）均交付已归档（见 §9）。

---

## 5. 支线（用户 Add · 源实测 / Web 体验修正）

> **规则**：不建分支；做完即按 §0.2 归档（**写回主线编号**）。★ 原文见 done-index。**只留进行中/待办。**

| 编号 | 任务 | 状态 |
|-|-|-|
| **`#466`** | ★ **CDP screencast 进本期基线**（`D13` 改判）：服务端 `Page.startScreencast` + `Input.dispatch*` + 帧通路（WS/SSE）· web 端 screencast 模式 · 复用 `browser-session` 常驻会话 | ⏳ 待开工 |
| **`#465`** | 内嵌浏览器**真正页内跳转/完整加载站点**（同源壳层渲染）· **并入原 `#463③`** | ⏳ 待开工 |
| **`#468`** | ① 最大化正文窄 + 底部条带铺满 · ② AGE 动漫播放器 iframe 高度 · ③ **`#468b` RSS 正文窄条回归**（`margin:auto` 在 column flex 取消 stretch ⇒ 补 `width:100%`：未最大化充满 / 最大化 918px） | ①② ✅ · ③ ✅ 10-16 修复，**待复测** |
| **`#472`** | **全量基线 700 源**（书源 600 / RSS 48 / CMS 52）· 两链 + 分段（100 源/实例）+ 按错误类聚合 + **站点侧源 CSV** | ✅ **已交付 10-16**（[结论页](baseline-472.md) · [明细](../archive/baseline-472-summary.md) · [CSV 263 行](../archive/baseline-472-site-side.csv)）：通 **235/700** · ★ **四轮量具口径修正**（见结论页 §四）· 并发 20 非超时主因 |
| **`#473`** | `#463①` 后续（**V6 未闭环**）：含 `Packages.`/`JavaImporter` 的脚本被 `needsJavaBridgeL1` 强留 L1，`java.ajax` 走 `execFileSync(curl)` 阻塞循环 | ⏳ 待开工 |
| **`#475`** | 爱奇小说网 `-class.chapter@li` 目录规则「不支持」 | ⚠️ 取证（10-15）：语法**全支持**（探针 count=2）；该源在 6 份副本 + live 710 源里**全不存在**（`aqxsw` 只在 4 个合集源规则内 ⇒ 从未落盘）· **待用户给确切 id/名称** |
| **`#476`** | 服务卡 5s~71s：Windows 控制台 TTY **同步写阻塞主线程** | ✅ **已修**（`log-sink.ts` 日志卸到 worker + 落 `server.log`；回环事故与 `fs.writeSync` 见 changelog 10-16）· 副作用乱码 ⇒ `start-server.bat` 加 `chcp 65001` |
| **`#477`** | **TTY 之外仍周期卡 5~70s**（重启后仍见 `recover 17367/62313/70562`） | 🔄 **埋点就位（10-16 `#477①`）**：全请求 `trackStart('req …')` + `boot:listen` ⇒ 停摆复现时快照点名在飞请求（首要嫌疑：静态服务 `readFileSync` 18MB bundle）；**待用户复现取证**，勿并入 `#476` |
| **`#478`** | **每源校验关键词**：对齐上游 `source.getCheckKeyword()`（`CheckSourceService` 校验时源可自带关键词）——基线 96 个「搜索 0 结果」待复核（关键词「我的」不适用每源） | ⏳ 待开工 |
| **`#479`** | **CMS 分类黑名单（blackId）**：引擎按黑名单屏蔽获取的分类；规则工坊 CMS 源编辑页-**进阶 tab** 加入口；参考 `others/zyfun` 的黑名单逻辑 | ✅ **完成（10-16 43545ae）**：`blacklist`（数组/逗号串，兼容 zyfun `categories`）命中 type_id/type_name ⇒ home 分类 + category 卡片同步屏蔽；工坊进阶 tab 入口；单测 32/32 |
| **`#480`** | **Web 端浏览流畅度**（用户实测：发现页→卡片→详情→目录→正文每步都慢，legado App 秒开；含 CMS 源也不顺滑）：先测量归因（两跳架构 / 前端串行瀑布 / 引擎开销 / 缓存缺失），再按因施治 | 🔄 **进行中（10-16）**：✅断连 abort 引擎 + home/category TTL 缓存（冷 1454ms→命中 15-20ms）+ data-persist 异步化（3.3s→276ms）。**微基准定位**（`engine-legado/src/__tests__/bench-toc.mts`，爱淘 1310 章）：L1 求值全程仅 **0.6s**（构造 0.001ms/章 · 纯 JSON 0.06ms/章）⇒ 7.2s 大头 = **每章 JS 经 L2 worker 的 IPC 往返**（chapterUrl 签名脚本 + updateTime 模板，1310×2 次）⇒ **拆阶段推进**：**a ✅ 完成（af69221）**：有界并发流水线，爱淘 detail **7.2s → 4.07s**；**b ✅ 完成（1455857）**：真批量 IPC（合批 32/批）+ `TOC_EVAL_CONC` 8→16（实测纠偏「池 4→16 无效 ⇒ 卡消息条数」）；**未达 <2s** ⇒ 挂 `#484`/`#487`；**c ✅ 完成（545cd61）**：100 源抽查（样本 = 10-02 全量里**改动前通过**的）⇒ search 88% · toc/detail **100%** · content 83%（10-02 全量 68/100/85）无下降；diff 8 处疑似 ⇒ **低并发复检 + 关批量对照（`YUEDU_SANDBOX_BATCH=1`）逐字相同** ⇒ 全归站点侧|
| **`#481`** | **引擎遇反爬自动转常驻会话渲染重放并回收 cookie**（用户 2026-10-16 拍板）：browse 撞反爬 ⇒ 自动用 CDP 常驻会话渲染重放，会话 cookie 回收进源 CookieJar —— 三件套从「登录工具」变「引擎能力」。接线点 = `makeContext` 的 ctx.http 包装层（与 `allowInsecureTls` 同手法，三引擎+worker 全覆盖） | ✅ **完成（10-16 43545ae）**：403/503 + WAF 特征页（cloudflare 挑战/人机验证/请开 JS）⇒ 常驻会话渲染重放 + pickLoginCookies 回收落 COOKIES_FILE；护栏 = 每 URL 10 分钟一次/上限 500/`YUEDU_ANTIBOT_REPLAY=0` 可关。**待真站实测**（需找一个 403 WAF 站观察重放日志）|；**10-17 增强**：判据放宽（403/503+弱特征 或 任意状态+CF 强特征）· 每URL 10 分钟去重 · catch 留痕（首版静默吞渲染失败=「点击无响应」真因之一）· 会话惰性 ⇒ acquire 拉有头 Chrome · `delayMs:6500` 同渲染内等 CF 跳转（分两次渲染无效，实测 39 字节空白页）· `activate:true` 渲染 tab 前台（后台 tab 被 Chrome 节流）· closeBlankTabs 收空白 tab。**实测：138阅读网 13txt.net 60 卡打通**（首渲 39 字节空白 → 修 delayMs 后自动过 CF）
| **`#483`** | **反爬重放「一次清关、后续静默」**（13txt.net 实测四处缺陷）：① cookie 恢复早于源注册 ⇒ 静默 false；② `makeCookieStore` 抓快照 ⇒ 回收的 cookie 用不上；③ 收尾关掉最后一个标签页 ⇒ Chromium 整只退出（反复弹窗真因）；④ 每 URL 都走 6.5s CF 等待 | ✅ **完成（10-17 1455857）**：① 挪到 `overlay.apply()` 后 + warn；② 惰性登记实时 map（单测 35/35 锁）；③ 恒留 ≥1 标签页 + 反节流三件套（⇒ 不必 activate）；④ 清关记忆 30min ⇒ `delayMs` 1200。**实测：第二次起 13.4s → 1.2~2.4s / 60 卡 / 不弹窗**。附带：CF 放行绑 UA+TLS 指纹 ⇒ 清关 cookie 救不了直连（见 logs 10-17）|
| **`#487`** | **worker 求值 IPC/排队优化**（`#484` 分段计时定位的下一大头）：单次 eval 1.4ms 里 **IPC/排队 0.95ms（68%）**、装配 0.34ms、求值仅 0.078ms。候选：① `runEval` 无 Promise 时走同步路径（省每作业 microtask）；② 合流窗口比 `setImmediate` 更早；③ 去程/回程再合流；④ 评估 SAB 直回 | ⏳ 待开工：判据 = `bench-ipc2` 空脚本 0.66ms/eval → <0.35ms/eval ⇒ 爱淘 detail 进 <2s |
| **`#486`** | **`#482` 真机 UI 验证 + 桌面端通路判据**（本轮只验到了服务端与前端构建：SSE 帧流/输入回灌/harvest/`offscreen=true` 全过，但**浮层在真浏览器里的观感与交互没验**） | ⏳ 待开工：① 真机跑「发现页撞 CF ⇒ 浮层 ⇒ 点验证 ⇒ 自动重试」；② 桌面端已有 `WebContentsView` 内嵌 ⇒ 判「仍走内嵌 view」还是「统一走浮层」（判据 = cookie 能否回传服务端）|
| **`#484`** | **worker 求值「命名空间常量外提」**（`#480-b` 未达 <2s 的定向下一步）：单次 eval 固定开销 ~0.5ms 里编译只 0.005ms、全局快照 0.044ms，大头 = 每次重建 `javaNs`/`orgNs`（含 jsoup 桩 ~50 闭包）/`androidNs` + bindings 克隆 | 🔄 **部分完成（10-17）**：org/com/net/javax/Packages/jsoup 五个**无状态**命名空间已外提为 worker 模块级常量（`__ORG_NS`/`__PACKAGES_NS`/`__JSOUP_NS`），stateful 的 java/cookie/cache 仍按求值构造。**A/B 实测（同负载交替 3 轮取最小）3.60s vs 4.05s** ⇒ 省 0.17ms/eval（装配段 0.51→0.34ms/次）。★ **未达 <0.6s 判据**：worker 内分段计时 = **IPC/排队 0.95ms（68%）** · 装配 0.34ms（32%）· 求值只 0.078ms（6%）⇒ 下一大头是跨线程往返，挂 **#487** |
| **`#485`** | **live 文档体积回落到口径内**（`check:docs`）：`backlog.md` **8282**、`project-status.md` **5686**（口径 5000；backlog 在本轮前就已 6945 超标）⇒ 压缩**已归档**行（搬 `../archive/backlog-done-index.md` + 留指针），不动在办条目 | ⏳ 待开工 |
| **`#482`** | **Web 端内嵌验证窗**（用户 2026-10-17 口径：过 Cloudflare/验证码不要弹独立 Chrome，要在 Web 端内弹页面；`<iframe>` 被 CF 的 `X-Frame-Options` 拒 ⇒ 只能**服务端抓屏回传**。桌面端已有 `WebContentsView` 内嵌，**Web 纯浏览器端没有** | ✅ **完成（10-17 545cd61）**：**a** `verification.ts`（screencast 帧走 **SSE**（无 ws 依赖）+ `Input.*` 回灌 + 轮询前 3KB 判清关 + harvest）；**b** `VerificationOverlay.vue` + `verification-gate.ts`（按源去重）；**c** `/api/run` 带 `needVerification` ⇒ `runAction` 等浮层 ⇒ 自动重跑一次。★★ 不弹窗靠**启动参数** `--window-position=-3200,-2400`（CDP 常拿不到 `windowId` ⇒ 只靠它窗口真会弹）。实测（3885/13txt）：首帧 2.9s · 97KB/帧 · 输入 5 类全 200 · 回收 4 条含 `cf_clearance` · `offscreen=true`
> ✅ 已归档：`#469` 四季书屋登录语义 · `#470` 枫叶代理流式+点歌（真根因 `#470c`）· `#471` 听友M ChaCha20 · `#474` `Packages.org` · `#463`/`#464`/`#467`（§AZ）。更早见 done-index §M / §AF~§AY。

---

## 6. 待用户拍板（`D` 系列）

| 编号                 | 决断                                                                   | 状态                                          |
|-|-|-|
| **`D1`~`D9`** | **全部结案**：`D5`~`D7`=`#208` 三问答 **B/A/A**（`8fe474d`）· `D8`=探针片段外置 **B**（`d25f425`）· `D9`=存源归一 **A**（随 `#303`）· `D1`~`D4` 结案 | ✅ 编号仅防复用；新决断从 **`D12`** 起 |
| **`D12`** | **过期证书的源要不要开「按源忽略 TLS 校验」**（`#428` AGE 动漫）⇒ 用户拍板 **A**：加**按源**开关（单请求级 `rejectUnauthorized:false`，源管理里显式开 + 二次确认 + 警示色），**不碰全局 dispatcher** | ✅ 已落地（`#428`） |
| **`D13`** | 桌面端自带 Chromium（L4 渲染桥）⇒ 是否照 Legado WebView 语义做**常驻会话**：`shouldOverrideUrlLoading` 拦截 · 启动页改真 WebView · `loginUi/loginCheckJs` · `webJs/sourceRegex/callBackJs` ⇒ **A** 仅桌面增强 / **B** 服务端也上 CDP / **C** 不做 | ✅ 已落地 = **A+B**（`#453`~`#455`）：PC 内嵌 `WebContentsView` 常驻池 + 服务端 CDP 常驻会话（**web 端与 PC 实现全保留**，无 view 一律回落）。★ **2026-10-15 用户改判**：web 端「应用内过关」= CDP screencast **进本期基线**（原文「列为可选增量、不进本期基线」作废）⇒ 任务 **`#466`** |
| **`D14`** | **播放器页线路的嗅探口径**（`#462`；subyun 线列 1 / subm3u8 线列 12）：**A** 现状（只列当前那条）+ dock 写明 · **B** 整条线路的播放器页也列进 dock（点开才解开，代价 N 次解析）· **C** 现状 + 标注「此线路为播放器页，共 N 集」 | ✅ 已落地 = **A**（`#462`：dock 增「ⓘ 该线路为播放器页，仅列当前播放」；判据不动） |

---

## 7. 已定性 · **不做**

> ★ 5 条判据见 [`notes-collab.md`](notes-collab.md) §「已定性 · 不做」（发起前必看）。

---

## 8. 下一批顺序

→ **10-10~10-12**：`#151`/`#316`/`#385` 与 `#399`~`#425` + `D11` 结案 ⇒ done-index **§AF/§AM/§AN/§AO~§AT**（流程见 [handoff-trae](handoff-trae-2026-10-10.md)）。
→ **10-13~10-15 第四十四~七十三批**（`#432`~`#473`）：逐日见 [logs/](logs/) 的 `agent-changelog-2026-10-13*.md` / `-10-14*.md` / `-10-15*.md`；`#468`~`#473` 见 §5。
→ **下一批（在办）**：`#468`（阅读层最大化限宽，待复测）· `#472` 全量基线续跑 · `#476`（TTY 卡顿已修，待复测）· `#473` V6 收尾；其后 `#466` CDP screencast、`#465` 同源壳层渲染。
→ ★ **Trae 交接回来（2026-10-16 已验收）**：Trae 做到 `#464`~`#476`（用户 5 组复测 · TTY 卡死治理 · 媒体截断真因 · 基线基建 · header 抽 core），**第七十四批代码已成型但整批未提交**（意外中断）⇒ 验收修正：整批提交 + 补 project-status 10-16 行 · 本行 · memory（**登记 10-13~10-15 缺失**）· changelog 10-16 卷 1 末尾追加「验收修正」段 · bundle + dist 重建 ⇒ **需重启 3000**。剩余：`#472` 照 `notes-ops.md` Runbook 续跑 · `#475` 待用户给源 id · `#468①` 待复测 · `#473` · `#477` 待查。

---

## 9. 已归档索引

> 查历史编号 → [done-index](../archive/backlog-done-index.md)（按批次）· [full-20261006](../archive/backlog-full-20261006.md)（快照）· [changelog-history](../archive/backlog-changelog-history.md)。
> ★ **logs 命名**（用户 10-04 拍板）= `agent-changelog-<日期>.md`；旧 `202609`~`202612` **原样不动**，只追加。
