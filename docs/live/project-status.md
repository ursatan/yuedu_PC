# Project-Status 项目当前状态

> ★ **待办不在这里** —— 见 [`backlog.md`](backlog.md)（**编号唯一源**）。本文件只放：**当前目标 · 阻塞与风险 ·
> 已完成（近期）· 里程碑**；逐批明细看 `../logs/` 与 `../archive/`。
> 摘要：引擎主干可用（目录 100%、正文 87%、搜索 59%）。Phase 1~8 与 `#205`~`#210` 已交付。
>
> ⚠️ **最容易再踩的一条**：**3000 无热更新**。★ **只改前端 ⇒ `pnpm --filter @yuedu/web build` 重建 dist 即可、
> 不用重启**（`index.ts:2572` **每请求** `readFileSync`）；改 `core`/`engine-*`/`apps/server` ⇒ 重打 bundle + **重启**。
> 例外：Electron 打包态 `YUEDU_WEB_DIST` 指 `resources/web-dist` **副本** ⇒ 重跑 `prepare-dist.mjs`。要热更新用
> `start-web-dev.bat`（5173、**不碰 3000**）。完整纪律 → [`memory.md`](memory.md)（本行**曾写反过**）。
>
> ⚠️ 本文件两度超标 ⇒ **交付完只往「已完成」表加一行结论**；过程与踩坑去 `../logs/`。

---

## 当前核心目标

1. **当前顺位**：主线 Phase 1~8 走完。**用户拍板主线：`#211`（RSS·三批全交付）→ `#304`~`#307`（订阅 UI / webView / 跨页通道 / RSS 完整链路）→ `#212`（本地书）→ `#217` → `#228` → `#151`。** 用户实测清单以支线推进（`#308`~`#371` ✅；**待办仅 `#354`**）。
   ⚠️ 10-09 二批（`#367`~`#371`）**服务端 + 前端都改** ⇒ **需重启 3000**（proxy UA 兜底 + referer 阶梯 RSS 站点环在 bundle；dist 同批已重打）。portable exe（10-07）不含 `#307` 后；桌面端 4/5 待复验。
2. **Phase 0 · 长期共存线**（持续）：按**缺陷类别**修引擎 + 全量基线护栏，保证「按类别修，不按源修」。
3. ★ **不硬塞没有对应实体的迁移**：契约里没有的字段（字典规则 / `navMode` / 字号主题 / 发现页布局等）一律留
   localStorage —— **「不一致才是对的」**（PC 想小字号、手机想大字号），硬塞 = 造第二份真相源。
4. ⚠️ 用户库事实（`#259` 量到，**非代码缺陷**）：净化规则 **51 组同名同长度**；`#266` 已从源头修掉。

---

## 待办任务清单 → 见 [`backlog.md`](backlog.md)（**编号唯一源**）

> 2026-09-28 起本文件**不维护待办清单**；要指定做哪一项**直接报编号**。

---

## 已完成（**只留结论，真因与踩坑去 `../logs/` 查**）

> ★ `#263` 二次精简：完整论证**已外移**（快照 `../archive/project-status-full-20261006.md`）⇒ 本表**只留「编号 + 一句话 + 提交号」**。

