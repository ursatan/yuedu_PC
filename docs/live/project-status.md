# Project-Status 项目当前状态

> ★ **待办不在这里** —— 见 [`backlog.md`](backlog.md)（**编号唯一源**）。本文件只放：**当前目标 · 阻塞与风险 ·
> 已完成（近期）· 里程碑**；逐批明细看 `../logs/` 与 `../archive/`。
> 摘要：引擎主干可用（目录 100%、正文 87%、搜索 59%）。Phase 1~8 与 `#205`~`#210` 已交付。
>
> ⚠️ **最容易再踩的一条**：**3000 无热更新**。★ 只改前端 ⇒ `pnpm --filter @yuedu/web build` 重建 dist、**不用重启**；
> 改 `core`/`engine-*`/`apps/server` ⇒ 重打 bundle + **重启**。热更新用 `start-web-dev.bat`（5173、不碰 3000）。
>
> ⚠️ 本文件两度超标 ⇒ **交付完只往「已完成」表加一行结论**；过程与踩坑去 `../logs/`。

---

## 当前核心目标

1. **当前顺位**：主线 Phase 1~8 走完。**用户拍板主线：`#211`（RSS·三批全交付）→ `#304`~`#307`（订阅 UI / webView / 跨页通道 / RSS 完整链路）→ `#212`（本地书）→ `#217` → `#228` → `#151`。** 用户实测清单以支线推进（`#308`~`#378` ✅）。
   ⚠️ 10-09 十四批（`#378`，proxy 4xx 透传）**改 apps/server ⇒ 需重启 3000**；十三批（`#377③`，AIA）同样在 bundle 里。portable exe（10-07）不含 `#307` 后；桌面端 4/5 待复验。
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
| **10-09 第十四批**（`#378`） | `/api/proxy` **4xx 透传真实状态码**（旧：一律 502 = 把「上游拒绝」伪装成「中介故障」）⇒ momoa.cc.cd「测试版」卡片直连 GitHub API（未认证限流 60/h ⇒ 403）显示「获取失败 HTTP 502」；5xx 仍 502；`isRateLimited` 唯一实现 + UA 兜底扩至 400/403/429（限流排除） | 见 [logs 第十四批](../logs/agent-changelog-2026-10-09-5.md) / [done-index §U](../archive/backlog-done-index.md) |
| **10-09 第十三批**（`#377`） | ① 站点浮层落到父页**可见带内**（iframe 撑全高 ⇒ 按全高居中；壳层 CSS 压内联 `top` + 视口偏移桥，父页按 frame↔scroller 相对几何；**不居中/不固定**）② **播放列表整表**（LIVE 桥扫集按钮/链接 + media-shape `like` 复核；带集名）③ **AIA 递归追链** + `ca` 带回系统根 | 见 [logs 第十三批](../logs/agent-changelog-2026-10-09-4.md) / [done-index §T](../archive/backlog-done-index.md) |
| **10-09 第十二批**（`#375`~`#376`） | 源仓库「点生成」= NET 桥相对 URL + CORS 预检范围钉死特例 · **页内切集嗅探跟随** = LIVE 媒体观察桥 + direct 会话选集/`followDirect` | 见 [logs 第十二批](../logs/agent-changelog-2026-10-09-3.md) / [done-index §S](../archive/backlog-done-index.md) |
| **10-09 第十一批**（`#372`~`#374`） | TLS 链不完整 ⇒ **AIA 自动补中间证书**（per-host Agent 缓存）；慢源卡 `/api/run` ⇒ **hub 120s 总超时闸**；**嗅探播放融合**（直链直取 · 选集会话 · NAV 页内嗅探） | 见 [logs 第十一批](../logs/agent-changelog-2026-10-09-2.md) / [done-index §R](../archive/backlog-done-index.md) |
| **10-09 第十批**（`#367`~`#371`） | 蓝奏云 UA 分流补发 · RSS srcSite+referer 链降级 · 嗅探条避让页脚 · 详情/阅读两层独立关闭 · webViewOnly 右侧重置+单卡片 | 见 [logs](../logs/agent-changelog-2026-10-09.md) / [done-index §Q](../archive/backlog-done-index.md) |
| **10-09 第九批**（`#364`~`#366`） | 壳层 localStorage 内存垫片（自门控）· 三处新建源入口补 RSS · 先 openDetail 再武装 `directRead` + RSS 卡片去详情钮 | 见 [logs](../logs/agent-changelog-2026-10-09.md) |
| **10-08 第八批**（`#355`~`#363`） | `java.connect`/`md5Encode16` 补齐 · `bridgeDom` typeof ⇒ MCS 无播放源 · AGE iframe Referer · 网页型源切 `sourceId` · 前端四项 | 见 [logs 第 4 册](../logs/agent-changelog-2026-10-08-4.md) |
| **10-08 续 2~4**（`#349`~`#353`） | 撤 `#345` 装饰期改写 · 桥死循环 · `#351` 导入预览三分类+行下标选择 · **`#352` m3u8 嗅探化** | 见 logs |
| **10-08 续**（`#344`~`#347`） | jsLib 三形态唯一实现 · RSS 正文图 `buildResourceBridge` · `media-extract.ts` + 媒体分支 · lofter 登录框 + 协议注册 | `eded43b` `b7f91c6` |
| **10-08 深夜~10-07 深夜2**（`#333`~`#343` · `#322`~`#334`） | jsoup 仿真整类重做 · 正文页 HTTP≥400 闸门 · `#335`/`#336` 页内导航 · `#337` 封面 grid · `#343` 唤起导入 · RSS `,{options}` 尾巴 · CORS/Cache-Control 整类 · `#304`~`#328` 12 源收口 —— **明细已外移** | 见 [done-index](../archive/backlog-done-index.md) |
| **10-05**~**10-03**（`#141`~`#295`） | **已整体外移**（跨源搜索 · 阅读器高亮/净化/替换 · 分页四 bug · 本地书导入…） | 见 [done-index](../archive/backlog-done-index.md) |

> ★ **10-05 及更早全部批次原文**见 [backlog-done-index](../archive/backlog-done-index.md) 与
> [backlog-archive](../archive/backlog-archive.md)（★ 教训在 `notes-*` 与 `../logs/`）。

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
| **docs 阈值护栏** | ✅ 2026-10-06（`#263`） |

> 历史快照见 `../archive/`；变更记录见 `../logs/agent-changelog-<日期>.md`；**待办与编号见 [`backlog.md`](backlog.md)**。
