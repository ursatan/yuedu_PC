# Backlog 挂账任务清单（**编号唯一源**）

> ★ **所有未完成事项的唯一编号源**（报编号即可：`做 #209` / `D9 选 A`）；其它 live 文档**只放指针** —— 两份清单必然漂移。
>
> **下一个可用号 = `#468`**（`#308`~`#467` 已登记）· **下一个可用决断号 = `D15`**（`D11`=**C**；`D12`=**A**；`D13`=**A+B**；`D14`=**A**）。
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
| **`#464`** | ① **V7 登录浮层**：点浮层外/点源列表不关（照 `#459` 三浮层口径，只认关闭按钮 + Esc）· ② `java.upLoginData` 通道（修 18AV「获取网址」不回填）· ③ `java.head/get/post` **坏地址必须抛**（上游 `Jsoup.connect` 语义，源靠它做默认域名兜底） | ⏳ 本轮在办 |
| **`#463`** | ① RSS `@js:` 求值挪 **worker 池**（V6 治本）· ~~② 启动欢迎界面~~ ✅ 本批已交付 | ① 待开工 |
| **`#465`** | 内嵌浏览器**真正「页内跳转」/完整加载站点**：http(s) 改走同源壳层渲染（`html-shell` 导航桥），代价 = 站点原生 JS/接口环境（GitHub 类重 JS 站退化）· **并入原 `#463③`**（web 端阅读/内嵌浏览器里 `legado://` 导入链接必须转应用内，跨域 iframe 接管不了点击）· 顺带 `/api/proxy` 支持脚本型源 header | ⏳ 待开工 |
| **`#466`** | ★ **CDP screencast 纳入本期基线**（用户 2026-10-15 改判，见 `D13`）：服务端 `Page.startScreencast` + `Input.dispatch*` + 帧通路（WS/SSE）· web 端 screencast 模式（帧渲染 + 输入捕获 + 地址栏/`frameNavigated` 同步）· 生命周期复用 `browser-session` 常驻会话与同键串行 | ⏳ 待开工 |
| **`#467`** | **缺陷类治本**：把「源 `header` 规则求值」（`extractInlineJs` + 求值 + 归一 + memo/防重入）抽成 core **单一实现**，两引擎 + 服务端代理共用，删各自副本（本批 `#464` 只在 RSS 侧补了一条，策略仍是「同一判据写两处」） | ⏳ 待开工 |
> ✅ 已归档（原文见 done-index §AY）：`#453`~`#462`（常驻浏览器会话 · 工坊 JSON 保真 · 卡死看门狗 · 打包清单）· 更早：`#333`~`#343`（§M）· `#399`~`#452`（§AF/§AM/§AN/§AO~`#AT`）。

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

→ **10-10~10-12**：`#151`/`#316`/`#385` 结案 · `#399`~`#425` + `D11` 结案 ⇒ done-index **§AF/§AM/§AN/§AO~§AT**（流程见 [handoff-trae](handoff-trae-2026-10-10.md)）。
→ **10-13 第四十四~五十四批**（`#432`~`#443`）⇒ [logs-10-13](logs/agent-changelog-2026-10-13-2.md)。
→ **10-14 第五十五~六十二批**（`#444`~`#452`，与 Legado 对齐；含 `#453`~`#459` 常驻会话/渲染预算/三浮层 Esc）⇒ [logs-14](logs/agent-changelog-2026-10-14.md) · [-2](logs/agent-changelog-2026-10-14-2.md) · [-3](logs/agent-changelog-2026-10-14-3.md) · [-4](logs/agent-changelog-2026-10-14-4.md)。
→ **10-15 第六十七~七十一批**（`#460`~`#464`）：JSON 保真 · 卡死看门狗 · portable 清单 · `@js:` 源 header · toast 通道归位 · 内嵌浏览器不再逃出 · 登录窗同键串行 · 启动 splash ⇒ [logs-15](logs/agent-changelog-2026-10-15.md) · [-2](logs/agent-changelog-2026-10-15-2.md) · [-3](logs/agent-changelog-2026-10-15-3.md)。
→ **下一批（`#466`/`#467`/`#463①`）**：CDP screencast（本期基线）· 源 header 求值抽 core 单实现 · RSS `@js:` 挪 worker 池（V6 治本）。

---

## 9. 已归档索引

> 查历史编号 → [done-index](../archive/backlog-done-index.md)（按批次）· [full-20261006](../archive/backlog-full-20261006.md)（快照）· [changelog-history](../archive/backlog-changelog-history.md)。
> ★ **logs 命名**（用户 10-04 拍板）= `agent-changelog-<日期>.md`；旧 `202609`~`202612` **原样不动**，只追加。
