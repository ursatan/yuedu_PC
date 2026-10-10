# Project-Status 项目当前状态

> ★ **待办不在这里** —— 见 [`backlog.md`](backlog.md)（**编号唯一源**）。本文件只放：**当前目标 · 阻塞与风险 ·
> 已完成（近期）· 里程碑**；逐批明细看 `../logs/` 与 `../archive/`。
> 摘要：引擎主干可用（目录 100%、正文 87%、搜索 59%）。Phase 1~8 与 `#205`~`#210` 已交付。
>
> ⚠️ **最容易再踩的一条**：**3000 无热更新**。★ 只改前端 ⇒ `pnpm --filter @yuedu/web build` 重建 dist、**不用重启**；
> 改 `core`/`engine-*`/`apps/server` ⇒ 重打 bundle + **重启**。热更新用 `start-web-dev.bat`（5173、不碰 3000）。
>
> ⚠️ 本文件多度超标 ⇒ **交付完只往「已完成」表加一行**；过程与踩坑去 `../logs/`。

---

## 当前核心目标

1. **当前顺位**：主线 Phase 1~8 走完。**用户拍板主线：`#212`（本地书 ✅）→ `#217`（✅）→ `#228`（✅）→ `#151` ◐（gatekeeper ✅ / 得间半**挂起等源修复**）→ `#315`（✅）→ `#331`/`#379`/`#380`/`#381`/`#382`/`#384`（✅）。** 下一步候选 `#383`；用户实测清单走支线（`#308`~`#384` ✅，`#385` 站点 slug 变更=观察）。
   ⚠️ 十四~二十三批（`#378`~`#380`）**均需重启 3000**。portable exe（10-07）不含 `#307` 后；桌面端 4/5 待复验。
2. **Phase 0 · 长期共存线**（持续）：按**缺陷类别**修引擎 + 全量基线护栏。
3. ★ **不硬塞没有对应实体的迁移**：契约里没有的字段（字典规则 / `navMode` / 字号主题等）一律留 localStorage ——「不一致才是对的」，硬塞 = 造第二份真相源。
4. ⚠️ 用户库事实（`#259` 量到，非代码缺陷）：净化规则 51 组同名同长度；`#266` 已修源头。

---

## 待办任务清单 → 见 [`backlog.md`](backlog.md)（**编号唯一源**）

> 2026-09-28 起本文件**不维护待办清单**；指定做哪项**直接报编号**。

---

## 已完成（**只留结论，真因与踩坑去 `../logs/` 查**）

> ★ `#263` 二次精简：完整论证**已外移**（`../archive/project-status-full-20261006.md`）⇒ 本表只留「编号 + 一句话 + 提交号」。

| 批次 | 一句话 | 提交号 |
|-|-|-|
| **10-10 第二十三批**（`#331`/`#379`/`#380`） | putConcurrent=updateConcurrentRate 三处接线；bzmanga 取证结案（403=gatekeeper 已解 / 图片=源站 CDN 死）；worker 规则桥预置内容（@js: 正文 0→17 段） | [§AB](../archive/backlog-done-index.md) |
| **10-10 第二十二批**（`#315`） | 登录**执行流程**共享件下沉 core（`login-flow.ts`：早退/表单闸门/拼脚本/错误定性），两引擎接线 + 9 锁 | 见 logs / [§AA](../archive/backlog-done-index.md) |
| **10-10 第二十一批**（`#151` 半） | 站点挑战：gatekeeper（包子）PoW **引擎全自动解证**；得间 WAF/TencentCaptcha **挂起等源修复** | 见 logs / [§Z](../archive/backlog-done-index.md) |
| **10-09 第十九批**（`#217`） | `originName`/`bookUrl` 自洽性：`asset` 兜底前判 epub；判据收敛唯一实现 + 未知后缀**明确报错** | [§X](../archive/backlog-done-index.md) |
| **10-10 第二十批**（`#228`） | 本地书重开取正文 500 ⇒ 判据抽 `local-book-file.ts`（不抛，失败 410）+ 三端点合一 + 12 条锁 | [logs](../logs/agent-changelog-2026-10-10.md) / [§Y](../archive/backlog-done-index.md) |
| **10-09 第十八批**（`#212` Step4） | **MOBI/AZW3 零依赖移植** + **PDF 前端渲染**；`#212` 全步完成 | 见 [logs 6](../logs/agent-changelog-2026-10-09-6.md) / [§W](../archive/backlog-done-index.md) |
| **10-09 第十五~十七批**（`#212` Step1~3） | 本地书四项（txt 净化·超长拆章·每章字数·UMD）· epub 内嵌图/封面（新 `/api/local-books/asset`）· **压缩包批量导入**（主键下沉契约层） | 见 [§V](../archive/backlog-done-index.md) |
| **10-09 第十四批**（`#378`） | `/api/proxy` **4xx 透传真实状态码**（旧一律 502 = 把「上游拒绝」伪装成「中介故障」）；5xx 仍 502 | 见 [logs](../logs/agent-changelog-2026-10-09-5.md) / [§U](../archive/backlog-done-index.md) |
| **10-09 第十三批**（`#377`） | 站点浮层落父页**可见带内** · **播放列表整表** · **AIA 递归追链** | 见 [logs](../logs/agent-changelog-2026-10-09-4.md) / [§T](../archive/backlog-done-index.md) |
| **10-09 第十二批**（`#375`~`#376`） | 源仓库「点生成」= NET 桥相对 URL + CORS 预检钉死 · 页内切集嗅探跟随 | 见 [logs 第十二批](../logs/agent-changelog-2026-10-09-3.md) / [§S](../archive/backlog-done-index.md) |
| **10-09 第十一批**（`#372`~`#374`） | TLS 链不全 ⇒ **AIA 补中间证书**；慢源 ⇒ **120s 超时闸**；嗅探播放融合 | 见 [logs 第十一批](../logs/agent-changelog-2026-10-09-2.md) / [§R](../archive/backlog-done-index.md) |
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
| 引擎主干可用（search→detail→toc→content） | ✅ 目录 100% / 正文 87% |
| **Phase 0 回归门禁** | ✅ 09-21（`--diff post7` 零回归） |
| 阅读界面 + 书架 | ✅ 09-26~28 |
| Phase 1 · 用户数据上服务端 | ✅（3 实体 + 同步策略统一） |
| 交付合规 | ✅ `#153` `LICENSE`/`NOTICE` + `YUEDU_RELEASE=1` + `pnpm check:release` |
| Phase 3 · 主题与个性化 | ✅ 主体（`#145`/`#163`/`#164`）。⚠️「主题」三层别混 |
| Phase 6 · WebDAV + 源分享 | ✅ 10-06 |
| **Phase 7 · PC 端专属** | ✅ 10-06 |
| **Phase 8 · 自动化与运维** | ✅ 2026-10-06，**主线 Phase 1~8 走完** |
| **docs 阈值护栏** | ✅ 2026-10-06（`#263`） |
| **`#386` 引擎接入系统代理** | ✅ 10-10（core system-proxy + `/api/network-proxy` + 设置页开关；**重启 3000**） |
| **`#332`/`#383`/`#354` 引擎网络·URL·登录** | ✅ 10-10（默认 dispatcher 关 autoSelectFamily + URL 接 `applyUrlRuleJs` + 登录选线路刷新分类 + 登录界面按 `loginUi` flexBasisPercent 重排/浏览器自动开窗） |

> 历史快照 `../archive/`；变更 `../logs/`；**待办 [`backlog.md`](backlog.md)**。
