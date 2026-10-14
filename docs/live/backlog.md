# Backlog 挂账任务清单（**编号唯一源**）

> ★ **所有未完成事项的唯一编号源**（报编号即可：`做 #209` / `D9 选 A`）；其它 live 文档**只放指针** —— 两份清单必然漂移。
>
> **下一个可用号 = `#456`**（`#308`~`#455` 已登记）· **下一个可用决断号 = `D13`**（`D11` 已结案=**C**；`D12` 已落地=**A**；`D13` 已落地=**A+B**，见 `#453`~`#455`）。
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

> 已交付：`#151`（gatekeeper PoW 全自动解证）· `#379`（bzmanga 图片=源站 CDN 失效）· `#380`（worker 规则桥预置内容）
> · `#381`（rss jsLib prime）· `#382`/`#383`（URL 中缀 `@js:` 全文扫描）· `#384`（gatekeeper 跨主机 302 剥 Cookie）
> · `#386`（封面域直连阻断 ⇒ system-proxy + 设置页开关）⇒ 原文见 done-index §G / §N。


---

## 4. 工程 / 交付 / 合规

**本段无待办** —— `#216`（✅ 10-02）/ `#263`（✅ 10-06）均交付已归档（见 §9）。

---

## 5. 支线（用户 Add · 源实测 / Web 体验修正）

> **规则**：不建分支；做完即按 §0.2 归档（**写回主线编号**）。★ 已交付支线原文见 done-index。**只留进行中/待办。**

| 编号 | 任务 | 状态 |
|-|-|-|
| **`#217`~`#398`**（除已单列者） | 本地书 · webdav · jsoup 仿真 · 嗅探 dock · 源变量 · LIVE 整表/桥 · 页内浏览器 ⇒ **§L~§AL / §AG** | ✅ 原文见 done-index |
| **`#399`~`#452`**（第三十八~六十二批） | RSS 阅读模式/启动页 · 18AV 登录与过闸 · 七猫 SPA · LOFTER 归零 · `decodeImage` · 按源 TLS · 嗅探并行/91视频 · 滚动桥 · 正文定高自滚 · 入架即缓存 + 继承进度 · 代理字符集 · 内联 `data:image` 解密 · 千白羽 4 按钮 · `java.downloadFile` · **同站页面交源规则**（`#448`）· **`shouldOverrideUrlLoading` + 受控 `ajaxAwait`**（`#449`）· **与 Legado 对齐**（`#450`~`#452`） | ✅ 详见 done-index **§AF/§AM/§AN/§AO~§AT** · [logs-14](logs/agent-changelog-2026-10-14.md) | `#398` |
| **`#453`~`#455`**（第六十三批 · `D13` = **A+B**） | **真浏览器常驻会话**：① 服务端 `browser-session.ts`（CDP 常驻 + 事件订阅 + 按 `src:<id>` 隔离 + TTL 5min + `render`）· `browser-login` 改薄封装 · `renderer` 加 **L3:常驻** · 契约加可选 `sourceId`（`hub.makeContext` **唯一注入点**）· 新 `/api/sessions/*`；② 桌面 `lib-webview-pool` + `main.js` 按会话键复用 `WebContentsView` + 内嵌导航 IPC（`will-navigate` **只拦不判**）；③ 前端 `embedded-webview` + `InAppBrowser` view 模式 + `fetchWebDoc` 有会话优先真浏览器取页。**回落全保留**（iframe/窗口/`proxy`） | 见 logs | `#452` |

> ✅ **`#333`~`#343` 深夜批已归档**（`#335`/`#336` 页内导航 · `#337` 封面 grid · `#343` 唤起导入）⇒ 原文见 done-index §M。

---

## 6. 待用户拍板（`D` 系列）

