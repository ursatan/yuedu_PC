# Project-Status 项目当前状态

> ★ **待办不在这里** —— 见 [`backlog.md`](backlog.md)（**编号唯一源**）。本文件只放：**当前目标 · 阻塞与风险 ·
> 已完成（近期）· 里程碑**；逐批明细看 `../logs/` 与 `../archive/`。
> 摘要：引擎主干可用（目录 100%、正文 87%、搜索 59%）。★ **当前主线 = [`ref/roadmap-2026-10-18.md`](../ref/roadmap-2026-10-18.md) 四线 / P0~P4**；
> `Phase 1~8`（09-21~10-06）与 `#205`~`#210` 是**历史阶段**，已交付 —— 别再当进度读。
>
> ⚠️ **最容易再踩的一条**：**3000 无热更新**。★ 只改前端 ⇒ `pnpm --filter @yuedu/web build` 重建 dist、**不用重启**；
> 改 `core`/`engine-*`/`apps/server` ⇒ 重打 bundle + **重启**。热更新用 `start-web-dev.bat`（5173、不碰 3000）。
>
> ⚠️ 本文件多度超标 ⇒ **交付完只往「已完成」表加一行**；过程与踩坑去 `../logs/`。

---

## 当前核心目标

1. ★ **当前主线** = [`ref/roadmap-2026-10-18.md`](../ref/roadmap-2026-10-18.md)（A 流畅 / B 省心 / C 丰富 / D AI 旁路，阶段 P0~P4）：
   **P0 ✅ · P1 ✅（`#525` 改默认待评估）· P2 ✅（a~c + 源医生六件事；d 不做）**；**P3 ◐ 仅 `#465`**；**P4 ⬜ 未开工**。
   Phase 1~8 与 `#212`/`#217`/`#228`/`#315`/`#331` 均为**历史**（已交付）；`#151` ◐（gatekeeper ✅ / 得间半**挂起等源修复**）。
   用户实测清单走支线（`#308`~`#464` ✅；`#385` 站点 slug=观察）。
   ⚠️ 桌面端默认项待复验（`YueDu-portable.exe` 已重打多次）。
2. **Phase 0 · 长期共存线**（持续）：按**缺陷类别**修引擎 + 全量基线护栏。
3. ★ **不硬塞没有对应实体的迁移**：契约里没有的字段（字典规则 / `navMode` / 字号主题等）一律留 localStorage ——「不一致才是对的」，硬塞 = 造第二份真相源。
4. ⚠️ 用户库事实（`#259` 量到，非代码缺陷）：净化规则 51 组同名同长度；`#266` 已修源头。

---

## 待办任务清单 → 见 [`backlog.md`](backlog.md)（**编号唯一源**）

> 2026-09-28 起本文件**不维护待办清单**；指定做哪项**直接报编号**。

---

## 已完成（**只留结论，真因与踩坑去 `../logs/` 查**）

> ★ 完整论证已外移 `../archive/project-status-full-20261006.md`；本表只留「编号 + 一句话」。

