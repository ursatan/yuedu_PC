# Memory 上下文记忆

> 摘要：`yuedu_PC` = Legado 书源引擎 + AppleCMS 影视引擎全功能移植到 PC(Web/Electron)。四条铁律不可违反；改服务端代码必须重打 bundle + 冒烟 + 告知重启。

本文件只放**长期稳定的约束、偏好、术语、常量**。任务过程、批次日志、调试输出一律不放这里（见文末链接）。

---

## 项目固定约束

### 铁律（违反代价最高，逐条都有血的教训）

1. **不猜测、不虚构**：字段名/数量/默认值必须**读源码**逐条确认（Kotlin 主构造器 / 我们的契约文件）；
   第三方库行为必须查文档或源码。历史上按 grep 估算字段数，把 `BookSource` 说成 38（实为 33）。
2. **按类别修，不按源修**：拿到实测清单先**归因到缺陷类别**，修引擎里对该类**所有源**生效的能力；
   禁止落到「源 → 报错 → 打补丁」的循环。
3. **判「站点侧问题」前必须有引擎内复现**：① 让引擎自己发出那次请求；② 用**源自身的公式**复算；
   ③ 带全量头/参数原样重放同一 URL。缺任一步都不算证据。
4. **兜底必须留痕**：允许 `catch` 兜底，但必须 `warnOnce`/可观测。**静默兜底是「反复出现的形同问题」的温床**
   —— 本项目一半以上的坑都是「某个字段拿不到 → 静默返回空串」。

### 交付纪律（缺一步用户会看到「改了没生效」）

**改了 `packages/core` / `engine-*` / `apps/server` 的代码 ⇒ 四步缺一不可**：
① 改代码 → ② `node apps/desktop/build-server.mjs` 重打 bundle → ③ 冒烟（换端口起实例打接口，
**别复用 3000**：旧进程占端口时新实例会 EADDRINUSE 静默起不来）→ ④ **明确告知用户重启 `start-server.bat`**。

**只改前端**（`apps/web`）⇒ `pnpm --filter web build` 重建 `apps/web/dist` 即可，服务端按请求读 dist，**不用重启**。

### 批量任务纪律（用户明确要求，违反会打挂本机/局域网）

- **限流**：不得占满带宽，上限 **≤ 线路 30%**（`YUEDU_NET_LINK_MBPS` / `YUEDU_NET_MAX_BPS`）。
- **静默后台**：`… > tmp/<日期>.log 2>&1 &`，跑前 `curl 127.0.0.1:3000/api/diag?reset=1`、跑后复核。
- **跑批量期间禁止并发其它网络请求**（探针/诊断脚本也不行，会让整轮样本作废）。
- **跑全量基线时机器必须空**：并发跑测试/构建会制造成簇的假 TIMEOUT。
- **diff 报「由通过变失败」⇒ 必须单并发复跑定性**（`--only "源A,源B" --concurrency 1`）：抖动/限频/挑战页/
  域名失效都会伪装成回归（历史 14 处「回归」里 12 处噪声、2 处站点侧、0 处代码回归）。

### 其它硬约束

- **每条 bash 命令前置** `export PATH="/usr/bin:/bin:$PATH"`（本机 PATH 会周期性丢 `/usr/bin`）。
- **行尾**：本仓两种行尾并存（多数 CRLF，也有纯 LF）。优先用 Edit 工具（按内容匹配、保留行尾）；
  用 python 时读写都传 `newline=''`；**任何写入后立刻 `git diff --stat` 核对**（爆表就 `git checkout --` 重做）。
- **`WORKER_SRC` / `URL_PREP_SOURCE` 是模板字符串里的源码** ⇒ 注释里**出现反引号会截断模板**（已踩四次），改完立刻 typecheck。
- **`tmp/` 被 .gitignore**：`git add tmp/xxx` 会让整条 add 失败，需要 `-f`。
- **Chrome/无头浏览器**：`onBeforeUnmount` 类清理、`location` 刷新（见 handover-manual 环境陷阱）。

---

## 用户偏好与输出约定

- 风格**干练直接**：不铺垫、不客套、不写长篇总结；**结论先行**，再给证据（源码行号 / 实测数字）。
- 用户前提有误时**直接指出并给修正**，不要迎合。
- **把用户当 0 基础**：每个专业概念打比方解释；每条命令可直接复制并说明「这步在干嘛、为什么」；
  步骤要小、每步有可验证产出。
- 有疑问时**列出清单一次性问清**，不要反复打断。
- 汇报四件事：**症状 → 真因 → 实测数字 → 提交号**。
- **安装失败移交协议**：任何依赖/工具安装重试 2 次仍失败 ⇒ 停止重试，交给用户本地安装，并给可直接复制的
  步骤或已换国内镜像的链接。

---

## 术语 & 别名映射

