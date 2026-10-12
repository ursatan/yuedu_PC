# Backlog 挂账任务清单（**编号唯一源**）

> ★ **所有未完成事项的唯一编号源**（报编号即可：`做 #209` / `D9 选 A`）；其它 live 文档**只放指针** —— 两份清单必然漂移。
>
> **下一个可用号 = `#430`**（`#308`~`#429` 已登记）· **下一个可用决断号 = `D13`**（`D11` 已结案=**C**；`D12` 待拍板）。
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
| **`#217`~`#398`**（除已单列者） | 本地书 · webdav · 判例 · `putConcurrent` · 双栈 DNS · jsoup 仿真 · 4xx 闸门 · jsLib 三形态 · 嗅探 dock · RSS 直达 · AGE Referer · 源变量 · `java.connect` · LIVE 整表 · AIA · proxy 4xx · RSS 登录三修 · 页内浏览器 · 解析云 · LIVE 桥替换 ⇒ **§L~§AL / §AG** | ✅ 原文见 done-index |
| **`#399`**~**`#411`** + **`D11`** | RSS 阅读模式/启动页 · 18AV 登录页与闸页 · 快看目录 · StrResponse/cookie 桥 · 登录 toast · 导入层叠 · RSS 卡阅读页 · LOFTER 归零 | ✅ 全部结案 ⇒ 原文见 done-index **§AF** |
| **`#412`**~**`#415`** | 登录 toast 通道 · 导入层叠 · RSS 卡阅读页 · LOFTER 归零（RSS 缺 POST 默认 Content-Type · JSONPath `\|\|` 空串误短路） | ✅ `80cadac`/`0ec4b3d`/`a74522d` |
| **`#416`** | 91视频：域名本机 DNS 失败 + 站点白名单拒域 ⇒ 已按用户实测把源 header 换安卓 UA | ✅ `76e4010`（源侧）；域/白名单见 logs |
| **`#417`** | 七猫高清 `.v-item` 0 条 ⇒ 站点改 SPA：**A** 源侧 rules 重写（list API+解密 · `ruleImage` 反转义 `.txt` data URI · `ruleContent` getDetail→m3u8）· **B** 内核列表 0 条回落 `webRenderer` | ✅ `76e4010` + 源侧 |
| **`#418`** | LOFTER 启动页 java 桥缺口（`startJs` 用 `java.ajax/openUrl/androidId/timeFormatUTC`）：垫片补 `ajax`(同步 XHR→`/api/proxy`)·`source.*`·`openUrl`·`androidId`；`/api/proxy` 加 **POST 半边**；`start` 下发源变量 | ✅ `9032a58` |
| **`#425`** | 18AV 正文取不到 m3u8：站点 token→(随机进制 ⊕ 随机值)→base64→AES-CBC→`play.php`→m3u8；源侧 `jsLib` + `ruleContent` 重写直取（页面 `AV18_M3U8` 优先） | ✅ `9032a58` + 源侧 |
| **`#419`~`#423`** | 18AV 正文 hex 通道（link 的 `@js:`+`type` 透传）· 嗅探带源头 · `/proxy` 206 起点 · 登录对话框**打开即渲染** | ✅ `76e4010`/`1b60b3d` |
| **`#424`** | 音视频 `/api/proxy` 改**流式**（不再被 32MB 体积护栏截断 ⇒ 边下边播）；锁 3/3 | ✅ `a53856b` |
| **`#426`** | 18AV 启动页「勾了不生效、点击落分类」⇒ `toggle` 行该落 `chars[1]/chars[0]`（Legado 语义），本仓旧实现落 `'true'` ⇒ 源侧 `info['启动页']=='✅'` 恒假 ⇒ `startHtml` 空。新增 `utils/login-toggle.ts`；锁 5/5 | ✅ 见本批 commit |
| **`#427`** | 18AV 同族源复用取 m3u8 补丁（luoyacheng）；幂等脚本（备份 `.bak6`）。⚠️ 该域当前 DNS 解析失败，未真机复验 | ✅ 源侧 |
| **`#428`** | AGE 动漫 TLS 证书**今天过期**（叶子 `CN=www.agedm.io`，`api.agedm.io` 同证书）、`http` 不通、无替代域 ⇒ 纯站点侧；唯一绕法「忽略校验」与 `tls-aia.ts` 既有决策冲突 ⇒ 见 **`D12`** | ⏳ 待拍板 `D12` |
| **`#429`** | **站点逆向勘察沉淀**：技能 `site-recon`（方法论）+ 规则工坊右侧「**站点探查**」工具 | ⏳ 见本批 commit |

