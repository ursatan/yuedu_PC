# Backlog 挂账任务清单（**编号唯一源**）

> ★ **所有未完成事项的唯一编号源**（报编号即可：`做 #209` / `D9 选 A`）；其它 live 文档**只放指针** —— 两份清单必然漂移。
>
> **下一个可用号 = `#462`**（`#308`~`#461` 已登记）· **下一个可用决断号 = `D14`**（`D11`=**C**；`D12`=**A**；`D13`=**A+B**）。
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

> **规则**：不建分支；做完即按 §0.2 归档（**写回主线编号**）。★ 已交付支线原文见 done-index。**只留进行中/待办。**

| 编号 | 任务 | 状态 |
|-|-|-|
| **`#453`~`#459`**（`D13` = **A+B**） | 真浏览器**常驻会话**全链（CDP + `WebContentsView` 池 + 内嵌 view + cookie 回传）· 渲染专用 tab/8s 预算 · 三浮层 **Esc 层级栈** · RSS 图集放开图高上限 | [logs-3](logs/agent-changelog-2026-10-14-3.md) · [logs-4](logs/agent-changelog-2026-10-14-4.md) | `#452` |
| **`#460`** | ① 工坊**新建 RSS 源 JSON 保真**（草稿给足默认值 + 真类型、setter 加 `TYPED_FIELDS`；原先 `true`/`0` 变字符串、`type` 没键 ⇒ 判据静默失效）；② **卡死取证看门狗**（主线程心跳 + 在飞动作 ⇒ `[stall]` 落 cmd 与 `data/stall-report.log`）；③ `#459` 复测 **V1~V5 结案**、V6 仍复现（本地做不出复现⇒先交判据设施） | [logs-15](logs/agent-changelog-2026-10-15.md) | `#452` |
| **`#461`** | 新建 **legado 书源**同款补齐（照上游 `BookSource.kt` 主构造器给足非 null 默认值 + 真类型 + 契约序，不收运行期度量 `respondTime`）· **`YueDu-portable.exe` 重打**（重打 = dist+bundle+exe 三件） | [logs-15](logs/agent-changelog-2026-10-15.md) | `#460` |

> ✅ 已归档：`#333`~`#343`（页内导航/封面 grid/唤起导入，§M）· `#399`~`#452`（RSS 阅读模式 · 18AV · 七猫 SPA · 按源 TLS · 嗅探并行 · 千白羽 4 按钮 · 与 Legado 对齐，§AF/§AM/§AN/§AO~§AT）。

---

## 6. 待用户拍板（`D` 系列）

| 编号                 | 决断                                                                   | 状态                                          |
|-|-|-|
| **`D1`~`D9`** | **全部结案**：`D5`~`D7`=`#208` 三问答 **B/A/A**（`8fe474d`）· `D8`=探针片段外置 **B**（`d25f425`）· `D9`=存源归一 **A**（随 `#303`）· `D1`~`D4` 结案 | ✅ 编号仅防复用；新决断从 **`D12`** 起 |
| **`D12`** | **过期证书的源要不要开「按源忽略 TLS 校验」**（`#428` AGE 动漫）⇒ 用户拍板 **A**：加**按源**开关（单请求级 `rejectUnauthorized:false`，源管理里显式开 + 二次确认 + 警示色），**不碰全局 dispatcher** | ✅ 已落地（`#428`） |
| **`D13`** | 桌面端自带 Chromium（L4 渲染桥）⇒ 是否照 Legado WebView 语义做**常驻会话**：`shouldOverrideUrlLoading` 拦截 · 启动页改真 WebView · `loginUi/loginCheckJs` · `webJs/sourceRegex/callBackJs` ⇒ **A** 仅桌面增强 / **B** 服务端也上 CDP / **C** 不做 | ✅ 已落地 = **A+B**（`#453`~`#455`）：PC 内嵌 `WebContentsView` 常驻池 + 服务端 CDP 常驻会话（**web 端与 PC 实现全保留**，无 view 一律回落）；web 端「应用内过关」= CDP screencast 列为可选增量，**不进本期基线** |
| **`D14`** | **播放器页线路的嗅探口径**（`#462`；subyun 线列 1 / subm3u8 线列 12）：**A** 现状（只列当前那条）+ dock 写明 · **B** 整条线路的播放器页也列进 dock（点开才解开，代价 N 次解析）· **C** 现状 + 标注「此线路为播放器页，共 N 集」 | ⏳ **待拍板**（判据见 [logs-15](logs/agent-changelog-2026-10-15.md) §六十八 (C)） |