| 术语 | 含义 |
|---|---|
| **L1 / worker** | 规则求值的两条路径。L1 = 宿主 `new Function`（同步 HTTP 会阻塞事件循环）；worker = 沙箱池里的子线程 |
| **类X（类BM/类BK/类BN…）** | 缺陷**类别代号**（缺陷分类法里的编号），用于「按类别修」与回归锁命名 |
| **RULE_PARSE / NETWORK / TIMEOUT / SOURCE_DISABLED** | 引擎错误分类（见 `packages/core` 契约 `types.ts`） |
| **payload** | 引擎传给下一阶段的最小上下文（如 detail 页 URL、MacCMS 的 `vodId`），前端必须原样回传 |
| **itemKey** | 本仓书/剧唯一键 = `源ID ∐ payload 里的 bookUrl/vodId/url`（Legado 用 `bookUrl` 作主键的等价物） |
| **toc** | 目录（table of contents）；`tocUrl` = 目录页 URL |
| **kind** | 源内容类型：`book`(默认) / `image`(漫画) / `audio` / `file` / `video` / `article`；**漫画是 `image` 不是 `comic`** |
| **五哥/七猫/宜搜/星空** | 语料里的真实源名简称（见 `npx tsx scripts/src.mts find <名字>`） |
| **Phase 0** | **长期共存线**（不是「做完关闭」）：引擎侧持续修缺陷类别 + 基线护栏 |
| **5-1 / 4-3 之类** | 用户某轮需求清单里的**条目编号**，提交信息与文档都沿用该编号便于回溯 |

---

## 环境与常量

| 项 | 值 |
|---|---|
| 仓库 | `F:\yuedu_PC`（git 本地，**无远端**） |
| 参考源码 | `F:\legado`（Kotlin/Android，**只读**，一切语义以它为准） |
| 运行时 | Node ≥ 22（managed：`C:\Users\SATAN\.workbuddy\binaries\node\versions\22.22.2-3\node.exe`） |
| 包管理 | pnpm workspaces（`packages/*` + `apps/*`） |
| 服务端口 | **3000**（Fastify + 静态托管 `apps/web/dist`）；复核用的临时实例请换 3401/3402/3405 |
| 起服务 | 正式入口＝双击 `YueDu.exe`（客户端，自带服务，PC 口 3100）或 `YueDu.exe --server-only`（同一份 exe，服务+托盘，3000）；`start-server.bat` 自 2026-11-24 起**只作开发兜底**（3000、无托盘、无壳级数据目录锁、关窗即停；**必须保持纯 ASCII**） |
| 语料 | `data/seed/bookSource.json`（485 源，单个 Legado 数组；原 `data/sources/book-482/` 已于 `#651` 删除；**不入库，本地自备**） |
| 基线快照 | `data/baseline/*.json`（**当前保留最新三批：`bn1..bn8` 737 源、`r21..r28` 737 源、`bz1..bz4` 400 源**；2026-09-25 及更早批次已于 2026-11-25 清理删除） |
| 网络层事实 | 本机沙箱代理对「未命中」的外站请求会回一句**占位短文案**（实测 404 + 18 字节 `route snapshot 不存在`）⇒ 见到不像站点风格的短文本，先怀疑网络层，别归因到站点/代码 |
| 网络护栏默认 | 并发 6 / 单主机 2 / 带宽 ≤ 线路 30% / 响应体 8MB；幂等 GET 连接阶段失败自动重试 1 次（`YUEDU_NET_RETRY`） |
| 关键环境变量 | `YUEDU_DEBUG_HTTP=1`（core fetch 出口留痕）· `YUEDU_DEBUG_SYNCFETCH=1`（同步 curl 留痕）· `YUEDU_DEBUG_DETAIL=1`（detail 字段级）· `YUEDU_TRACE_PARSE_HTML=1`（DOM 解析调用栈）· `YUEDU_BITMAP_OUTPUT=png` · `YUEDU_WORKER_SAB_MAX_MB`(256) |

---

## 已确认参考资料链接

**当前有效（live）**
- `project-status.md` —— 待办 / 阻塞 / 里程碑
- `dev-plan.md` —— 当前开发计划与范围
- `porting-roadmap.md` —— 移植路线（阶段 / 兼容 / 回滚）
- `handover-manual.md` —— **第一入口**：跑起来、诊断工具箱、环境陷阱、SOP
- `legado-capability-matrix.md` / `engine-integration-spec.md` —— 能力对照与引擎接入契约

**原始数据（ref，只读）**
- `../ref/legado-capability-matrix-full-20260928.md` —— 能力矩阵全表（字段/Java API/AnalyzeRule 方法）
- `../ref/phase0-baseline-20260928.md` —— Phase 0 实测基线与过程数据

**历史快照（archive，只读）**
- `../archive/handover-changelog-20260928.md` —— 交接文档 §4 的历次批次记录（第 1~23 批）
- `../archive/*-snapshot-20260928.md` —— 重构前的 6 份原始文档全量快照

> 变更历史不写在此处，变更记录统一写 `docs/rounds/`（2026-10-26 起；更早的在 `../archive/logs/`）。