| 批次 | 一句话 | 提交号 |
|-|-|-|
| **10-09 第十二批**（`#375`~`#376`） | **源仓库「点生成」无效**：NET 桥接住相对 URL（按 baseURI 解析）+ CORS 预检范围钉死特例（`OPTIONS×null×/api/proxy`，#154/#155 红线不碰）—— 端到端弹层复现 ✅；**页内切集嗅探跟随**：LIVE 媒体观察桥（iframe 内观察挂载地址 + unproxy 还原 + postMessage）+ direct 会话选集列表/`followDirect` 跟随 + `sniffUrl` 三级优先（live>nav>chapter）；判据下沉 media-shape 以正则 source 注入桥（`fn.toString()` 方案不可行）。探针 probe-376.mts 保真形态全过 | 见 [logs 第十二批](../logs/agent-changelog-2026-10-09-3.md) / [done-index §S](../archive/backlog-done-index.md) |
| **10-09 第十一批**（`#372`~`#374`） | TLS 链不完整 ⇒ **AIA 自动补中间证书**（per-host Agent 缓存 + `aiaRetries` 计数）；慢源卡 `/api/run` ⇒ **hub 120s 总超时闸**（不再误判服务离线）；**嗅探播放融合**：直链候选直取 · 嗅探播放=影视播放器选集会话（探针 A7/A8/A9 实证）· NAV 跳转后嗅探当前页直链。附带：空 URL 渲染守卫（content 36s→**1.1s**）+ 嗅探区块 TDZ 回归修。待验：AIA 真站点 / 120s 真触发 / 苹果MCS 多选集真源 | 见 [logs 第十一批](../logs/agent-changelog-2026-10-09-2.md) / [done-index §R](../archive/backlog-done-index.md) |
| **10-09 第十批**（`#367`~`#371`） | 蓝奏云 UA 分流补发 · RSS srcSite+referer 链降级 · 嗅探条避让页脚 · 详情/阅读两层独立关闭 · webViewOnly 右侧重置+单卡片（单测/typecheck/冒烟/探针全过） | 见 [logs](../logs/agent-changelog-2026-10-09.md) / [done-index §Q](../archive/backlog-done-index.md) |
| **10-09 第九批**（`#364`~`#366`） | 壳层 localStorage 内存垫片（自门控）· 三处新建源入口补 RSS · 先 openDetail 再武装 `directRead` + RSS 卡片去详情钮 · 附带 RES 桥 interval `unref` 修全量挂死 | 见 [logs](../logs/agent-changelog-2026-10-09.md) |
| **10-08 第八批**（`#355`~`#363`） | `java.connect`/`md5Encode16` 补齐 · `bridgeDom` typeof ⇒ MCS 无播放源 · AGE iframe Referer · 网页型源切 `sourceId` · 前端四项。**core 573/573** · A/B 29/29 · UI 探针过 | 见 [logs 第 4 册](../logs/agent-changelog-2026-10-08-4.md) |
| **10-08 续 2~4**（`#349`~`#353`） | 撤 `#345` 装饰期改写（真页 126 图 A/B）· 桥死循环 · `#351` 导入预览三分类+行下标选择 · **`#352` m3u8 嗅探化**（html+media 并存 + `media-shape` 窄子路径）· rss 82/82 · UI 探针 22/22 | 见 logs |
| **10-08 续**（`#344`~`#347`） | jsLib 三形态唯一实现 · RSS 正文图 `buildResourceBridge` · `media-extract.ts` + 媒体分支 · lofter 登录框 + 协议注册 · web **361** · typecheck **8 包全绿** | `eded43b` `b7f91c6` |
| **10-08 深夜~10-07 深夜2**（`#333`~`#343` · `#322`~`#334`） | jsoup 仿真整类重做 · 正文页 HTTP≥400 闸门 · `#335`/`#336` 页内导航 · `#337` 封面 grid · `#338`~`#340` 判例 · `#341` lofter · `#343` 唤起导入 · RSS `,{options}` 尾巴 · payload 全量 · CORS/Cache-Control 整类 · `#304`~`#328` 12 源收口 —— **明细已外移** | 见 [done-index](../archive/backlog-done-index.md) |
| **10-05**~**10-03**（`#141`~`#295`） | **已整体外移**（跨源搜索 · 阅读器高亮/净化/替换 · 分页四 bug · 本地书导入…） | 见 [`../archive/backlog-done-index.md`](../archive/backlog-done-index.md) |

> ★ **10-05 及更早全部批次原文**见 [`../archive/backlog-done-index.md`](../archive/backlog-done-index.md)
> 与 [`../archive/backlog-archive.md`](../archive/backlog-archive.md)（★ 教训在 `notes-*` 与 `../logs/`）。

---

## 阻塞点 & 风险

| 类型 | 内容 | 影响 / 应对 |
|-|-|-|
| **环境限制** | **本机 Node 起不了任何子进程**（`spawnSync` / 连 `cmd.exe` 都 `EBUSY`，而 bash 里 `curl` 好）⇒ **L1 的 `java.ajax` 恒空**，症状＝`[ajax:L1] ← 0 len=0` | 不是站点问题也不是引擎缺陷。判据：① bash curl 能通 ② 该日志。已由 `#159` 变成 warnOnce 留痕；绕开＝走 worker 池 ⇒ `#158` |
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
| 引擎主干可用（search→detail→toc→content 全链路） | ✅ 目录 100% / 正文 87% |
| **Phase 0 回归门禁通过** | ✅ 2026-09-21（`--diff post7` **零代码回归**） |
| 阅读界面 4-1~4-5 + 书架 5-1~5-5 落地 | ✅ 2026-09-26 ~ 09-28 |
| Phase 1 · 用户数据上服务端 | ✅ 收尾（3 个实体 + 同步策略统一） |
| 交付合规（GPL-3.0 + 发布版不含源） | ✅ `LICENSE`/`NOTICE.md` + `YUEDU_RELEASE=1` + **`pnpm check:release`**（`#153`，首跑抓到旧包带 477 个源） |
| Phase 3 · 主题与个性化 | ✅ 主体（`#145`/`#163`/`#164`）。⚠️ 口径：**「主题」三层**（主题模式 / 界面主题 / 阅读样式），别混成一件 |
| Phase 6 · WebDAV 同步 + 源分享 | ✅ 2026-10-06（`#208` 五批） |
| **Phase 7 · PC 端专属** | ✅ 2026-10-06（`#209`） |
| **Phase 8 · 自动化与运维** | ✅ 2026-10-06（`#210`）——**主线 Phase 1~8 全部走完** |
| **docs 阈值护栏** | ✅ 2026-10-06（`#263`：`pnpm check:docs`） |

> 历史快照见 `../archive/`；变更记录见 `../logs/agent-changelog-<日期>.md`；**待办与编号见 [`backlog.md`](backlog.md)**。
