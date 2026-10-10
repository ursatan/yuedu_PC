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

1. **当前顺位**：主线 Phase 1~8 走完。**用户拍板主线：`#211`（RSS·三批全交付）→ `#304`~`#307`（订阅 UI / webView / 跨页通道 / RSS 完整链路）→ `#212`（本地书 ✅）→ `#217`（✅）→ `#228`（✅）→ 下一步 `#151`。** 用户实测清单走支线（`#308`~`#378` ✅）。
   ⚠️ 十四批（`#378`）、十九批（`#217`）、二十批（`#228`）**均改 apps/server ⇒ 需重启 3000**。portable exe（10-07）不含 `#307` 后；桌面端 4/5 待复验。
2. **Phase 0 · 长期共存线**（持续）：按**缺陷类别**修引擎 + 全量基线护栏，保证「按类别修，不按源修」。
3. ★ **不硬塞没有对应实体的迁移**：契约里没有的字段（字典规则 / `navMode` / 字号主题 / 发现页布局等）一律留
   localStorage —— **「不一致才是对的」**（PC 想小字号、手机想大字号），硬塞 = 造第二份真相源。
4. ⚠️ 用户库事实（`#259` 量到，非代码缺陷）：净化规则 **51 组同名同长度**；`#266` 已修源头。

---

## 待办任务清单 → 见 [`backlog.md`](backlog.md)（**编号唯一源**）

> 2026-09-28 起本文件**不维护待办清单**；要指定做哪一项**直接报编号**。

---

## 已完成（**只留结论，真因与踩坑去 `../logs/` 查**）

> ★ `#263` 二次精简：完整论证**已外移**（快照 `../archive/project-status-full-20261006.md`）⇒ 本表**只留「编号 + 一句话 + 提交号」**。

| 批次 | 一句话 | 提交号 |
|-|-|-|
| **10-09 第十九批**（`#217`） | `originName` 与 `bookUrl` 自洽性：`asset` 兜底前判 epub ⇒ 真 epub 回 400；空判据落试探分支 ⇒ **正文出 zip 二进制**。判据收敛唯一实现 + 未知后缀**明确报错** | 见 [§X](../archive/backlog-done-index.md) |
| **10-10 第二十批**（`#228`） | 本地书重开取正文 **500**（已修未锁）⇒ 判据抽到 `local-book-file.ts`（**任何输入都不抛**，失败 410）+ 三端点合一 + 12 条锁；连带修 `patch-bundle.mjs` 的 `fs\d?` | 见 [logs](../logs/agent-changelog-2026-10-10.md) / [§Y](../archive/backlog-done-index.md) |
| **10-09 第十八批**（`#212` Step4） | **MOBI/AZW3 零依赖移植** + **PDF 前端渲染**；`#212` 全步完成 | 见 [logs 6](../logs/agent-changelog-2026-10-09-6.md) / [§W](../archive/backlog-done-index.md) |
| **10-09 第十七批**（`#212` Step3） | 压缩包**批量导入**（只 zip）：读取器抽唯一实现 + 递归 + 跳 mac 垃圾 + 单条失败不中断；★ **主键下沉契约层** ⇒ 包内与单本同主键 | 见 [logs 第 6 册](../logs/agent-changelog-2026-10-09-6.md) / [§V](../archive/backlog-done-index.md) |
| **10-09 第十六批**（`#212` Step2） | epub **内嵌图**（含图章顺带出 `html`）+ **内嵌封面**（导入抽 blob 写 `coverUrl`）；新 `/api/local-books/asset` | 见 [§V](../archive/backlog-done-index.md) |
| **10-09 第十五批**（`#212` Step1） | 本地书四项：txt `tocUrl` 净化（不 eval）· 超长拆章 · 每章字数 · **UMD** | 见 [logs 第十五批](../logs/agent-changelog-2026-10-09-5.md) / [§V](../archive/backlog-done-index.md) |
| **10-09 第十四批**（`#378`） | `/api/proxy` **4xx 透传真实状态码**（旧一律 502 = 把「上游拒绝」伪装成「中介故障」）；5xx 仍 502 | 见 [logs](../logs/agent-changelog-2026-10-09-5.md) / [§U](../archive/backlog-done-index.md) |
| **10-09 第十三批**（`#377`） | 站点浮层落父页**可见带内** · **播放列表整表** · **AIA 递归追链** | 见 [logs](../logs/agent-changelog-2026-10-09-4.md) / [§T](../archive/backlog-done-index.md) |
| **10-09 第十二批**（`#375`~`#376`） | 源仓库「点生成」= NET 桥相对 URL + CORS 预检钉死 · **页内切集嗅探跟随** = LIVE 桥 + direct 选集 | 见 [logs 第十二批](../logs/agent-changelog-2026-10-09-3.md) / [§S](../archive/backlog-done-index.md) |
| **10-09 第十一批**（`#372`~`#374`） | TLS 链不全 ⇒ **AIA 补中间证书**；慢源 ⇒ **120s 超时闸**；**嗅探播放融合** | 见 [logs 第十一批](../logs/agent-changelog-2026-10-09-2.md) / [§R](../archive/backlog-done-index.md) |
| **10-08 第八~十批**（`#355`~`#371`） | `java.connect`/`md5Encode16` · AGE iframe Referer · 壳层 localStorage 垫片 · 蓝奏云 UA 分流 · RSS referer 降级 · 两层独立关闭 | 见 [§Q](../archive/backlog-done-index.md) |
| **10-08 续~深夜**（`#333`~`#353`） | jsoup 仿真整类 · jsLib 三形态 · m3u8 嗅探化 · 导入预览三分类 · RSS 正文图/`,{options}` 尾巴 · CORS/Cache-Control —— **明细已外移** | 见 [done-index](../archive/backlog-done-index.md) |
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
