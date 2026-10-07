# Backlog 挂账任务清单（**编号唯一源**）

> **本文件是所有未完成事项的唯一编号源**（报编号即可：`做 #209` / `D9 选 A`）。  
> `project-status.md` / `dev-plan.md` / `agent-handover.md` **只放指针** —— 两份清单必然漂移。
>
> **下一个可用号 = `#343`**（`#308`~`#342` 已登记）· **下一个可用决断号 = `D11`（`D9` 已结案）**。
>
> ★ 已瘦身**三轮**（`#185`/`#216`/**`#263`**）；口径 = 目标 4500、**容忍 5000**。**条目一条未删** —— 原文在  
> [`../archive/backlog-done-index.md`](../archive/backlog-done-index.md) 与 [`../archive/backlog-full-20261006.md`](../archive/backlog-full-20261006.md)。

---

## 0. 怎么用

### 0.1 编号规则

| 形式       | 指什么            | 规则                                           |
|-|-|-|
| `#141` 起 | **任务**         | 单调递增、**永不复用**。`#66`~`#140` **已冻结**，不要重排、不要回收 |
| `D1` 起   | **待用户拍板的决断**   | ★ **只装「用户拍板」**；我自定的口径不算（记为普通任务编号）            |
| `类BP` 起  | **缺陷类别**（不是任务） | 判据与探针见技能库 `legado-source-triage`             |

`#129` 这类旧标签是**历史工单**（溯源用），仍出现在 `logs/` / `archive/` / 代码注释里 —— **不是待办**。

### 0.2 工作流约定（**全文 [`notes-collab.md`](notes-collab.md)**）

完成即三步归档（`project-status.md` 加一行 ⇒ 本条移到 [`../archive/backlog-done-index.md`](../archive/backlog-done-index.md)  
⇒ `logs/agent-changelog-<日期>.md` 追加），**归档后写明回到主线哪条编号**；不建分支、小步提交。

> ★ **写入即有长度纪律**（`#263`）：表内一行 **≤ ~120 字**（结论 + 数字 + 提交号），**长论证只进 `logs/` 与 `notes-*`**。  
> ★ 护栏：`pnpm check:docs`（非空白字符，live 5000 / logs 8000）。

---

## 1. 当前主线

**当前 = 主线 Phase 1~~8（`#201`~~`#210`）+ `#263` + `#299` 均交付。**

**用户主线（2026-10-07 拍板）见 §8**（不在此重复，防两处漂移）；支线 `#308`~~`#311` ✅ 10-07。  
`#305`~~`#311` 改过服务端 ⇒ **3000 需重启**（bundle 已重打）；桌面端 4/5 待复验。

---

## 2. 主线 · Phase 1 → Phase 8

> ★ **Phase 1~8 全部交付**（2026-10-06 走完）。本表只留**未完成项**；已交付明细（`#205`~~`#211` 三批、  
> `#221`~~`#224`、`#299`、`#304`~`#307`）见 [`../archive/backlog-done-index.md`](../archive/backlog-done-index.md)  
> §G/§J/§K 与 [`project-status.md`](project-status.md)「已完成」表。

| 编号         | 任务                                                                                                                 | 状态            | 归属         |
|-|-|-|-|
| **`#212`** | **本地书增强**：epub 内嵌图/封面 · umd/pdf/mobi/azw3 · 压缩包批量导入 · epub 每章字数 · 超长章节拆分 · txt `tocUrl` JS 净化（★ **刻意不执行外来文件里的脚本**） | ⬜ 待办（**下一项**） | Phase 4 残项 |

> 引擎字段缺口 ⇒ 改看 [`capability-inventory.md`](capability-inventory.md)（`#317` 起，含机器核对 `pnpm check:caps`）。

---

## 3. 引擎 / 归因（长期共线，按**缺陷类别**修）

| 编号         | 任务                                                                         | 状态               |
|-|-|-|
| **`#151`** | **`#83` 站点挑战自动升级浏览器**（`var seqid=` 网关：得间小说 / 包子漫画）—— 全仓无 challenge 实现（已核实） | ⬜ 待办（**挂起**，投入大） |

> 已归因/已交付：`#150`（分段基线：479 样本、「目录 0」**0 例**）· `#194`（「服务端假死」= **事件循环被同步阻塞**）·  
> `#198`（★ 真元凶不是 `spawnSync` 而是 **`rmSync`**）· `#199`（`verifySource` 上游走两步、本仓只走一步）。  
> **提交号与全文见 [`../archive/backlog-done-index.md`](../archive/backlog-done-index.md) §G。**



---

## 4. 工程 / 交付 / 合规

**本段无待办** —— `#216`（✅ 10-02）· `#263`（✅ 10-06）均交付，已归档（见 §9 索引）。

---

## 5. 支线（用户 Add · 源实测 / Web 体验修正）

> **规则**：不建分支；做完即按 §0.2 归档（**必须写明回到主线的哪条编号**）。★ 已交付支线（约 60 条）原文在  
> [`../archive/backlog-done-index.md`](../archive/backlog-done-index.md)。**本段只留进行中 / 待办。**

| 编号         | 任务                                                                                                                                                     | 状态                                                                                                                   |
|-|-|-|
| **`#217`** | **本地书 `bookUrl` 与 `originName` 一致性校验**（服务端不校验 ⇒ 非 `importLocalBookFile` 途径写的书，content 端点拿不到文件）★ 详见 [`notes-local-book.md`](notes-local-book.md) §未结案缺口 | ⬜ 待办                                                                                                                 |
| **`#228`** | **本地书：关阅读浮层重开后，从详情页点目录进正文报 500**（`#227` 副产物）★ 详见 [`notes-local-book.md`](notes-local-book.md) §未结案缺口                                                   | ⬜ 待办（只登记，未猜着改）                                                                                                       |
| **`#315`** | 登录**执行流程**在 legado / rss 两处仍各一份（`login()` 主体）⇒ 应抽成 core 共享实现（本轮只共享了判据与信息族）                                                                             | ⬜ 待办                                                                                                                 |
| **`#316`** | `apps/server` `webdav-sync` 用例在 `pnpm -r test` **并行**下顺序抖动（`uploaded` 顺序 `['a','b']`↔`['b','a']`）；单独跑 **12/12**                                        | ⬜ 待办                                                                                                                 |
| **`#320`** | 第 3 批报障**源侧/站点侧判例**（摄影图库 · 七猫高清 · 91视频 · 影视聚合分类），引擎内复现 + A/B                                                                                           | 🚫 定案不动引擎                                                                                                            |
| **`#322`** | 判**引擎缺陷（已修）**：列表 payload 裁剪丢 `description`（#211 遗留，#308 改语义后未跟上）⇒ content() 第一通路永远走不到 ⇒ 落 webRenderer 渲染 `ruleLink`（CMS API 端点）⇒ **原始 JSON 直出**。修 = payload 全量带文章字段（对齐上游「点文章传整篇文章对象」）。实测：content 39,265ms/JSON → **7ms/8,881 字播放器 HTML**。「>12s」另一半 = 资源站 API 自身慢（home 脚本探测 7~12s，站点侧）；旧版同名源 `_js___js_` 当前网络下全灭（站点侧） | ✅ `1772d55` 后 |
| **`#323`** | 24凹凸系正文图片全失败 + style 未应用 —— **判例（引擎/前端无罪实证）**：① 服务端 content：`{{}}` 模板求值 ✓（桥级 14499 字）/ `<script>` 保留 ✓ / style 注入 ✓（16563=15811+737 精确吻合）/ `htmlBaseUrl` 下发 ✓；② 前端机制（复刻 htmlDoc+假站）：script 执行 100 img 全生成 ✓、base/相对路径 ✓、style 应用（黑底）✓；③ 真站反爬判据 = **Accept 头**（带 `image/*` 即 200，与 Referer/Cookie 无关）+ **UA 含 HeadlessChrome 拒 403** + headless 浏览器整体指纹被杀（改 UA 仍 100% 403⇒ORB 拦）⇒ **站点侧**，真实浏览器不受影响；④ 用户两症状 = **旧 bundle 缓存**（旧前端无 #308 的 iframe/style 功能 ⇒ 精确命中）⇒ **修整类缺陷：静态服务补 Cache-Control**（index no-cache / hash assets immutable，`web-dist.ts:staticCacheControl`，冒烟 6/6），防「服务端已更新、浏览器持旧版」整类 | ✅ 2026-10-07 |
| **`#324`** | 麻豆传媒 `ruleNextPage` 未解析出下一页 —— **判例（非引擎缺陷，无需修码）**：① 桥级 `text.下一页@href` 求值 ✓（真分类页 → `/video/Categories/11-2.html`，`css.ts:178` case 'text' 在位）；② 端到端（临时实例最新 bundle）：home 30 分类 → 国产第 1 页 24 条+hasMore+nextUrl=11-2 → 带 nextUrl 第 2 页 24 条+nextUrl=11-3，**真翻页**；③ 两页标题重叠 4 条 = **站点固定广告位**（图标条+GIF 横幅混进列表容器，每页都渲染，源规则未排除广告，上游同款）；④ 分类条**默认选中「首页」**（`/vod` 聚合页）站点侧**本来就没有分页 DOM** ⇒ 滚到底无更多是正确行为；⑤ 用户症状最可能 = 默认分类预期差 / 或 3000 实例跑旧 server bundle（无 #306 `nextUrl` 白名单透传，10-07 07:53 才交付）⇒ 与 #323 同款「跑的是哪一份」 | ✅ 2026-10-07 |
| **`#326`** | 饭团动漫正文视频 `Failed to fetch` —— **判类=整类缺陷（已修）**：正文 `<script>`（源作者的播放器，`fetch(playUrl)`→提取 m3u8→hls.js）跑在不透明 origin iframe 里 ⇒ 任何 fetch/XHR 都跨源读不到 ⇒ `Failed to fetch`；且脚本依赖 `window.Hls` 却没引 hls.js（Chromium 无原生 HLS）⇒ 修 = 壳层整类：① `/api/proxy` 对 `Origin: null` 回 `ACAO: null`（无凭据只读资源端点，`/api` 白名单不动，见 index.ts 注释）；② `utils/html-shell.ts`（唯一实现）注入跨域通路桥（覆写 iframe 内 fetch/XHR ⇒ 绝对 http(s) 转 `/api/proxy?u=&sid=&r=`，防重入）+ 按需注入 hls.js 静态资产（`?url` 产物）。真数据端到端 13/13：hls 可用/播放页 12,410 字可读/28 条经代理请求/`videoSrc=blob:`（MSE 已接流）。附带发现记 `#332` | ✅ 2026-10-07 |
| **`#327`** | jsoup 未覆盖伪类 6 个（`containsWholeText` 族 + `matchText`），**语料 486 源 0 使用**                                                                                 | 🚫 暂不做                                                                                                               |
| **`#328`** | 复测**通过**：Lofter RSS 全链路 home 7 分类 → category 12 条 → 正文 1355 字 HTML。揪出引擎缺陷**整类修**：RSS 引擎对 AnalyzeUrl `,{options}` 尾巴只「剥离+忽略」⇒ POST 型 API 源 GET 打出业务层 500 ⇒ SELECTOR_MISS 假诊断；改用 core `url-prep` 唯一实现（`buildFeedRequest`+`optionToRequest`），method/body/headers/charset 生效 | ✅ `21:33` |
| **`#331`** | 上游脚本 API `source.putConcurrent(v)` 未实现（语料 2 例：furrynovel callBackJs 书架事件；本仓不触发该事件 ⇒ 先实现事件触发才有生效路径） | ⬜ 待办（`#321` 拆出） |
| **`#332`** | 引擎 http 层在「双栈 DNS + 本机 IPv6 出口不通」环境下连接挂死：undici 对 4 个地址（2×v6+2×v4）整体 connect timeout 10s ⇒ Cloudflare 站（饭团/24凹凸同款）home/category 超时 12s；实测 `--no-network-family-autoselection` 后 3s 通。探针临时实例可带 `NODE_OPTIONS` 绕过，但**用户侧同类网络环境的修复**（连接级快速回落 IPv4）未做 | ⬜ 待办 |
| **`#333`** | 次元小镇正文 `doc.selectFirst is not a function` —— **jsoup 仿真整类重做**：旧模型是「字符串快照 + 选择器/索引回写」，跨不过删除后的身份变化 ⇒ `selectFirst`/`body()`/`ownText()`/`getAllElements()`/`attr(k,v)` 设值/改后读 `html()` 全线失效（真实源脚本这 6 步全用）。改为**宿主活节点 + nid**（新 `core/src/selector/jsoup-dom.ts`），L1 直连、worker 经 RPC 指同一份 ⇒ 两条路径零漂移。真数据：次元小镇真实页 L1/worker 均 3446 字且**逐字一致** | ✅ `22:1x` |
| **`#334`** | 听友FM 正文直出 404 JSON —— **引擎缺陷（整类修）**：content 链路不校验 HTTP 状态码 ⇒ 站点真 404 的文章被当正文下发，而源的 `@js:` 兜底普遍写 `if (!m) return raw` ⇒ 整页错误页直出（比上游还糟，上游规则取空至少是空白）。修：RSS `fetchText(requireOk)` + legado `content()` 正文页闸门 ⇒ >=400 抛 NETWORK（带状态码）；**只拦正文页**首页（列表/发现/登录的非 2xx 仍按上游语义交给规则；追页失败跳过不中断整篇） | ✅ `22:3x` |
| **`#335`** | **RSS 交互重构**：实际 RSS 无「详情页」中间态 —— ① 单文章/网页型源（全版本汇总、源仓库、XH发布页）源列表点击**直达阅读页**；② 内容卡片点击直达阅读页（跳过详情）；③ 正文 HTML 支持页内跳转/返回（极简浏览器：iframe 内链接不跳系统浏览器） | ⬜ 待办（大） |
| **`#336`** | 阅读·全版本汇总：阅读界面内链接**跳新标签** ⇒ 应全部页内打开（`target=_blank`/`window.open` 拦截改页内导航）；XH发布页 `legado://import/bookSource?src=…` 链接 ⇒ 允许**唤起书源导入** | ⬜ 待办（随 #335） |
| **`#337`** | 首页「继续阅读」封面尺寸不一致（截图：两卡封面高宽比不同，一张被裁切/拉伸）⇒ 封面容器统一宽高比 | ⬜ 待办 |
| **`#338`** | 七猫高清 SELECTOR_MISS：`.video-listing` 解析 0 条 —— 需真抓页面判类（站点改版 / 反爬返回壳页 / 规则语义） | ⬜ 待办 |
| **`#339`** | 麻豆传媒 8.2 正文视频未正确加载（截图 video 黑屏 0:00）—— #326 修复 10-07 深夜才交付，**先确认用户重启 3000 + 强刷**；重启后仍坏再取证 | ⬜ 待办（先验环境） |
| **`#340`** | 24凹凸系正文图片无法加载 + 「www.24ao.cc 拒绝连接」—— 本机实测 `www.24ao.cc` **200 正常**（39KB）⇒ 用户侧网络波动或图片域名拒绝；需查正文 img 域名 + 用户复测 | ⬜ 待办（先验环境） |
| **`#341`** | lofter 正文空白（#328 曾复测通过 1355 字）—— 重新取证（站点改版 / 登录态过期 / #326 壳影响） | ⬜ 待办 |
| **`#342`** | 苹果MCS·影视小说聚合正文「暂无播放源」—— 需取证 ruleContent/播放源解析 | ⬜ 待办 |

---

## 6. 待用户拍板（`D` 系列）

| 编号                 | 决断                                                                   | 状态                                          |
|-|-|-|
| **`D5`** `D6` `D7` | `#208`：分享口令 url 来源 / WebDAV 首期范围 / 剪贴板策略                             | ✅ 10-05 分答 **B / A / A**（`8fe474d`）         |
| **`D8`**           | 探针里「JS 嵌 JS」是否改外置文件                                                  | ✅ 10-06 答 **B**（页面片段外置 `d25f425`）           |
| **`D9`**           | 存源归一：**A**=`DATA_DIR`→userData + 界面源统一 overlay + 文件源=工作集；**B**=全迁单文件 | ✅ 10-06 **选 A**（随 `#303` 交付；源**不进 SQLite**） |
| **`D1`**~**`D4`**  | 观看记录 / 目录 / 工作区记忆陈旧副本 / 类BS `<js>` 缺口                                | ✅ 全部结案（`D1` 交付 `577da04`）                   |

> ★ **`D1`~`D9` 全部结案** —— 保留编号只为**不复用**，非待办。下次新决断从 **`D11`** 起。

---

## 7. 已定性 · **不做**

> ★ 5 条判据已移到 [`notes-collab.md`](notes-collab.md) §「已定性 · 不做」（「别再发起」的证据，发起前必看）。

---

## 8. 下一批顺序

**当前顺位**：`#211` → `#304` → `#305` → `#306` → `#307`（✅ 均 10-06 / 10-07 交付）  
→ **用户拍板顺序：`#212` → `#217` → `#228` → `#151`**（支线 `#308`~`#314` ✅ 10-07 ⇒ 回到 **`#212`**）。

> **下一个可用号 = `#343`**（`#308`~`#342` 已登记）· **下一个可用决断号 = `D11`（`D9` 已结案）**。

---

## 9. 已归档索引

> 查历史编号 → [`../archive/backlog-done-index.md`](../archive/backlog-done-index.md)（按批次）·  
> [`../archive/backlog-full-20261006.md`](../archive/backlog-full-20261006.md)（快照，一条未删）·  
> 变更记录 [`../archive/backlog-changelog-history.md`](../archive/backlog-changelog-history.md)。  
> ★ **logs 命名**（用户 10-04 拍板）= `agent-changelog-<日期>.md`；旧 `202609`~`202612` **原样不动**，只追加。
