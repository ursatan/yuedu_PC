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

1. **当前顺位**：主线 Phase 1~8 与 `#212`/`#217`/`#228`/`#315`/`#331` 均 ✅；`#151` ◐（gatekeeper ✅ / 得间半**挂起等源修复**）。用户实测清单走支线（`#308`~`#434` ✅；`#385` 站点 slug=观察）。
   ⚠️ 桌面端 4/5 待复验（portable exe 已多次重打）。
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
| **10-14 第六十三批**（`#453`~`#455`，`D13` = **A+B**） | **真浏览器常驻会话**：服务端 `browser-session`（CDP 常驻 + 按 `src:<id>` 隔离 + TTL 回收 + **L3:常驻** + `sourceId` 契约注入 + `/api/sessions/*`）· 桌面 **`WebContentsView` 常驻池**（键/partition 隔离 + TTL/LRU/pin + `will-navigate` 只拦不判）· 前端 `embedded-webview` + `InAppBrowser` view 模式；**旧通路全保留**（无 view 回落 iframe/窗口/`proxy`） | 见本批 commit |
| **10-13/14 第四十五~六十二批**（`#433`~`#452`） | HTML 正文**定高自滚** · 封面浮层按钮 + **横向滚动桥** · 入架即拉详情/目录 + **继承进度** · RSS `coverDecodeJs` 解密 · 代理 `<base>`/字符集（乱码真因）· **启动页**：应用内浏览器 / localStorage / `java.ajax` charset·hex · 嗅探备选提升为可点选集 · **MacCMS 多线路 `$$$`** · 91吃瓜封面 + 正文 `<js>` · RSS 选集判据 `rssArticle` · **内联 `data:image` 解密** · **图片密文解密** + 技能/工坊「图片解密」 · **报文按 `e.source` 过滤** · `.json` 一键导入 · 实体收尾（`#445`）· **千白羽 4 按钮**（`#446`→`#447`=正文面 `injectJs`）· **`java.downloadFile`** · **同站页面交源规则** · **`shouldOverrideUrlLoading` + 受控 `ajaxAwait`**（`#449`）· **与 Legado 对齐**（`#450`~`#452`） | 见本批 commit |
| **10-13 第四十四批**（`#432`） | **LOFTER 分类 0 条**=源侧 7 个 URL 缺 `deviceid` 头 · 内核**JSON 接口型 feed 不再回落渲染层** · **91视频嗅探播不了**（解包 + 实体判清单）· **阅读页滚动**（iframe 滚轮转发桥） | 见本批 commit |
| **10-12 第四十三批**（`#428`~`#431`） | **嗅探与页内播放并行** · **`D12`=A** 按源忽略 TLS · 91短视频（反爬 Cookie 门） | 见本批 commit |
| **10-12 第四十一/四十二批**（`#418`~`#429`） | **LOFTER 启动页 java 桥**（垫片补 `ajax`/`source.*` + `/api/proxy` **POST 半边**）· **18AV 取 m3u8** · 启动页 `toggle` 落 `chars` · **技能 `site-recon` + 工坊「站点探查」** | `9032a58` |
| **10-12 第三十八/三十九批**（`#412`~`#423` + `D11`） | 登录 toast 通道 · 唤起导入层叠 · RSS 卡阅读页 · LOFTER 归零（RSS 缺 POST 默认 Content-Type · JSONPath `\|\|` 空串误短路）· 18AV 正文 hex 通道 · 登录**打开即渲染** · 七猫 SPA · 嗅探带源头 · `/proxy` 206 起点 | `76e4010`/`a74522d` |
| **10-10 第二十~二十三批**（`#331`/`#379`/`#380`/`#315`/`#228`/`#151`半） | putConcurrent 接线 · bzmanga 取证 · worker 规则桥预置 · 详情字段隔离 · 登录流程下沉 core · 本地书重开取正文 · gatekeeper PoW 自动解证 | §Y~§AC |
| **10-09 第十一~十九批**（`#212`/`#217`/`#372`~`#378`） | AIA 补中间证书/递归追链 · 120s 超时闸 · 嗅探播放融合 · 源仓库 NET 桥 · 页内切集嗅探 · 浮层落父页 · `/proxy` 4xx 透传 · 本地书 Step1~4 · `originName` 自洽 | §R~§X |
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
| **主线 Phase 0~8 全部走完**（回归门禁 · 阅读界面+书架 · 用户数据上服务端 · 主题 · WebDAV · PC 专属 · docs 护栏 `#263` · 合规 `#153`） | ✅ 09-21~10-06 |
| **`#386` 引擎接入系统代理** | ✅ 10-10（core system-proxy + `/api/network-proxy` + 设置页开关） |
| **引擎网络·登录**（`#332`/`#354`/`#383`/`#387`） | ✅ 10-10（dispatcher 加固 · URL 接 `applyUrlRuleJs` · 登录链路三修） |
| **10-11 第三十一批**（`#388`~`#390`） | 登录 ✓ 成功关窗 · 链接命中章节⇒换集 · `java.head` ⇒ §AI |
| **10-11 第三十二批**（`#391`~`#393`） | 页内 target 放行 · 应用内浏览器 + 导入宿主搬家 · `browserKind` ⇒ §AJ |
| **10-11 第三十三批**（`#394`~`#395`） | 解析云二级解析（jx⇒真直链）· LIVE 桥可见性过滤 ⇒ §AK |
| **10-11 第三十四批**（`#396`~`#398`） | LIVE 桥替换语义 · 登录不误报（`wroteLoginState`）· {{}} getElements + Rhino let-TDZ ⇒ §AL |
| **10-11 第三十五批**（`#399`~`#402`） | RSS 阅读模式（关闭回列表、精简工具栏）· `hexDecodeToString` 判据统一 · 嗅探上限 60→999 · 移除浮动进度条 ⇒ logs 10-11；**需重启 3000** |
| **10-11 第三十六~三十七批**（`#403`/`#404`） | `{{@@rule}}` 对齐上游 `isRule` 分流（修模板串截断）· RSS 启动页 `startHtml`（引擎 start 动作 + 能力位 + 发现页 iframe + java 桥）⇒ logs 10-11-2 |
| **10-12 第三十八~三十九批**（`#405`~`#423` + `D11`） | 咚漫封面/分类 · 快看目录 0 章（规则桥跨 worker 丢形状）· 漫神正文分页 · 18AV 登录页与闸页静默过闸 · StrResponse/cookie 桥 · 登录 toast · 导入层叠 · RSS 卡阅读页 · LOFTER 归零 · 18AV 正文 hex 通道 · 登录**打开即渲染** · 七猫 SPA（源侧 API+解密 / 内核渲染回落）· 嗅探带源头 · `/proxy` 206 起点 ⇒ §AF；**已重打 bundle，需重启 3000** |

> 历史快照 `../archive/`；变更 `../logs/`；**待办 [`backlog.md`](backlog.md)**。