| 编号                 | 决断                                                                   | 状态                                          |
|-|-|-|
| **`D1`~`D9`** | **全部结案**：`D5`~`D7`=`#208` 三问答 **B/A/A**（`8fe474d`）· `D8`=探针片段外置 **B**（`d25f425`）· `D9`=存源归一 **A**（随 `#303`）· `D1`~`D4` 结案 | ✅ 编号仅防复用；新决断从 **`D12`** 起 |
| **`D12`** | **过期证书的源要不要开「按源忽略 TLS 校验」**（`#428` AGE 动漫）⇒ 用户拍板 **A**：加**按源**开关（单请求级 `rejectUnauthorized:false`，源管理里显式开 + 二次确认 + 警示色），**不碰全局 dispatcher** | ✅ 已落地（`#428`） |
| **`D13`** | 桌面端自带 Chromium（L4 渲染桥）⇒ 是否照 Legado WebView 语义做**常驻会话**：`shouldOverrideUrlLoading` 拦截 · 启动页改真 WebView · `loginUi/loginCheckJs` · `webJs/sourceRegex/callBackJs` ⇒ **A** 仅桌面增强 / **B** 服务端也上 CDP / **C** 不做 | ✅ 已落地 = **A+B**（`#453`~`#455`）：PC 内嵌 `WebContentsView` 常驻池 + 服务端 CDP 常驻会话（**web 端与 PC 实现全保留**，无 view 一律回落）；web 端「应用内过关」= CDP screencast 列为可选增量，**不进本期基线** |

---

## 7. 已定性 · **不做**

> ★ 5 条判据见 [`notes-collab.md`](notes-collab.md) §「已定性 · 不做」（发起前必看）。

---

## 8. 下一批顺序

→ **10-10 拍板**：`#151`/`#316`/`#385` 结案 · `#332` ✅ 用户侧已修 · `#383` ✅。
> ★ Trae 接手（10-10）：流程见 [handoff-trae](handoff-trae-2026-10-10.md)；编号纪律不变。
→ **10-11/12 Trae 批次**：`#399`~`#425` + `D11` 结案 ⇒ done-index **§AF**（`#426`~`#429` ⇒ **§AM**；`#432`~`#438` ⇒ **§AN/§AO~§AT**）。
→ **10-13 第四十四~五十四批**（`#432`~`#443`）：LOFTER `deviceid` · 91视频嗅探/全黑 · 滚动桥 · 正文定高自滚 · 入架即缓存 · `decodeImage` 移植/图片密文解密 · 继承进度 · 启动页四修 · 嗅探候选/选集 · 代理字符集 · 内联 `data:image` · 桥认真图 ⇒ 详见 [logs-10-13](logs/agent-changelog-2026-10-13-2.md)。

→ **10-14 第五十五~六十批**（`#444`~`#449`）：报文按 `e.source` 过滤 · `.json` 一键导入 · 实体收尾 · 千白羽 4 按钮 · 落盘位 `java.downloadFile` · 同站页面交源规则 · 受控 `ajaxAwait` + `shouldOverrideUrlLoading`。详见 [logs-14](logs/agent-changelog-2026-10-14.md) / [logs-14-2](logs/agent-changelog-2026-10-14-2.md)。

→ **10-14 第六十一/六十二批**（`#450`~`#452`，与 Legado 对齐）：正文跳转 **http/https 默认放行**（源声明才拦）· 封面解密 `result=InputStream`（老安卓 `readAllBytes()` 无效 ⇒ 两端通用 `.decrypt(result)`）· 七猫 `ruleArticles` 明文守卫 · `@text` 在 `<script>` 上恒空（通用写法 `@html`）。详见 [logs-3](logs/agent-changelog-2026-10-14-3.md)。

→ **10-14 第六十三批**（`#453`~`#455`，`D13` = **A+B** 真浏览器常驻会话）：服务端 CDP **常驻会话**（`browser-session.ts` + **L3:常驻** + `sourceId` 契约注入 + `/api/sessions/*`）· 桌面 **`WebContentsView` 常驻池**（渲染桥按会话键复用 + 内嵌导航 IPC + `will-navigate` 只拦不判）· 前端 `embedded-webview` 接入 + `InAppBrowser` view 模式；**web/PC 旧实现全保留**（无 view ⇒ 回落 iframe / 一次性窗口 / `/api/proxy`）。详见 [logs-3 §六十三](logs/agent-changelog-2026-10-14-3.md)。

---

## 9. 已归档索引

> 查历史编号 → [done-index](../archive/backlog-done-index.md)（按批次）· [full-20261006](../archive/backlog-full-20261006.md)（快照）· [changelog-history](../archive/backlog-changelog-history.md)。
> ★ **logs 命名**（用户 10-04 拍板）= `agent-changelog-<日期>.md`；旧 `202609`~`202612` **原样不动**，只追加。
