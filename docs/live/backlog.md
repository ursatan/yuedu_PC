# Backlog 挂账任务清单（**编号唯一源**）

> ★ **所有未完成事项的唯一编号源**（报编号即可：`做 #209` / `D9 选 A`）；其它 live 文档**只放指针** —— 两份清单必然漂移。
>
> **下一个可用号 = `#412`**（`#308`~`#411` 已登记）· **下一个可用决断号 = `D12`**（`D11` = 闸页过闸选型）。
>
> ★ 口径 = 目标 4500、**容忍 5000**；条目未删 —— 原文见 [done-index](../archive/backlog-done-index.md) / [full-20261006](../archive/backlog-full-20261006.md)。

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

| 编号         | 任务                                                                                                                 | 状态            | 归属         |
|-|-|-|-|
| **`#212`** | **本地书增强**：epub 内嵌图/封面 · umd/pdf/mobi/azw3 · 压缩包批量导入 · 每章字数 · 超长拆章 · txt `tocUrl` JS 净化（★ **刻意不执行外来脚本**） | ✅ 全步完成（Step1-4） | Phase4 |
> 引擎字段缺口 ⇒ 改看 [`capability-inventory.md`](capability-inventory.md)（含机器核对 `pnpm check:caps`）。

---

## 3. 引擎 / 归因（长期共线，按**缺陷类别**修）

| 编号         | 任务                                                                         | 状态               |
|-|-|-|
| **`#151`** | gatekeeper(SHA-256 PoW) 引擎全自动解证；得间腾讯 WAF 无放行通路 ⇒ 结案 | ✅ |
| **`#379`** | bzmanga：正文 403 已自动解；图片失败=源站 CDN 全失效，等源站 | ✅ |
| **`#380`** | worker 规则桥缺预置内容 ⇒ bindings 挂 `__yueduRuleContent` 下发 | ✅ |
| **`#381`** | rss jsLib 预下载 prime（curl 下载器 EBUSY） | ✅ |
| **`#382`/`#383`** | URL 中缀 `@js:` 全文扫描 ⇒ core `applyUrlRuleJs`（唯一实现） | ✅ |
| **`#384`** | gatekeeper 跨主机 302：origin 取 `resp.url`（跨主机剥 Cookie） | ✅ |

> 已归因/已交付：`#150`·`#194`·`#198`·`#199` —— 见 done-index §G。
> ✅ `#386`：封面域直连阻断 ⇒ core `net/system-proxy.ts` + `/api/network-proxy` + 设置页开关。


---

## 4. 工程 / 交付 / 合规

**本段无待办** —— `#216`（✅ 10-02）/ `#263`（✅ 10-06）均交付已归档（见 §9）。

---

## 5. 支线（用户 Add · 源实测 / Web 体验修正）

> **规则**：不建分支；做完即按 §0.2 归档（**写回主线编号**）。★ 已交付支线原文见 done-index。**只留进行中/待办。**

