# Backlog 挂账任务清单（**编号唯一源**）

> ★ **所有未完成事项的唯一编号源**（报编号即可：`做 #209` / `D9 选 A`）；其它 live 文档**只放指针** —— 两份清单必然漂移。
>
> **下一个可用号 = `#348`**（`#308`~`#347` 已登记）· **下一个可用决断号 = `D11`**。
>
> ★ 已瘦身**四轮**（`#185`/`#216`/`#263`/10-08）；口径 = 目标 4500、**容忍 5000**。**条目一条未删** —— 原文在
> [done-index](../archive/backlog-done-index.md) 与 [full-20261006](../archive/backlog-full-20261006.md)。

---

## 0. 怎么用

### 0.1 编号规则

| 形式       | 指什么            | 规则                                           |
|-|-|-|
| `#141` 起 | **任务**         | 单调递增、**永不复用**；`#66`~`#140` **已冻结**（不重排不回收） |
| `D1` 起   | **待用户拍板的决断**   | ★ **只装「用户拍板」**；我自定的口径记普通任务编号            |
| `类BP` 起  | **缺陷类别**（不是任务） | 判据与探针见技能 `legado-source-triage`             |

`#129` 这类旧标签是**历史工单**（溯源用，见 logs/archive/代码注释）—— **不是待办**。

### 0.2 工作流约定（**全文 [`notes-collab.md`](notes-collab.md)**）

完成即三步归档（project-status 加行 ⇒ 本条移 [done-index](../archive/backlog-done-index.md) ⇒ logs 追加），**归档后写明回到主线哪条编号**；不建分支、小步提交。

> ★ **写入即有长度纪律**（`#263`）：表内一行 **≤ ~120 字**，**长论证只进 `logs/` 与 `notes-*`**；护栏 `pnpm check:docs`（非空白，live 5000 / logs 8000）。

---

## 1. 当前主线

**Phase 1~~8 + `#263` + `#299` 全部交付**；用户拍板顺序见 §8（不重复，防漂移）。
★ 最新服务端改动 ⇒ **3000 需重启**：`#333`~`#336`、`#341`、`#343`（10-08）；`#344`~`#347`（10-08 续）；桌面端 4/5 待复验。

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