| 批次 | 一句话 | 提交号 |
|-|-|-|
| **10-22 第一百批**（*#560*） | **书源目录默认值不再悄悄指向测试夹具**（用户报「源 id 变数字/导入源没了」；真因 = 裸起 node 与 .bat 硬编码两路读两份源库）：`resolveBookDir()` 判据唯一一处 · `/api/diag` 回 `paths` · .bat 删硬编码行 · 源管理页告警横幅。锁 5/5 · server 155/156 · tsc 0 | — |
| **10-22 第一百另一批**（*#561*~*#563*） | **工坊试跑 v7**：① jsoup 补 `abs:` 协议与 `Jsoup.parse(html, baseUri)`（黄金屋 0 → 30 项）；② 自取数列表不再被「先给物料」挡死（判据外移 `self-fetch.ts`），详情/目录/正文物料链跟着通；③ 撞挑战页**先无头、再有头**过盾（138阅读网 33KB 正文、物料链三档全通）| — |
| **10-22 第一百三批**（#564~#565） | **工坊试跑收尾**：搜索/取页接过盾 · 过盾 cookie 回收直连 · 空 bookList 回落 · 详情 init 链。锁 68 | — |
| **10-21 第九十九批**（`#559`） | **源实测三修**：探针补 `evalRule` · JSON 缺键报 `JSON_KEY_MISS`+最近键名 · 4xx 不当物料（自取数分流）· 目录作用域改 `ruleToc.chapterList` | — |
| **10-21 第九十八批**（`#558`） | **工坊试跑 v5**：详情/目录/正文 **🔗 自动取物料**（相对地址补全）· 物料自动格式化 · 0 命中分四态 · 巡检间隔可配（默认 7 天） | — |
| **10-21 第九十七批**（`#557`） | **工坊试跑 v4**：`searchUrl` 真求值（`<js>`/`{{}}`/选项尾巴/页码）· 第 1 页作物料 · `loginUi` 改规则校验 · `bookUrlPattern` 正则结果 | — |
| **10-21 第九十六批**（`#556`） | **工坊试跑 v3（用户第二轮）**：🖥 动态取页（走引擎同一份 `webRenderer`）· 物料按 tab 隔离 · 发现试跑（三形态 + 语法纠正，文本形态只修 `：：`）· 列表容器给元素本身 · 发现侧回落按 `BookList.kt:85-87`（`bookList` 空 ⇒ 整个 `ruleExplore` 被 `ruleSearch` 取代）。锁 17 例 · 明细见 done-index `BO` | — |
| **10-21 第九十五批**（`#555`） | **工坊试跑分级（用户评审四条）**：不再「每个字段一个试跑」，判据集中 `probeKindOf()`：源 URL ⇒ 连通 · 搜索地址 ⇒ 搜索试跑（`checkKeyWord` 优先否则「我的」）· `bookList`/`chapterList` ⇒ 匹配（命中数 + 元素片段）· 行内字段 ⇒ 按项试跑（`scopeRule`）· `*Js` ⇒ 跑 JS · `loginUi` ⇒ 界面预览 · 元数据/请求头/JS 库不挂按钮。新增 `core/diag/url-probe.ts`。锁 15 例 | — |
| **10-21 第九十四批**（`#553`） | **源桩收敛（消掉第二份实现）**：`makeSourceStub` 从引擎整块搬到 `core/source-stub.ts` 并导出（引擎删本地 141 行），参数用最小 `SourceStubCtx` ⇒ **试跑探针与引擎吃同一份桩**。三处有意隔离：`putConcurrent` 落点注入 · `getHeaderMap()` 缺省 `{}` · `defaultSourceStub` 加注非第二份桩。★ 实证：无 source 时 `typeof source.getKey` 也是 `'function'` ⇒ typeof 判不出桩在不在（`#551` 静默空串的成因）。 | — |
| **10-21 第九十三批**（`#552`） | **源医生 v2 最后一刀（F 离线巡检 + 播报）**：`core/diag/patrol.ts` 纯函数（`buildSnapshot`/`diffSnapshots`/`patrolToastText`）+ `apps/server/src/doctor-patrol.ts` 调度落盘（启动 30s 后首轮，间隔 `#558` 起可配、默认 7 天；基线落 `doctor-patrol.json`）+ `GET /api/doctor/patrol?since=` / `POST …/run` + toast 直达 `?doctor=1`。★ 首轮**只建基线不播报** · 基线**跨重启**（否则每次重启都首轮 ⇒ 永久静默）· 分片 64 源让出事件循环。锁 core 8/8 · server 10/10 ⇒ **v2 六件事 A~F 全部落地** | — |
| **10-20 第九十二批**（`#550`/`#551`） | **源医生 v2（无 LLM）前两刀**：`#550` 编辑器内联诊断 + 失败归因表 + 调试诊断卡；`#551` **单字段试跑**（`POST /api/doctor/probe`，复用引擎同一份 `AnalyzeRule`，无第二套求值）+ **选择器探针**（`/api/doctor/selector-probe`，0 命中给可复核候选）+ 编辑器「▶ 试跑」与候选一键采用 ⇒ 补上「写一条、验一条」闭环。锁 17/17 · 热路径 11~206ms · 归因表加 XPath/CSS 解析错判据 · 顺带修 `source.getKey()` 静默空串（登记 `#553` 收敛源桩） | — |
| **10-20 第九十一批**（`#536` 调研 + 全量回退） | 七猫目录四方向实测**全无收益** ⇒ **整批回退到 10-19 20:27**（方向1 11× 但 toc 零收益 · 方向3 不需要 · 重放剥离否决）；★ 附「本机 CPU 饱和 ⇒ 实测 3× 噪声」判据。明细见 [`../logs/agent-changelog-2026-10-20.md`](../logs/agent-changelog-2026-10-20.md) | — |
| **10-19 第九十批**（`#523`） | worker `document`/`window` + 守卫改**成员白名单**：只读 DOM facade（活节点走 `rpc('dom')`）＋ `window`=全局对象；守卫不再「见 `document.` 就留 L1」⇒ **释放 7 源**（全带 `java.ajax`）。锁 3/3 + core **753/753** | — |
| **10-19 第八十九批**（`#531`） | 找书啦·求书互助**目录 0 章**：worker 回流把 jsoup `Elements` 退化成 `String(v)` ⇒ N 元素塌成 1。修：worker 送描述符 + 宿主按 nid 重建活元素；L1 桥面同补 `clone`/`child`/`attr`(写)/`text`(写)。真机 2 章；core **750/750** | — |
| **10-19 第八十七~八十八批**（`#522`/`#527`/`#528`/`#529`） | **P2-a 能力补齐**：`unescapeEntities` · worker `StrResponse` · `Elements/clone/text写/child/parseBodyFragment` · `Jsoup.connect`（两侧）⇒ **锁 L1 22→8**；锁 6/6 + core 747/747 · `#527` 补调研报告 | — |
| **10-17 第八十三批**（`#495`/`#496`） | 反爬来源留痕（`lastClientOf` + ref=页面 URL；修正 ShelfUpdater 误判）· 后台撞 WAF 不弹有头（`external.background`；待真机确证） | 2a94b81 / ce68233 |
| **10-19 第八十六批**（`#526`） | **P0-1b 硬桥 + P1-1b 指纹第二层**：worker `JavaImporter` + `Bitmap/Canvas`（句柄＋`rpc('bitmap')`）⇒ 放行 4 源；注入式补 `plugins/mimeTypes/languages/chrome`（只补缺失）。core 741 全绿 | — |
| **10-18 第八十五批**（迁移 · 交接 · `#498`） | `memory/`+`skills/` 迁仓库根作**公共目录** · `docs/live/handover/README.md` 统一交接入口 + Trae 归档 · [`roadmap-2026-10-18.md`](../ref/roadmap-2026-10-18.md)（P0 治卡顿待拍板） | 见 git log |
| **10-18 第八十四批**（`#497`） | **方向评估**：stall 实证归因（272 次/4 天全为主线程同步停摆 · category 74% ⇒ 主因 = L1 `execFileSync(curl)` 家族）⇒ **不重写**，P0~P4 待拍板 | — |
| **10-17 第七十六批**（`#483`+`#480-b`） | **`#483` 反爬重放「一次清关、后续静默」**：13txt.net 四处静默缺陷（cookie 恢复早于源注册 · store 抓快照 · 关掉最后一个标签页 ⇒ Chromium 退出 = 弹窗真因 · 每 URL 等 6.5s）⇒ 二轮起 **13.4s → 1.2~2.4s / 60 卡** | 1455857 |
| **10-17 第八十一~八十二批**（`#489` · `#490`） | 验证窗用完即消失（不 activate + `minimizeWindow`）· 目录未缓存云朵 · 非书架 3 章缓存 · 反爬浏览器 3min TTL 回收 + antibot 续期 · 退出未进书架的书弹「是否加入书架」 | 20d02c1 / 见 git log |
| **10-17 第七十七~八十批**（`#482`+`#480-c` · `#484`+`#487` · `#488`） | 内嵌验证窗（screencast 帧 SSE + `Input.*` 回灌 + 判清关 + harvest）· 抽查回归**无回归** · 命名空间外提（真 IPC 大头挂 `#487`）· 真机缺陷修复（offscreen/pinned/ready 门） | 545cd61 / 80f9aa7 / 977a1ae |
| **10-14~10-17 第六十六~七十九批**（`#459`~`#467` · `#478` · `#485` · `#486②`） | 源 header 求值抽 core `net/source-headers.ts` · 常驻会话渲染 tab 隔离 · 规则桥预置内容 · 每源校验关键词复核 · 验证窗判据 —— 明细见 done-index | — |
| **10-14 第六十三~六十五批**（`#453`~`#458`，`D13` = A+B） | **真浏览器常驻会话**：登录窗与内容页渲染共用同一只 Chromium/同一份 cookie；渲染走独立 tab + 调用方预算 8s ⇒ 明细见 done-index | — |
| **10-12/13 第四十三~六十二批及更早**（`#212`/`#217`/`#331`/`#372`~`#452` + `D11`） | 本地书增强 · 探针/契约 · 媒体嗅探与播放器 ⇒ 明细见 done-index | — |
| **10-08 及更早**（`#141`~`#371`） | `java.connect` · AGE Referer · 壳层垫片 · jsoup 仿真 · m3u8 嗅探化 · 跨源搜索 · 高亮/净化/替换 · 本地书导入 —— **明细已整体外移** | done-index |