---

## 7. 已定性 · **不做**

> ★ 5 条判据见 [`notes-collab.md`](notes-collab.md) §「已定性 · 不做」（发起前必看）。

---

## 8. 下一批顺序

→ **10-10/12**：`#151`/`#316`/`#385` 结案 · `#399`~`#425` + `D11` 结案 ⇒ done-index **§AF/§AM/§AN/§AO~§AT**（流程见 [handoff-trae](handoff-trae-2026-10-10.md)）。
→ **10-13 第四十四~五十四批**（`#432`~`#443`）：详见 [logs-10-13](logs/agent-changelog-2026-10-13-2.md)。

→ **10-14 第五十五~六十批**（`#444`~`#449`）：报文按 `e.source` 过滤 · `.json` 一键导入 · 千白羽 4 按钮 · `java.downloadFile` · 同站交源规则 · 受控 `ajaxAwait`。详见 [logs-14](logs/agent-changelog-2026-10-14.md) / [logs-14-2](logs/agent-changelog-2026-10-14-2.md)。

→ **10-14 第六十一/六十二批**（`#450`~`#452`，与 Legado 对齐）：正文跳转 **http/https 默认放行**（源声明才拦）· 封面解密 `result=InputStream`（老安卓 `readAllBytes()` 无效 ⇒ 两端通用 `.decrypt(result)`）· 七猫 `ruleArticles` 明文守卫 · `@text` 在 `<script>` 上恒空（通用写法 `@html`）。详见 [logs-3](logs/agent-changelog-2026-10-14-3.md)。

→ **10-14 第六十三批**（`#453`~`#456`，`D13` = **A+B**）：服务端 CDP **常驻会话**（`browser-session.ts` + **L3:常驻** + `sourceId` 契约 + `/api/sessions/*`）· 桌面 **`WebContentsView` 常驻池**（按会话键复用 + 内嵌导航 IPC）· 前端 `embedded-webview` + `InAppBrowser` view 模式 · **内嵌 view cookie 回传**（`#456`）。详见 [logs-3 §六十三](logs/agent-changelog-2026-10-14-3.md)。

→ **10-14 第六十四~六十六批**（`#457`~`#459`）：源仓库导入回归（补丁只对真文档生效）· 发现页切分类超时（桌面桥同键串行 + 不抢 pinned view）· 渲染**专用后台 tab + 8s 预算** · 三浮层 **Esc 层级栈** · RSS 图集放开图高上限。详见 [logs-4](logs/agent-changelog-2026-10-14-4.md)。

→ **10-15 第六十七批**（`#460`）：工坊新建 RSS 源 **JSON 保真** · **卡死取证看门狗**（主线程心跳 + 在飞动作）。详见 [logs-15](logs/agent-changelog-2026-10-15.md)。

---

## 9. 已归档索引

> 查历史编号 → [done-index](../archive/backlog-done-index.md)（按批次）· [full-20261006](../archive/backlog-full-20261006.md)（快照）· [changelog-history](../archive/backlog-changelog-history.md)。
> ★ **logs 命名**（用户 10-04 拍板）= `agent-changelog-<日期>.md`；旧 `202609`~`202612` **原样不动**，只追加。