| 编号         | 任务                                                                                                                                                     | 状态                                                                                                                   |
|-|-|-|
| **`#217`** | **本地书 `bookUrl` 与 `originName` 一致性校验**（非 `importLocalBookFile` 途径写的书，content 端点拿不到文件）★ 详见 [`notes-local-book.md`](notes-local-book.md) §未结案缺口 | ⬜ 待办                                                                                                                 |
| **`#228`** | **本地书：关阅读浮层重开后，从详情页点目录进正文报 500**（`#227` 副产物）★ 详见 [`notes-local-book.md`](notes-local-book.md) §未结案缺口                                                   | ⬜ 待办（只登记，未猜着改）                                                                                                       |
| **`#315`** | 登录**执行流程**（`login()` 主体）legado/rss 仍各一份 ⇒ 抽 core 共享（本轮只共享了判据与信息族）                                                                             | ⬜ 待办                                                                                                                 |
| **`#316`** | `apps/server` `webdav-sync` 用例在 `pnpm -r test` **并行**下顺序抖动；单独跑 **12/12** | ⬜ 待办 |
| **`#320`** | 第 3 批报障**源侧/站点侧判例**（摄影图库 · 七猫高清 · 91视频 · 影视聚合分类），引擎内复现 + A/B | 🚫 定案不动引擎 |
| **`#322`** | 判**引擎缺陷（已修）**：payload 裁剪丢 `description` ⇒ content 落 webRenderer 渲染 JSON 直出；修 = payload 全量带文章字段（正文 39,265ms/JSON → **7ms/8,881 字**） | ✅ `1772d55` 后 |
| **`#323`** | 24凹凸图片/style —— **判例（引擎/前端无罪）**：真站反爬拒 HeadlessChrome + 用户症状 = 旧 bundle 缓存 ⇒ 静态服务补 Cache-Control | ✅ 2026-10-07 |
| **`#324`** | 麻豆翻页 —— **判例（非引擎缺陷）**：桥级 + 端到端真翻页全通；「无下一页」= 站点广告位/聚合页无分页 DOM/旧 bundle ⇒ 无需修码 | ✅ 2026-10-07 |
| **`#326`** | 饭团视频 `Failed to fetch` —— **整类修**：不透明 iframe 跨源 ⇒ `/api/proxy` 回 ACAO + `html-shell.ts` 注入跨域通路桥 + hls.js 资产；端到端 **13/13**（MSE 已接流） | ✅ 2026-10-07 |
| **`#327`** | jsoup 未覆盖伪类 6 个（`containsWholeText` 族 + `matchText`），**语料 486 源 0 使用** | 🚫 暂不做 |
| **`#328`** | Lofter 复测**通过**（正文 1355 字）；揪出引擎缺陷**整类修**：RSS 对 `,{options}` 尾巴只剥离不生效 ⇒ POST 型源假 SELECTOR_MISS；core `url-prep` 唯一实现 | ✅ `21:33` |
| **`#331`** | 上游脚本 API `source.putConcurrent(v)` 未实现（语料 2 例；本仓不触发该事件 ⇒ 先实现事件触发才有生效路径） | ⬜ 待办（`#321` 拆出） |
| **`#332`** | 双栈 DNS + IPv6 出口不通 ⇒ undici 4 地址整体 10s 超时（Cloudflare 站假死）；`--no-network-family-autoselection` 后 3s 通；**用户侧修复**（连接级回落 IPv4）未做 | ⬜ 待办 |
| **`#333`** | 次元小镇 `doc.selectFirst is not a function` —— **jsoup 仿真整类重做**：宿主活节点 + nid（`jsoup-dom.ts`），L1/worker 同一份零漂移；真数据 3446 字**逐字一致** | ✅ `22:1x` |
| **`#334`** | 听友FM 404 JSON 直出 —— **整类修**：正文页 HTTP≥400 闸门（抛 NETWORK 带状态码；只拦正文首页，列表/追页仍按上游语义） | ✅ `22:3x` |
| **`#342`** | 苹果MCS·影视小说聚合正文「暂无播放源」—— 取证 ruleContent/播放源解析 | ⬜ 待办 |
| **`#344`** | jsLib **JSON 映射表**被当脚本 eval ⇒ `Unexpected token ':'`（剧迷/Movieffm/西瓜卡通）—— **整类修**：`core/selector/js-lib.ts` 唯一实现三形态（映射表逐个下载 / 单 URL / 内联）；真数据 3 源 2 URL 各 200（剧迷 jsLib 2,073 字含 `Get_area`/`get`） | ✅ 10-08 |
| **`#345`** | RSS 正文图片全失败（24 系列）—— **整类修**：`rss-html.ts` 装饰期改写静态 `<img>` → `/api/proxy`；`html-shell.ts` `buildResourceBridge` MutationObserver 治**脚本动态插入**的图片（myao.cc `atob()` 拼 `<img>`）；与 NET 桥**分开**注入（盗链与「有没有脚本」无关） | ✅ 10-08 |
| **`#346`** | 麻豆正文黑屏播放器 0:00 —— **整类修**：`core/content/media-extract.ts` 唯一实现（两引擎共用）+ RSS content 媒体分支（按**内容形态**兜底，非只看 `type===2`）；engine-rss 5 条新锁 | ✅ 10-08 |
| **`#347`** | Lofter 登录框空白 + 点 `yuedu://` 链接**唤不起** —— 两处**整类修**：① RSS `resolveLoginFields` 求值 `loginUi` `<js>`（真数据 9 行）；② 桌面端**协议注册**（`planProtocolAssoc` 含判据值 `URL Protocol`）+ argv 取深链 + 深链派发器（`dispatchSchemeImport`，网页/桌面两条入口共用一份处理） | ✅ 10-08 |

> ✅ **`#333`~`#343` 深夜批已交付并归档**（`#333`/`#334` 冒烟 · `#335`/`#336` 页内导航 · `#337` 封面 grid 修 · `#338`/`#339`/`#340` 判例 · `#341` lofter 两层缺陷 · `#343` 唤起导入全集）⇒ 原文见 [done-index](../archive/backlog-done-index.md) §M。

---

## 6. 待用户拍板（`D` 系列）

| 编号                 | 决断                                                                   | 状态                                          |
|-|-|-|
| **`D1`~`D9`** | **全部结案**：`D5`~`D7`=`#208` 三问答 **B/A/A**（`8fe474d`）· `D8`=探针片段外置 **B**（`d25f425`）· `D9`=存源归一选 **A**（随 `#303`）· `D1`~`D4` 均结案（`D1` 交付 `577da04`） | ✅ 保留编号只为**不复用**，下次新决断从 **`D11`** 起 |

---

## 7. 已定性 · **不做**

> ★ 5 条判据见 [`notes-collab.md`](notes-collab.md) §「已定性 · 不做」（发起前必看）。

---

## 8. 下一批顺序

→ **用户拍板顺序：`#212` → `#217` → `#228` → `#151`**（支线 `#308`~`#347` ✅ 10-08 ⇒ 回到 **`#212`**）。

---

## 9. 已归档索引

> 查历史编号 → [done-index](../archive/backlog-done-index.md)（按批次）· [full-20261006](../archive/backlog-full-20261006.md)（快照，一条未删）· 变更记录 [changelog-history](../archive/backlog-changelog-history.md)。
> ★ **logs 命名**（用户 10-04 拍板）= `agent-changelog-<日期>.md`；旧 `202609`~`202612` **原样不动**，只追加。