| 编号 | 任务 | 状态 |
|-|-|-|
| **`#217`/`#228`** | 本地书 `bookUrl`/`originName` + 重开取正文 500 ⇒ notes-local-book | ✅ |
| **`#315`** | 登录执行流程共享件下沉 core（`login-flow.ts`） | ✅ |
| **`#316`** | webdav-sync 并行抖动；用户拍板无 WebDAV 应用 ⇒ 结案 | ✅ 结案 |
| **`#320`~`#328`** | 已结案/定案（判例3·引擎修3·暂不做1）⇒ §L/§M | ✅ |
| **`#331`** | `source.putConcurrent` = `updateConcurrentRate` + 两引擎桩 | ✅ |
| **`#332`** | 双栈 DNS ⇒ core `net-agent.ts` 默认 dispatcher 加固；锁 2/2 | ✅ |
| **`#333`~`#347`**（除 `#342`） | jsoup 仿真 · 4xx 闸门 · jsLib 三形态 · lofter 登录 · 判例 ⇒ §M/§N | ✅ |
| **`#342`** | 苹果MCS 正文「暂无播放源」 | ✅ 由 `#360` 结案 |
| **`#348`~`#353`** | 凹凸吧 · 撤 `#345` · 桥回路 · 导入预览 · m3u8 嗅探 ⇒ §N/§O | ✅ |
| **`#354`** | qyyuapi 五源缺口 ⇒ §AG | ✅ |
| **`#355`~`#378`** | 嗅探 dock · RSS 直达 · AGE Referer · 源变量 · `java.connect` · LIVE 整表 · AIA · proxy 4xx ⇒ §O~§U | ✅ |
| **`#387`~`#390`** | RSS 登录要浏览器 · 不跟随重定向 · `{{}}` 拼值 · 登录关窗 · 桩去重 ⇒ §AH/§AI | ✅ |
| **`#391`~`#393`** | 页内 target 放行 · 应用内浏览器 · `browserKind` ⇒ §AJ | ✅ |
| **`#394`~`#395`** | 解析云二级解析 · LIVE 桥可见性过滤 ⇒ §AK | ✅ |
| **`#396`~`#398`** | LIVE 桥替换 · 登录 delta · `{{}}` getElements + Rhino let-TDZ ⇒ §AL | ✅ |
| **`#399`** | **RSS 阅读模式**：卡片直达、关闭回列表 + 按类型精简工具栏（选项弹窗保留） | ✅ 真机验证 |
| **`#400`** | `hexDecodeToString` 判据统一（worker 静默→抛错） | ✅ |
| **`#401`/`#402`** | 嗅探上限 60→999 · 移除阅读器浮动进度条 | ✅ 结案 |
| **`#403`** | `{{@@rule}}` 被当 JS 求值 ⇒ 模板串内 `##` 截断脚本（秀人集v26）；修：对齐上游 `isRule` 分流 ⇒ getString | ✅ |
| **`#404`** | **RSS 启动页**（`startHtml`）：引擎 `start` 动作 + `hasStartPage` + 发现页 iframe + `java` 桥（`open('sort')`/base64） | ✅ |
| **`#405`** | 咚漫发现页：卡片**无封面/塌缩** + 分类加载**全量**(2425)不分页 + 其余分类「无内容」 | ✅ ①封面 ②分类 已修（`#405①②`）；③全量属站点侧（需 WebView）· 用户 10-12 确认目录/正文正常 |
| **`#406`** | 快看漫画：目录 **0 章** | ✅ **内核修复**（`67626b0`）：规则桥 `java.getElements` 的 JSON 列表跨 worker 边界丢形状（L1=176 / worker=0 实证）；源侧另需 `chapterList` 以 `result;` 结尾 |
| **`#407`** | 漫神 / 永远漫画(优)：正文**只有一章** + 加载**占位图** | ✅ **源侧**已修（boodo `POST /api/comic/read/pics` 分页）；漫神实测出真图 · 只出占位图时回落原规则 |
| **`#408`** | **18AV WebView 型 RSS 收尾**：`data:;base64,…` 分类 URL 方案（URL 选项 `type` ⇒ 响应体字节 hex）+ `ruleContent` 整页 JS 页面桥（`importScriptAwait`/`playu`/`java.openVideoPlayer`） | ✅ 落地（真机复验：hex ✅ 生效）· 列表仍 0 条 ⇒ 转 `#409` + 站点侧闸 |
| **`#409`** | **`StrResponse.headers()` 补 okhttp Headers 方法面**（`values/get/names/size`）：L1 `syncHttp` 与 worker `strResponse` 此前给普通对象 ⇒ `java.connect(u).headers().values('Set-Cookie')` 抛 `is not a function`（18AV `rrcheck` 过 18+ 声明闸即此用法；语料 3 处/2 源） | ✅ `4d9e939` · 锁 3/3（纯函数 + L1 + worker） |
| **`#410`** | `cookie.setWebCookie(url, ck)` **未实现** ⇒ 静默兜底（违反铁律 4）；18AV `rrcheck` 用到 | ✅ `ff3f41a`：落点=源级 CookieStore（本仓无 WebView，有意超集）· 判据唯一实现含 `@js:` 语义 · **cookie 未知方法不再静默** · 锁 4/4（L1+worker） |
| **`#411`** | **`java.importScript / cacheFile / readTxtFile / deleteFile` 全未实现**（stub 里 4 个 key 零命中）。18AV `loginUi` 的第一项名就是 `ArtPlayer V${java.importScript('.../artplayer.js').match(/artplayer.js.*v(.+)/i)[1]}` ⇒ `''.match()=null` ⇒ `null[1]` **抛 TypeError** ⇒ **整个 loginUi 求值失败、字段数组为空** ⇒ 登录对话框静默退化成「打开登录窗口」 | ⏳ 待办（上游 `JsExtensions.kt:455-462`：http ⇒ cacheFile 取文本、空内容**抛** NoStackTraceException）· 附带：`loginUi` 求值失败必须留痕 + 在对话框显示原因 |
| **`D11`** | **闸页（如 18AV「年满18岁声明」）过闸方式选型**：**A** 弹浏览器人工过闸（现有「打开登录窗口」+ Cookie 回传）· **B** 静默过闸（引擎用渲染层自动点「同意」→ 收 Set-Cookie → 重放原请求）· **C** A+B（默认先静默，失败再弹） | ⏳ **等用户拍板** |

> ✅ **`#333`~`#343` 深夜批已归档**（`#335`/`#336` 页内导航 · `#337` 封面 grid · `#343` 唤起导入）⇒ 原文见 done-index §M。

---

## 6. 待用户拍板（`D` 系列）

| 编号                 | 决断                                                                   | 状态                                          |
|-|-|-|
| **`D1`~`D9`** | **全部结案**：`D5`~`D7`=`#208` 三问答 **B/A/A**（`8fe474d`）· `D8`=探针片段外置 **B**（`d25f425`）· `D9`=存源归一 **A**（随 `#303`）· `D1`~`D4` 结案 | ✅ 编号仅防复用；新决断从 **`D11`** 起 |

---

## 7. 已定性 · **不做**

> ★ 5 条判据见 [`notes-collab.md`](notes-collab.md) §「已定性 · 不做」（发起前必看）。

---

## 8. 下一批顺序

→ **10-10 拍板**：`#151`/`#316`/`#385` 结案 · `#332` ✅ 用户侧已修 · `#383` ✅。
> ★ Trae 接手（10-10）：流程见 [handoff-trae](handoff-trae-2026-10-10.md)；编号纪律不变。
→ **10-11 Trae 交接**：`#399`~`#404` 已落地（`#400` hex ✅ · `#404` 启动页 ✅）。余 `#405`~`#408`。改 core/server/web ⇒ **重启 3000**。

---

## 9. 已归档索引

> 查历史编号 → [done-index](../archive/backlog-done-index.md)（按批次）· [full-20261006](../archive/backlog-full-20261006.md)（快照）· [changelog-history](../archive/backlog-changelog-history.md)。
> ★ **logs 命名**（用户 10-04 拍板）= `agent-changelog-<日期>.md`；旧 `202609`~`202612` **原样不动**，只追加。