> ✅ **`#333`~`#343` 深夜批已归档**（`#335`/`#336` 页内导航 · `#337` 封面 grid · `#343` 唤起导入）⇒ 原文见 done-index §M。

---

## 6. 待用户拍板（`D` 系列）

| 编号                 | 决断                                                                   | 状态                                          |
|-|-|-|
| **`D1`~`D9`** | **全部结案**：`D5`~`D7`=`#208` 三问答 **B/A/A**（`8fe474d`）· `D8`=探针片段外置 **B**（`d25f425`）· `D9`=存源归一 **A**（随 `#303`）· `D1`~`D4` 结案 | ✅ 编号仅防复用；新决断从 **`D12`** 起 |
| **`D12`** | **过期证书的源要不要开「按源忽略 TLS 校验」**（`#428` AGE 动漫：叶子证书今天过期、http 不通、无替代域）。**A** = 加**按源**开关（仅该源 `rejectUnauthorized:false`，源管理里显式开、界面标风险提示）；**B** = 不做，等站点续期/换域（本仓 `tls-aia.ts` 现状：`CERT_HAS_EXPIRED` 刻意不处理，理由=「关校验是 MITM 风险，不是补全」）；**C** = 只支持「用户手工把源 URL 换成可用镜像」 | ⏳ 待拍板 |

---

## 7. 已定性 · **不做**

> ★ 5 条判据见 [`notes-collab.md`](notes-collab.md) §「已定性 · 不做」（发起前必看）。

---

## 8. 下一批顺序

→ **10-10 拍板**：`#151`/`#316`/`#385` 结案 · `#332` ✅ 用户侧已修 · `#383` ✅。
> ★ Trae 接手（10-10）：流程见 [handoff-trae](handoff-trae-2026-10-10.md)；编号纪律不变。
→ **10-11 Trae 交接**：`#399`~`#404` 已落地（`#400` hex ✅ · `#404` 启动页 ✅）。余 `#405`~`#408`。改 core/server/web ⇒ **重启 3000**。
→ **10-12 Trae 批次**：`#405`~`#423` + `D11` 全部结案（⇒ done-index **§AF**）。改 core/engine/server/web ⇒ **已重打 bundle + web dist + portable.exe，需重启 3000**。
→ **10-12 续（第四十一批）**：`#418`（LOFTER 启动页 java 桥）· `#425`（18AV 取 m3u8，源侧重写）结案。改 core/engine-rss/server/web ⇒ **已重打 bundle + web dist + portable.exe，需重启 3000**。
→ **10-12 第四十二批**：`#426`（启动页 toggle 落 chars）· `#427`（18AV 同族复用）· `#428`（AGE 证书=站点侧，挂 **`D12`**）· `#429`（技能 `site-recon` + 工坊「站点探查」）。改 web ⇒ **已重打 web dist + portable.exe**；源侧改 ⇒ 重启 3000。

---

## 9. 已归档索引

> 查历史编号 → [done-index](../archive/backlog-done-index.md)（按批次）· [full-20261006](../archive/backlog-full-20261006.md)（快照）· [changelog-history](../archive/backlog-changelog-history.md)。
> ★ **logs 命名**（用户 10-04 拍板）= `agent-changelog-<日期>.md`；旧 `202609`~`202612` **原样不动**，只追加。
