# Backlog 挂账任务清单（**编号唯一源**）

> ★ **所有未完成事项的唯一编号源**（报编号即可：`做 #209` / `D9 选 A`）；其它 live 文档**只放指针** —— 两份清单必然漂移。
>
> **下一个可用号 = `#408`**（`#308`~`#407` 已登记）· **下一个可用决断号 = `D11`**。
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
| **`#151`** | **`#83` 站点挑战自动升级**：gatekeeper（包子）= SHA-256 PoW，引擎全自动解证；得间 = 腾讯 WAF **无放行通路**（wechat 接口被锁，引擎侧不可解）⇒ 用户 10-10 拍板**结案** | ✅ 结案 |
| **`#379`** | bzmanga 全家取证：正文 403 = gatekeeper 同款已自动解（真引擎 200）；图片失败 = 源站 CDN 全失效（边缘 ECONNREFUSED + bzmh.net ENOTFOUND），等源站 | ✅ |
| **`#380`** | **worker 规则桥缺预置内容**：`@js:` 不先 `java.setContent` 直接 `java.getElements` ⇒ 空内容求值恒空。修：bindings 挂 `__yueduRuleContent` 下发、worker 预置 | ✅ |
| **`#381`** | **rss jsLib 预下载（prime）**：curl 子进程下载器 EBUSY 恒败 ⇒ `Get` 未定义。修：`primeJsLib` 挂 `prepare()` 六入口公共第一步 | ✅ |
| **`#382`** | **URL 中缀 `@js:` 不求值**（上游 `analyzeJs` = `JS_PATTERN` 全文扫描；本仓只认开头 ⇒ 整条被当 URL）：修 core `applyUrlRuleJs` ⇒ 见 done-index §AD · logs 第二十七批 | ✅ |
| **`#384`** | **gatekeeper 跨主机 302 两连坑**（bzmgcn 302 → 镜像；403 来自镜像）：origin 按原 URL ⇒ binding 失败；fetch 跨主机**剥 Cookie** ⇒ 重放 403。修：origin 取 `resp.url` ⇒ §AE | ✅ |
| **`#383`** | legado URL 构造 `startsWith('@js:')` ⇒ 中缀 `@js:`（qyyuapi `Movieffm@js:`…``）整条被当普通 URL。修：判据换 core `applyUrlRuleJs`（全文扫描，`#382` 唯一实现）。锁 3/3 | ✅ |

> 已归因/已交付：`#150`（分段基线 479）· `#194`（假死=事件循环阻塞）· `#198`（元凶 rmSync）· `#199` —— 见 done-index §G。
> ✅ `#386`：封面域 104.26 段直连阻断（浏览器走系统代理可达）⇒ core `net/system-proxy.ts` + `GET/PUT /api/network-proxy` + 设置页开关。hosts 留备用。


---

## 4. 工程 / 交付 / 合规

**本段无待办** —— `#216`（✅ 10-02）/ `#263`（✅ 10-06）均交付已归档（见 §9）。

---

## 5. 支线（用户 Add · 源实测 / Web 体验修正）

> **规则**：不建分支；做完即按 §0.2 归档（**写回主线编号**）。★ 已交付支线原文见 done-index。**只留进行中/待办。**

