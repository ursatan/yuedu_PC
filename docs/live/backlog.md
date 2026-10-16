# Backlog 挂账任务清单（**编号唯一源**）

> ★ **所有未完成事项的唯一编号源**（报编号即可：`做 #209` / `D9 选 A`）；其它 live 文档**只放指针** —— 两份清单必然漂移。
>
> **下一个可用号 = `#485`**（`#308`~`#484` 已登记，#480/#482 以 a/b/c 子阶段推进）· **下一个可用决断号 = `D15`**（`D11`=**C**；`D12`=**A**；`D13`=**A+B**；`D14`=**A**）。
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
| **`#480`** | **Web 端浏览流畅度**（用户实测：发现页→卡片→详情→目录→正文每步都慢，legado App 秒开；含 CMS 源也不顺滑）：先测量归因（两跳架构 / 前端串行瀑布 / 引擎开销 / 缓存缺失），再按因施治 | 🔄 **进行中（10-16）**：✅断连 abort 引擎 + home/category TTL 缓存（冷 1454ms→命中 15-20ms）+ data-persist 异步化（3.3s→276ms）。**微基准定位**（`engine-legado/src/__tests__/bench-toc.mts`，爱淘 1310 章）：L1 求值全程仅 **0.6s**（构造 0.001ms/章 · 纯 JSON 0.06ms/章）⇒ 7.2s 大头 = **每章 JS 经 L2 worker 的 IPC 往返**（chapterUrl 签名脚本 + updateTime 模板，1310×2 次）⇒ **拆阶段推进**：**a ✅ 完成（10-17 af69221）**：有界并发流水线（TOC_EVAL_CONC=8），爱淘 1310 章 detail **7.2s → 4.07s**；教训=无界 Promise.all 会假超时雪崩（eval 预算从提交计时，排队算进去）；**b ✅ 完成（10-17 1455857）**：真批量 IPC（worker 合流批次，默认 32/批）+ `TOC_EVAL_CONC` 8→16；**实测纠偏**：池 4→16 几乎无效（1.80→1.65s）⇒ 卡的是**消息条数**不是并行度；批量后 conc=8 1.72→1.54s / conc=32 1.72→1.36s，并发 16 最优（1.41s）·24 回退。★ **未达 <2s**：JS 求值段只从 1.6s 降到 ~1.4s，剩 ~0.5ms/eval 的固定开销在「worker 内每次求值的命名空间装配 + 全局快照（0.044ms/次）+ IPC 克隆」，编译本身只占 0.005ms ⇒ 再往下必须动**命名空间常量外提**（挂 **#484**）；**c** 基线抽查回归（待跑）|
| **`#481`** | **引擎遇反爬自动转常驻会话渲染重放并回收 cookie**（用户 2026-10-16 拍板）：browse 撞反爬 ⇒ 自动用 CDP 常驻会话渲染重放，会话 cookie 回收进源 CookieJar —— 三件套从「登录工具」变「引擎能力」。接线点 = `makeContext` 的 ctx.http 包装层（与 `allowInsecureTls` 同手法，三引擎+worker 全覆盖） | ✅ **完成（10-16 43545ae）**：403/503 + WAF 特征页（cloudflare 挑战/人机验证/请开 JS）⇒ 常驻会话渲染重放 + pickLoginCookies 回收落 COOKIES_FILE；护栏 = 每 URL 10 分钟一次/上限 500/`YUEDU_ANTIBOT_REPLAY=0` 可关。**待真站实测**（需找一个 403 WAF 站观察重放日志）|；**10-17 增强**：判据放宽（403/503+弱特征 或 任意状态+CF 强特征）· 每URL 10 分钟去重 · catch 留痕（首版静默吞渲染失败=「点击无响应」真因之一）· 会话惰性 ⇒ acquire 拉有头 Chrome · `delayMs:6500` 同渲染内等 CF 跳转（分两次渲染无效，实测 39 字节空白页）· `activate:true` 渲染 tab 前台（后台 tab 被 Chrome 节流）· closeBlankTabs 收空白 tab。**实测：138阅读网 13txt.net 60 卡打通**（首渲 39 字节空白 → 修 delayMs 后自动过 CF）
| **`#483`** | **反爬重放「一次清关、后续静默」**（138阅读网 13txt.net 真站实测暴露四处缺陷）：① **cookie 恢复早于源注册** ⇒ `setSourceCookies` 静默 return false ⇒ 重启后回收的 `cf_clearance` 全丢；② **cookie store 抓快照**（`makeCookieStore` 拿游离 `{}`）⇒ 重放中途回收的 cookie 本次与后续请求都看不见；③ **收尾关掉最后一个标签页** ⇒ Chromium 整只退出 ⇒ 每次切分类/点卡片都重新拉起浏览器（「弹一次、闪一下又关」）；④ 每 URL 都从 6.5s 完整 CF 等待走一遍 ⇒ 每步 9s `[stall]` | ✅ **完成（10-17 1455857）**：① 恢复挪到 `overlay.apply()` 之后 + 未注册源 warn；✅② `makeCookieStore` 改惰性登记实时 map；✅③ `closeBlankTabs`/`closeRenderTarget` 恒留 ≥1 标签页；✅④ 主机级「已清关」记忆（30min）⇒ 后续重放 `delayMs 1200` + 不 activate + 启动加反节流三件套（`--disable-background-timer-throttling` 等）。**实测附带发现**：CF 放行绑 UA/TLS 指纹（源自带 Android Chrome UA 直连恒 403，中性 UA+clearance 才 200）⇒ 清关 cookie 不一定能救直连，故保留「热会话短等待重放」兜底 |
| **`#484`** | **worker 求值「命名空间常量外提」**（`#480-b` 实测定向下一步）：单次 eval 固定开销 ~0.5ms 里，编译只占 0.005ms（可忽略）、**全局快照 `Reflect.ownKeys` 0.044ms**、其余 ≈ 每次求值重建 `javaNs`/`orgNs`（含 `__yueduJsoup()` 的 ~50 个闭包）/`androidNs` 三个命名空间 + bindings 结构化克隆 | ⏳ 待开工：把**与绑定无关**的命名空间提到 worker 模块级只建一次（stateful 的 `getString/setContent/cache/cookie` 仍按求值构造，用 Proxy 兜底回落）；判据 = `bench-ipc`（1310×2）从 1.41s 降到 <0.6s ⇒ 爱淘 detail 才有望进 <2s |
| **`#482`** | **Web 端内嵌验证窗**（用户 2026-10-17 口径：过 Cloudflare/验证码不要弹独立 Chrome，要在 Web 端内弹页面）：通路 = 常驻会话 CDP **screencast 帧** 经 WebSocket 推前端 canvas + 输入事件回传；接线：antibot-replay 需人工时响应/查询端点带 `needVerification` ⇒ 前端弹内嵌验证浮层 ⇒ 完成回调后自动重试原请求。桌面端已有 WebContentsView 内嵌（embedded-webview），**Web 纯浏览器端没有**（iframe 被 CF X-Frame-Options 拒） | ⏳ 拆阶段：**a** 服务端 screencast 帧推送（ws 端点 + `needVerification` 状态）；**b** 前端验证浮层（canvas + 输入回传 CDP Input）；**c** 接线（发现页 0 卡 ⇒ 弹浮层 ⇒ 完成回调自动重试）|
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
