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

1. **当前顺位**：主线 Phase 1~8 与 `#212`/`#217`/`#228`/`#315`/`#331` 均 ✅；`#151` ◐（gatekeeper ✅ / 得间半**挂起等源修复**）。用户实测清单走支线（`#308`~`#464` ✅；`#385` 站点 slug=观察）。
   ⚠️ 桌面端默认项待复验（`YueDu-portable.exe` 已重打多次）。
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
| **10-17 第七十六批**（`#483`+`#480-b`） | **`#483` 反爬重放「一次清关、后续静默」**（13txt.net 四处**静默**缺陷）：cookie 恢复早于源注册（⇒ 重启后 `cf_clearance` 全丢）· `makeCookieStore` 抓快照（⇒ 回收的 cookie 用不上）· 收尾关掉最后一个标签页（⇒ Chromium 退出 = 反复弹窗真因）· 每 URL 都走 6.5s CF 等待 ⇒ 第二次起 **13.4s → 1.2~2.4s / 60 卡 / 不弹窗**。**`#480-b` 真批量 IPC**：池 4→16 无效（卡消息条数）⇒ 合批 32/批 + `TOC_EVAL_CONC` 8→16（conc=8 1.72→1.54s）；**未达 <2s** ⇒ 挂 `#484` | 1455857 |
| **10-17 第七十八批**（`#484` 部分完成 + `#487` 挂账） | **worker 命名空间常量外提**：五个无状态命名空间（org/com/net/javax/Packages/jsoup）提到模块级只建一次，stateful 的 java/cookie/cache 仍按求值构造。**A/B 实测（同负载交替取最小）4.05s → 3.60s**（1.547 → 1.374 ms/eval）。★ **未达 <0.6s**：临时插桩分段计时 ⇒ **IPC/排队 0.95ms/eval（68%）** · 装配 0.34ms（32%）· 求值仅 0.078ms（6%）⇒ 编译/装配早不是瓶颈，挂 **`#487`**。core 737/737 · engine 229/229 | 80f9aa7 |
| **10-17 第七十七批**（`#482`+`#480-c`） | **`#482` 内嵌验证窗**（过 CF/验证码**不弹独立 Chrome**）：`verification.ts`（screencast 帧走 **SSE** + `Input.*` 回灌 + 轮询前 3KB 判清关 + harvest）+ 前端浮层/按源去重 + `/api/run` 带 `needVerification` ⇒ 自动重跑；★★ 不弹窗的真招是**启动参数** `--window-position=-3200,-2400`（CDP `Browser.setWindowBounds` 常拿不到 `windowId` ⇒ 只靠它窗口真会弹）。实测（3885/13txt）：首帧 2.9s · 输入 5 类全 200 · 回收 4 条含 `cf_clearance` · `offscreen=true`。**`#480-c`**：100 源抽查 toc/detail **100%** · search 88% · content 83%（10-02 全量 100/68/85）无下降；diff 8 处 ⇒ 关批量 IPC 对照**逐字相同** ⇒ 全归站点侧 | 545cd61 |
| **10-16 第七十四~七十五批**（`#476`+`#470c`+`#468`+`#472`+`#477①`，**验收修正 + 基线交付**） | ★ **服务真卡死 5s~71s 治理**（TTY 日志卸 worker 线程 · PoW 让出版 + `/api/diag` blocks 埋点）· `#470c` **媒体二进制不得按文本读**（`readStreamLimited` 抽出公用）· `#468①②` 阅读层限宽（未最大化充满 / 最大化 918px）· `#468b` 窄条（`margin:auto` 取消 stretch ⇒ 补 `width:100%`）· `#477①` 全请求 + `boot:listen` 埋点 · **`#472` 全量基线 700 源**（四轮量具口径修正 + 并发污染复检 ⇒ 通 **235/700** · 站点侧清单 263 行，见 [结论页](baseline-472.md)）· `#467` 收尾 ⇒ [changelog 10-16 卷 1](../logs/agent-changelog-2026-10-16-1.md) | 见本批 commit |
| **10-15 第七十二批**（`#467` + `#463①`） | **源 header 求值抽 core 唯一实现** `net/source-headers.ts`：形态判别（修 `/api/proxy` 不认大写 `<JS>` 漂移）+ 同步/异步求值 + memo/防重入（落 `ctx.variables`），RSS env · legado `getSourceHeaders` 与主抓取 `resolveHeaders`（第四份副本）· 服务端代理四处删副本共用 · **RSS `@js:` header prime 挪 hybrid worker 池**（V6 看门狗实测 `recover ms=47015` 主线程阻塞治本）：`trackHeaderPrime` 同 ctx 串行链，`fetchText` 发请求前 + 两处渲染出口 `await whenSourceHeadersPrimed`；失败也落空头 memo，worker 不可用回落 L1 · server-bundle 重打 + **portable exe 重打** | 见本批 commit |
| **10-15 第七十一批**（`#464` 续 + `#463②`） | toast 回**逐条弹**（口径纠正）+ 源脚本 toast 统一走底部 Android 通道（答 Ask）· **V7 登录浮层**点浮层外不关 · **`java.upLoginData` 通道**（18AV/「获取网址」网址回填）· **`java.head/get/post` 坏地址必须抛**（对齐 `Jsoup.connect`）· **`#463②` 启动 splash** | 见本批 commit |
| **10-14/15 第六十六~七十批**（`#459`~`#464`） | RSS `@js:` 源 header 求值（第七十批，正文 403 修复，`#467` 已抽 core 单实现）· 内嵌浏览器去 popups 逃逸 · 登录窗同键 acquire 串行 · **portable 清单修复 + 清单锁**（漏 `lib-webview-pool.js` 启动即崩）· 看门狗抓 V6 现场（47s 阻塞 ⇒ 第七十二批 worker 池治本）· 离线判据 ≥30s 门槛 · 新建 legado 书源契约补齐 · 工坊 RSS 源 JSON 保真 · 渲染专用后台 tab + 8s 预算 · 三浮层 Esc 层级栈 · RSS 图集放开 —— **明细见 done-index §AY/§AZ 与 logs 卷 1~3** | done-index §AY/§AZ |
| **10-14 第六十三~六十五批**（`#453`~`#458`，`D13` = **A+B**） | **真浏览器常驻会话**：服务端 `browser-session`（CDP 常驻 + `src:<id>` 隔离 + TTL 回收 + **L3:常驻** + `sourceId` 契约 + `/api/sessions/*`）· 桌面 **`WebContentsView` 常驻池**（键/partition 隔离 + TTL/LRU）· 前端 `embedded-webview` + `InAppBrowser` view 模式 · **内嵌 view cookie 回传**（`#456`）+ **源仓库导入回归修复**（`#457`：`/api/proxy` 只对真文档打文档补丁）+ **发现页切分类超时修复**（`#458`：桌面桥同键串行 + 不抢 pinned view）+ **发布包去掉内置源**；**旧通路全保留** | 见本批 commit |
| **10-12/13 第四十三~六十二批及更早**（`#212`/`#217`/`#331`/`#372`~`#452` + `D11`） | 嗅探与页内播放并行 · `D12`=A 按源忽略 TLS · 91系列反爬/嗅探解包 · 阅读页滚轮转发 · 启动页四件套 · MacCMS `$$$` 多线路 · 图片密文解密 · 千白羽 4 按钮 · 同站交源规则 · 与 Legado 对齐 · AIA 补链 · 本地书 Step1~4 · gatekeeper PoW —— **明细已整体外移** | done-index §AT/§AU/§R~§X |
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
| **10-11 第三十一~三十七批**（`#388`~`#404`） | 登录成功关窗 · 页内 target 放行 · 应用内浏览器 + 导入宿主 · 解析云二级解析 · LIVE 桥替换语义 · RSS 阅读模式/启动页 · `{{@@rule}}` 分流 —— **明细已整体外移** | done-index §AI~§AL |
| **10-12 第三十八~四十三批**（`#405`~`#431` + `D11`） | 咚漫封面/分类 · 快看目录 0 章 · 漫神正文分页 · 18AV 登录页与闸页静默过闸 · 登录「打开即渲染」· 七猫 SPA · 嗅探带源头 · `/proxy` 206 起点 · `D12`=A 按源忽略 TLS · 嗅探与页内播放并行 —— **明细已整体外移** | done-index §AF/§AU |

> 历史快照 `../archive/`；变更 `../logs/`；**待办 [`backlog.md`](backlog.md)**。
