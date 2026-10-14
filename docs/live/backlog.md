# Backlog 挂账任务清单（**编号唯一源**）

> ★ **所有未完成事项的唯一编号源**（报编号即可：`做 #209` / `D9 选 A`）；其它 live 文档**只放指针** —— 两份清单必然漂移。
>
> **下一个可用号 = `#451`**（`#308`~`#450` 已登记）· **下一个可用决断号 = `D13`**（`D11` 已结案=**C**；`D12` 已落地=**A**）。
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
| **`#399`~`#438`**（第三十八~四十九批） | RSS 阅读模式/启动页 · 18AV 登录与闸页静默过闸 · 快看目录 0 章 · 七猫 SPA · LOFTER 归零 · `decodeImage` 移植 · `/proxy` 206 起点 · 按源 TLS · 嗅探**并行** · 91视频嗅探/全黑 · 滚动桥 · 正文定高自滚 · 入架即缓存 + 同名同作者继承进度 · 影视聚合嗅探候选 · `ruleImage` 的 `data:image` | ✅ 原文见 done-index **§AF/§AM/§AN/§AO~§AT** | `#398` |
| **`#439`~`#449`**（第五十~六十批） | 代理文本字符集 · 选集/总集数按线路 · 内联 `data:image` 解密 · 桥认「未知 `data-*` 真图」 · 91 系列图片密文解密 · 报文按 `e.source` 过滤 · **引擎收尾无条件实体解码**（`#445`）· 91吃瓜播放器缺 `player.js` ⇒ **源侧补** · **千白羽详情页 4 枚按钮**（`#446` 壳层门控 → `#447` 真根因：**正文面执行 `injectJs`** · **proxy 补 `ACAC`** · `back` 栈底回列表 → `#448` ② 落盘位 **`java.downloadFile`**）· **同站页面交源规则**（`#448`）· **`shouldOverrideUrlLoading` 支持 + `ajaxAwait` 受控通道**（`#449`） | 见 logs | `#438` |

> ✅ **`#333`~`#343` 深夜批已归档**（`#335`/`#336` 页内导航 · `#337` 封面 grid · `#343` 唤起导入）⇒ 原文见 done-index §M。

---

## 6. 待用户拍板（`D` 系列）

| 编号                 | 决断                                                                   | 状态                                          |
|-|-|-|
| **`D1`~`D9`** | **全部结案**：`D5`~`D7`=`#208` 三问答 **B/A/A**（`8fe474d`）· `D8`=探针片段外置 **B**（`d25f425`）· `D9`=存源归一 **A**（随 `#303`）· `D1`~`D4` 结案 | ✅ 编号仅防复用；新决断从 **`D12`** 起 |
| **`D12`** | **过期证书的源要不要开「按源忽略 TLS 校验」**（`#428` AGE 动漫）⇒ 用户拍板 **A**：加**按源**开关（单请求级 `rejectUnauthorized:false`，源管理里显式开 + 二次确认 + 警示色），**不碰全局 dispatcher** | ✅ 已落地（`#428`） |
| **`D13`** | 桌面端自带 Chromium（L4 渲染桥）⇒ 是否照 Legado WebView 语义做**常驻会话**：`shouldOverrideUrlLoading` 拦截 · 启动页改真 WebView · `loginUi/loginCheckJs` · `webJs/sourceRegex/callBackJs` ⇒ **A** 仅桌面增强 / **B** 服务端也上 CDP / **C** 不做 | ⏳ 待拍板 |

---

## 7. 已定性 · **不做**

> ★ 5 条判据见 [`notes-collab.md`](notes-collab.md) §「已定性 · 不做」（发起前必看）。

---

## 8. 下一批顺序

→ **10-10 拍板**：`#151`/`#316`/`#385` 结案 · `#332` ✅ 用户侧已修 · `#383` ✅。
> ★ Trae 接手（10-10）：流程见 [handoff-trae](handoff-trae-2026-10-10.md)；编号纪律不变。
→ **10-11/12 Trae 批次**：`#399`~`#425` + `D11` 结案 ⇒ done-index **§AF**（`#426`~`#429` ⇒ **§AM**；`#432`~`#438` ⇒ **§AN/§AO~§AT**）。
→ **10-13 第四十四~五十四批**（`#432`~`#443`）：LOFTER `deviceid` · JSON feed 不回落渲染层 · 91视频嗅探/全黑 · 滚动桥 · 正文定高自滚 · 入架即缓存 · `decodeImage` 移植 RSS · 同名同作者继承进度 · 启动页四修 · 影视聚合嗅探候选 · `ruleImage` 的 `data:image` · 代理文本字符集 · 选集/总集数按线路 · 内联 `data:image` 解密 · 桥认「未知 `data-*` 真图」 · 91吃瓜图片密文解密。改 core/engine-rss/server/web + 源侧 ⇒ **详见** [logs/…-10-13](logs/agent-changelog-2026-10-13-2.md) 与 done-index **§AO~§AX**。

→ **10-14 第五十五~五十八批**（`#444`~`#447`）：报文按 `e.source` 过滤 · `.json` 一键导入按钮 · 引擎 `getString` 收尾不再无条件解实体（`#445`）+ `mediaFromRaw` 坏候选不整体放弃 · 千白羽详情页 4 枚按钮（`#446` 壳层出口 ⇒ 复测推翻 ⇒ `#447` 真根因 = 正文面执行 `injectJs` · proxy 补 `ACAC` · `back` 栈底回列表）。改 core/engine-rss/server/web ⇒ **详见** [logs/…-10-14](logs/agent-changelog-2026-10-14.md)（已重打 bundle + web dist + portable.exe + 重启 3000）。

→ **10-14 第五十九/六十批**（`#448`/`#449`）：② 落盘位 **`java.downloadFile`**（hex/`data:base64` 解码 + 顶层文档导出）· **同站页面交源规则**（判据抽到 `utils/source-site.ts` 共用）· ② 抓楼层真因 = 源的取数通道被坏包装 `ajaxAwait` 带偏 ⇒ **垫片自实现受控 `ajaxAwait`**（走 `/api/proxy`、失败 reject + toast）· **`shouldOverrideUrlLoading` 现在支持**（引擎 `eval` 下发 + 导航桥优先询问 + `java.open` 探针重放；源码判据优先、同站兜底）。改 engine/web/server ⇒ **已重打 bundle + web dist + portable.exe + 重启 3000**。详见 [logs/…-10-14-2](logs/agent-changelog-2026-10-14-2.md)。

→ **10-14 第六十一批**（`#450`，与 Legado 对齐的诊断，**无内核改动**）：查本地 `legado` 源码定契约 —— 正文跳转 `ReadRssActivity.kt:769-790`（源声明 `shouldOverrideUrlLoading` 判 true 才拦，否则 `http/https → false` 放行）；封面解密 `ImageUtils.kt:38-55`（`result` = `java.io.InputStream`，须返回 `ByteArray`）⇒ 91吃瓜 的 `result.readAllBytes()` 是 **Java 9+/Android 13+** API、老安卓无效，两端通用写法 = `.decrypt(result)`；七猫 `wrong final block length` = `ruleArticles` 缺「明文直放行」守卫（`ruleContent` 早就有）。结论已交用户改源。

---

## 9. 已归档索引

> 查历史编号 → [done-index](../archive/backlog-done-index.md)（按批次）· [full-20261006](../archive/backlog-full-20261006.md)（快照）· [changelog-history](../archive/backlog-changelog-history.md)。
> ★ **logs 命名**（用户 10-04 拍板）= `agent-changelog-<日期>.md`；旧 `202609`~`202612` **原样不动**，只追加。
