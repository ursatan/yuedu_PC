# Backlog 挂账任务清单（**编号唯一源**）

> ★ **所有未完成事项的唯一编号源**（报编号即可：`做 #209` / `D9 选 A`）；其它 live 文档**只放指针** —— 两份清单必然漂移。
>
> **下一个可用号 = `#367`**（`#308`~`#366` 已登记）· **下一个可用决断号 = `D11`**。
>
> ★ 已瘦身**四轮**（`#185`/`#216`/`#263` 等）；口径 = 目标 4500、**容忍 5000**。**条目未删** —— 原文在
> [done-index](../archive/backlog-done-index.md) 与 [full-20261006](../archive/backlog-full-20261006.md)。

---

## 0. 怎么用

### 0.1 编号规则

| 形式       | 指什么            | 规则                                           |
|-|-|-|
| `#141` 起 | **任务**         | 单调递增、**永不复用**；`#66`~`#140` **已冻结**（不重排不回收） |
| `D1` 起   | **待用户拍板的决断**   | ★ **只装「用户拍板」**；我自定的口径记普通任务编号            |
| `类BP` 起  | **缺陷类别**（不是任务） | 判据与探针见技能 `legado-source-triage`             |

`#129` 这类旧标签 = **历史工单**（溯源见 logs/archive），**不是待办**。

### 0.2 工作流约定（**全文 [`notes-collab.md`](notes-collab.md)**）

完成即三步归档（project-status 加行 ⇒ 本条移 [done-index](../archive/backlog-done-index.md) ⇒ logs 追加），**归档后写明回到主线哪条编号**；不建分支、小步提交。

> ★ **写入即有长度纪律**（`#263`）：表内一行 **≤ ~120 字**，**长论证只进 `logs/` 与 `notes-*`**；护栏 `pnpm check:docs`。

---

## 1. 当前主线

**Phase 1~~8 + `#263` + `#299` 全部交付**；用户拍板顺序见 §8（不重复，防漂移）。
★ 10-09 批（`#364`~`#366`）**只改前端**：dist 已重打，刷新即生效（服务端未动）。本批验证：web 全量 **367/367** · 新回归 **6/6** · ServerSMOKE 三阶段全通。

---

## 2. 主线 · Phase 1 → Phase 8

> ★ **Phase 1~8 全部交付**（10-06 走完）。已交付明细见 [done-index](../archive/backlog-done-index.md) §G/§J/§K 与 [`project-status.md`](project-status.md)「已完成」表。

| 编号         | 任务                                                                                                                 | 状态            | 归属         |
|-|-|-|-|
| **`#212`** | **本地书增强**：epub 内嵌图/封面 · umd/pdf/mobi/azw3 · 压缩包批量导入 · 每章字数 · 超长章节拆分 · txt `tocUrl` JS 净化（★ **刻意不执行外来脚本**） | ⬜ 待办（**下一项**） | Phase 4 残项 |

> 引擎字段缺口 ⇒ 改看 [`capability-inventory.md`](capability-inventory.md)（含机器核对 `pnpm check:caps`）。

---

## 3. 引擎 / 归因（长期共线，按**缺陷类别**修）

| 编号         | 任务                                                                         | 状态               |
|-|-|-|
| **`#151`** | **`#83` 站点挑战自动升级浏览器**（`var seqid=` 网关：得间/包子漫画）—— 全仓无 challenge 实现（已核实） | ⬜ 待办（**挂起**，投入大） |

> 已归因/已交付：`#150`（分段基线 479 样本）· `#194`（假死=事件循环阻塞）· `#198`（真元凶 rmSync）· `#199` —— **提交号与全文见 [done-index](../archive/backlog-done-index.md) §G**。



---

## 4. 工程 / 交付 / 合规

**本段无待办** —— `#216`（✅ 10-02）/ `#263`（✅ 10-06）均交付已归档（见 §9）。

---

## 5. 支线（用户 Add · 源实测 / Web 体验修正）

> **规则**：不建分支；做完即按 §0.2 归档（**必须写明回到主线的哪条编号**）。★ 已交付支线原文见 [done-index](../archive/backlog-done-index.md)。**本段只留进行中 / 待办。**