> ★ **10-05 及更早全部批次原文**见 [backlog-done-index](../archive/backlog-done-index.md) 与
> [backlog-archive](../archive/backlog-archive.md)（★ 教训在 `notes-*` 与 `../logs/`）。

---

## 阻塞点 & 风险

| 类型 | 内容 | 影响 / 应对 |
|-|-|-|
| **环境限制** | **本机 Node 起不了子进程**（`spawnSync`/`cmd.exe` 均 `EBUSY`，bash `curl` 好）⇒ **L1 `java.ajax` 恒空**（`[ajax:L1] ← 0 len=0`） | 非站点非引擎缺陷。`#159` 已 warnOnce；绕开＝worker 池 `#158` |
| **安全边界** | 服务端只绑 `127.0.0.1`；CORS 已收紧为白名单（`#154`），但 **`/api` 无鉴权**、`GET /api/sources/<id>/login-info` 返回**未掩码**的源登录凭据 | ⇒ **别把服务端暴露到 LAN/公网**。前端全走相对路径 `/api` ⇒ 合法路径不受影响。离线页 `Origin: null` 残余见 `#155` |
| **代理陷阱** | 本机 `http_proxy` 指向沙箱代理：**curl 走代理、Node fetch 直连** | 「curl 能通」不能证明引擎能通；`/api/diag` 的 `env.proxyMismatch` 标此状态。★ curl 本机端口还要 `--noproxy '*'`，否则 502 |
| **站点侧不可控** | 域名失效 / 限频 / 验签变更 / DNS 污染 | 属「真不可达」，**不要记成回归**；归因必须走三步流程 |
| **工具沙箱** | `reg.exe` 拉黑 · PS `Add-Type` 被拦（须 `Out-File` 落盘再读）· 长驻进程被 SIGTERM · **批量删 >50 文件被拦** | 清单见 [`notes-env.md`](notes-env.md)；**别重试绕过**，换通道 |