| 编号 | 任务 | 状态 |
|-|-|-|
| **`#217`/`#228`** | 本地书 `bookUrl`/`originName` 一致性 + 重开取正文 500 ⇒ 见 [`notes-local-book.md`](notes-local-book.md) | ✅ |
| **`#315`** | 登录**执行流程**共享件下沉 core（`login-flow.ts`：早退/表单闸门/拼脚本/错误定性），两引擎接线 | ✅ 本轮 |
| **`#316`** | `apps/server` `webdav-sync` 用例在 `pnpm -r test` **并行**下抖动；单独跑 **12/12**。用户 10-10 拍板：**目前无 WebDAV 应用，后续有需要再解决** ⇒ 结案 | ✅ 结案 |
| **`#320`~`#328`** | 已结案/定案（判例 3 · 引擎修 3 · 暂不做 1）⇒ 见 done-index §L/§M | ✅ 10-07/08 |
| **`#331`** | `source.putConcurrent(v)` = `updateConcurrentRate`（运行期改限频，BaseSource.kt:401）；core 新增 + 两引擎桩 + worker RPC 接线 | ✅ 本轮 |
| **`#332`** | 双栈 DNS + IPv6 黑洞 ⇒ Happy Eyeballs「四地址整体等 10s」：修 core `net-agent.ts` 默认 dispatcher `Agent({autoSelectFamily:false})`，加载即装；锁 2/2 | ✅ |
| **`#333`~`#347`**（除 `#342`） | 已归档（jsoup 仿真 · 4xx 闸门 · jsLib 三形态 · RSS 媒体 · lofter 登录 · 页内导航 · 判例）⇒ §M/§N | ✅ |
| **`#342`** | 苹果MCS·影视小说聚合正文「暂无播放源」—— 取证 ruleContent/播放源解析 | ✅ 由 **`#360`** 结案 |
| **`#348`~`#353`** | 已归档（凹凸吧自错 · 撤 `#345` · 桥回路 · 导入预览 · m3u8 嗅探）⇒ §N/§O | ✅ |
| **`#354`** | qyyuapi 五源缺口：选线路刷新分类 + `loginUi` 重排 + `action:browser` 开窗 ⇒ §AG | ✅ |
| **`#355`~`#378`** | 已归档（嗅探 dock · RSS 直达 · AGE Referer · 源变量 UI · `java.connect` 8 件 · 视口桥 · LIVE 整表 · AIA · proxy 4xx）⇒ §O~§U | ✅ |
| **`#387`~`#390`** | RSS 登录要浏览器 · 不跟随重定向 · `@js:` 段 `{{}}` 拼值 · 登录 ✓ 关窗 · worker java 桩去重 ⇒ §AH/§AI（`#389` 真机✅） | ✅ |
| **`#391`~`#393`** | 页内 target 放行（选集就地换集）· 应用内浏览器 + 导入宿主搬出门控 · `browserKind` 分两通道 ⇒ §AJ | ✅ |
| **`#394`~`#395`** | 解析云二级解析（`/api/media-resolve`）· LIVE 桥可见性过滤 ⇒ §AK | ✅ |
| **`#396`~`#398`** | LIVE 桥替换 · 登录 delta · `{{}}` getElements + Rhino let-TDZ ⇒ §AL | ✅ |
| **`#399`** | **RSS 阅读模式**：卡片直达、关闭回列表 + 按类型精简工具栏（选项弹窗保留） | ✅ 真机验证 |
| **`#400`** | `hexDecodeToString` 判据统一（worker 静默→抛错） | ✅ |
| **`#401`/`#402`** | 嗅探上限 60→999 · 移除阅读器浮动进度条 | ✅ 结案 |
| **`#403`** | `{{@@rule}}` 被当 JS 求值 ⇒ 模板串内 `##` 截断脚本（秀人集v26）；修：对齐上游 `isRule` 分流 ⇒ getString | ✅ |
| **`#404`** | **18AV（WebView 型 RSS）**：`startHtml` 启动页渲染 + 登录页加载 + `ruleContent`/`injectJs` 页面 JS 语义 | 🔧 本轮 |
| **`#405`** | 咚漫发现页：卡片**无封面/塌缩** + 分类加载**全量**(2425)不分页 + 其余分类「无内容」 | ⏳ 待办 |
| **`#406`** | 快看漫画：目录 **0 章** | ⏳ 待办 |
| **`#407`** | 漫神 / 永远漫画(优)：正文**只有一章** + 加载**占位图** | ⏳ 待办 |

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
→ **10-11 Trae 交接**：`#399`/`#401`/`#402` ✅ · `#400` 部分（hex 判据统一 ✅，余 `startHtml`/登录页/18AV 取证）。改 core ⇒ **重启 3000**。

---

## 9. 已归档索引

> 查历史编号 → [done-index](../archive/backlog-done-index.md)（按批次）· [full-20261006](../archive/backlog-full-20261006.md)（快照）· [changelog-history](../archive/backlog-changelog-history.md)。
> ★ **logs 命名**（用户 10-04 拍板）= `agent-changelog-<日期>.md`；旧 `202609`~`202612` **原样不动**，只追加。