| 编号 | 任务 | 状态 |
|-|-|-|
| **`#217`** | **本地书 `bookUrl` 与 `originName` 一致性校验**（非 `importLocalBookFile` 途径写的书，content 端点拿不到文件）★ 见 [`notes-local-book.md`](notes-local-book.md) §未结案缺口 | ⬜ 待办 |
| **`#228`** | **本地书：关阅读浮层重开后，从详情页点目录进正文报 500**（`#227` 副产物）★ 同上 | ⬜ 待办（只登记，未猜着改） |
| **`#315`** | 登录**执行流程**（`login()` 主体）legado/rss 仍各一份 ⇒ 抽 core 共享（本轮只共享了判据与信息族） | ⬜ 待办 |
| **`#316`** | `apps/server` `webdav-sync` 用例在 `pnpm -r test` **并行**下抖动；单独跑 **12/12** | ⬜ 待办 |
| **`#320`** | 第 3 批报障**源侧/站点侧判例**（摄影图库 · 七猫高清 · 91视频 · 影视聚合分类），引擎内复现 + A/B | 🚫 定案不动引擎 |
| **`#322`** | 判**引擎缺陷（已修）**：payload 裁剪丢 `description` ⇒ content 落 webRenderer 渲染 JSON 直出；修 = payload 全量带文章字段（39,265ms → **7ms/8,881 字**） | ✅ `1772d55` 后 |
| **`#323`** | 24凹凸图片/style —— **判例（引擎/前端无罪）**：真站反爬拒 HeadlessChrome + 症状 = 旧 bundle 缓存 ⇒ 补 Cache-Control | ✅ 10-07 |
| **`#324`** | 麻豆翻页 —— **判例（非引擎缺陷）**：站点聚合页无分页 DOM ⇒ 无需修码 | ✅ 10-07 |
| **`#326`** | 饭团视频 `Failed to fetch` —— **整类修**：不透明 iframe 跨源 ⇒ `/api/proxy` 回 ACAO + 跨域通路桥 + hls.js 资产（13/13） | ✅ 10-07 |
| **`#327`** | jsoup 未覆盖伪类 6 个（`containsWholeText` 族 + `matchText`），**语料 0 使用** | 🚫 暂不做 |
| **`#328`** | Lofter 复测**通过**；整类缺陷：RSS 对 `,{options}` 尾巴只剥离不生效 ⇒ POST 型源假 SELECTOR_MISS；`url-prep` 唯一实现 | ✅ `21:33` |
| **`#331`** | 上游脚本 API `source.putConcurrent(v)` 未实现（语料 2 例；本仓不触发） | ⬜ 待办（`#321` 拆出） |
| **`#332`** | 双栈 DNS + IPv6 出口不通 ⇒ undici 整体 10s 超时；`--no-network-family-autoselection` 后 3s 通；**用户侧修复**未做 | ⬜ 待办 |
| **`#333`~`#347`**（除 `#342`） | 已交付归档（jsoup 仿真 · 正文 4xx 闸门 · jsLib 三形态 · RSS 媒体分支 · lofter 登录框 · 页内导航 · 判例 4 条）⇒ 原文见 done-index §M/§N | ✅ 10-08 |
| **`#342`** | 苹果MCS·影视小说聚合正文「暂无播放源」—— 取证 ruleContent/播放源解析 | ✅ 由 **`#360`** 结案 |
| **`#348`~`#351`** | 已交付归档（凹凸吧源规则自错 · 撤 `#345` 装饰期改写 · 桥回路 `if(p&&p!==v)` · 导入预览三分类）⇒ 原文见 done-index §N | ✅ 10-08 |
| **`#352`** | **m3u8 嗅探化**：旧逻辑命中媒体只回 media、丢 html ⇒ 源展示被改；AGE iframe 播放页被当直链。修：`bodySelfPlaying` 唯一判据 ⇒ 引擎 html+media 并存，前端浮嗅探条、点击 `openDirect` 新开播放浮窗（不自动跳转，关闭回正文）。真数据 + **UI 探针 22/22**。★ 前端走 `@yuedu/core/media-shape` 窄子路径（经 index 拉进 node 模块 ⇒ rollup 挂） | ✅ 10-08 |
| **`#353`** | 阅读工具条看不清 —— `.rd-navbar` 改实底 `#26282c` + 亮字；`.rd-sniff` 同套 chrome 配色 | ✅ 10-08 |
| **`#354`** | **qyyuapi 五源能力缺口**（Movieffm/剧迷/西瓜卡通/袋鼠影视/爱动漫网）：jsLib 映射表 ⇒ `Get` 未定义；common.js 173KB 依赖 `java.ajaxTestAll` + 解构 + 21KB 混淆 sortUrl ⇒ 分类退化 → RULE_PARSE@request。取证方法见 done-index §N | ⬜ 待办 |
| **`#364`~`#366`** | 已交付归档（沙箱 storage 垫片 · 新建源补 RSS · RSS 卡片直达+打开居中）⇒ 见 [done-index §P](../archive/backlog-done-index.md) / [logs](../logs/agent-changelog-2026-10-09.md) | ✅ 10-09 |
| **`#355`~`#363`** | 已交付归档（嗅探 dock · RSS 直达 · 导入自动关闭 · AGE Referer · 源变量 UI · MCS `typeof result` · `java.connect`/`md5Encode16` · 切 sourceId）⇒ 见 [done-index §O](../archive/backlog-done-index.md) / [logs 第 4 册](../logs/agent-changelog-2026-10-08-4.md) | ✅ 10-08 |

> ✅ **`#333`~`#343` 深夜批已归档**（`#335`/`#336` 页内导航 · `#337` 封面 grid · `#338`~`#340` 判例 · `#341` lofter 两层缺陷 · `#343` 唤起导入）⇒ 原文见 [done-index](../archive/backlog-done-index.md) §M。

---

## 6. 待用户拍板（`D` 系列）

| 编号                 | 决断                                                                   | 状态                                          |
|-|-|-|
| **`D1`~`D9`** | **全部结案**：`D5`~`D7`=`#208` 三问答 **B/A/A**（`8fe474d`）· `D8`=探针片段外置 **B**（`d25f425`）· `D9`=存源归一 **A**（随 `#303`）· `D1`~`D4` 结案（`D1`=`577da04`） | ✅ 编号仅防复用；新决断从 **`D11`** 起 |

---

## 7. 已定性 · **不做**

> ★ 5 条判据见 [`notes-collab.md`](notes-collab.md) §「已定性 · 不做」（发起前必看）。

---

## 8. 下一批顺序

→ **用户拍板顺序：`#212` → `#217` → `#228` → `#151`**（支线 `#308`~`#366` ✅ ⇒ 回到 **`#212`**）。

---

## 9. 已归档索引

> 查历史编号 → [done-index](../archive/backlog-done-index.md)（按批次）· [full-20261006](../archive/backlog-full-20261006.md)（快照，一条未删）· 变更记录 [changelog-history](../archive/backlog-changelog-history.md)。
> ★ **logs 命名**（用户 10-04 拍板）= `agent-changelog-<日期>.md`；旧 `202609`~`202612` **原样不动**，只追加。