> 已关闭的历史阻塞（`D1`/`D2`＝先不动 · `#66` 契约来源 · `#154` CORS · 阶段 1.4 数据层）
> —— 证据与「日后重启的前提」见 [`backlog.md`](backlog.md) §6/§7 与 [`notes-collab.md`](notes-collab.md)。

---

## 关键里程碑

| 里程碑 | 状态 |
|-|-|
| 引擎主干可用（search→detail→toc→content） | ✅ 目录 100% / 正文 87% |
| **当前主线 P0~P2 交付**（[`roadmap-2026-10-18`](../ref/roadmap-2026-10-18.md)：L1 worker 化+缓存 · 反检测/context/凭证 · 源医生无 LLM 六件事） | ✅ 10-18~21 |
| **历史阶段 Phase 0~8 全部走完** | ✅ 09-21~10-06（回归门禁 · 阅读界面+书架 · 用户数据上服务端 · 主题 · WebDAV · PC 专属 · docs 护栏 `#263` · 合规 `#153`；明细见 done-index） |
| **`#386` 引擎接入系统代理** | ✅ 10-10（core system-proxy + `/api/network-proxy` + 设置页开关） |
| **引擎网络·登录**（`#332`/`#354`/`#383`/`#387`） | ✅ 10-10（dispatcher 加固 · URL 接 `applyUrlRuleJs` · 登录链路三修） |
| **10-11~10-12 第三十一~四十三批**（`#388`~`#431` + `D11`） | 登录关窗 · 应用内浏览器+导入宿主 · 解析云 · RSS 阅读模式 · 咚漫/快看 ⇒ done-index §AI~§AL | — |

> 历史快照 `../archive/` · 变更 `../logs/` · 待办 [`backlog.md`](backlog.md)。
