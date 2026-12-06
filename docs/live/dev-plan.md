# Dev-Plan 当前开发计划

> 摘要：一期（Web + Server，引擎只做 Legado 与 AppleCMS）骨架与主要里程碑已落地；
> ★ **当前主线见 [`../ref/roadmap-2026-10-18.md`](../ref/roadmap-2026-10-18.md)**（P0 流畅 / P1 省心 / P2 源医生 / P3 定制层 / P4 远期）；
> 本文件的「阶段 1.x」属**历史阶段**（已交付）。任务编号与验收标准看 [`backlog.md`](backlog.md)（**编号唯一源**）。

---

## 1. 计划版本 & 周期

| 项 | 值 |
|---|---|
| 版本 | **一期（v1.x）**：Web + Server 端；引擎仅 Legado 与 AppleCMS |
| 周期 | 2026-09 ~ 进行中 |
| 基准源码 | `F:\legado`（LegadoTeam/legado @ `3.26082823`） |
| 当前正在执行 | **主线 = [`../ref/roadmap-2026-10-18.md`](../ref/roadmap-2026-10-18.md)（P0~P4）**：P0/P1/P2 已交付 · P3 ◐ 仅 `#465` · P4 未开工 ⇒ 下一刀需在 `backlog.md` 指定编号（`#525`/`#554`/`#543`/`#537` 待排）。Phase 1~8 与 `#211`/`#212`/`#217`/`#228` 均为**历史**（已交付）· 编号见 [`backlog.md`](backlog.md) |

---

## 2. 开发范围（In Scope）

| 模块 | 内容 | 状态 |
|---|---|---|
| `contract` | 公共数据模型、错误码、`RuleEngine` 接口 | ✅ 折叠进 `packages/core/src/contract/` |
| `core` | 管道编排、网络层、DOM 层、选择器层、JS 沙箱、引擎注册表、Trace | ✅ |
| `engine-legado` | 声明式书源（L1 选择器 + L2 JS 表达式） | ✅ 主干可用 |
| `engine-maccms`（原 applecms） | T1 JSON 协议（v10 为主），分类/搜索/详情/播放链 | ✅ |
| `facade` | `EngineHub` 统一入口，按 `kind` 分发 | ✅ |
| `apps/server` | Fastify：REST + SSE 流式聚合 + 用户数据（`/api/user/*` 24 端点） | ✅ |
| `apps/web` | Vue 3：源管理、搜索、详情、发现页、书架、阅读器、播放器、字典、设置 | ✅ 主体完成 |

> **命名对齐**：早期规划用 `@enginehub/*`，实际仓库已落地为 **`@yuedu/*`**；`contract` 不是独立包，
> 折叠进 `packages/core/src/contract/`。

---

## 3. 不在本次范围（Out of Scope，避免范围蔓延）

- **桌面端 Electron 外壳的系统能力**（托盘/文件关联/离线内嵌）→ Phase 7，架构已预留（`core` 不依赖 Electron API）
- **ZYFun 引擎（drpy）、海阔引擎** → 后续插件
- **Legado JS 书源（`mainJs` 动态解析）** → 契约已调研完毕，一期只留接口占位
- **Legado L3（`java.*` 完整桥接）**：webView / queryTTF 字体反爬 / zip 解压
- **RSS 引擎**（`engine-rss`）→ Phase 5（`#211`，按需）。⚠️ **入口已如实标注**（`#156`：导航写「RSS 订阅（引擎未实现）」+ 徽标 + `.rss-note`）⇒ **不再是「无说明的空页面」**
- **订阅源编辑器**（一期仅导入 + 解析）
- **照搬 Android UI / Android 专有层**（widget、悬浮窗、通知栏、Intent 分享）
- 本地字典（mdx/mdd 离线词库）→ 远期占位，UI 只给入口与说明，**不做假实现**

---

## 4. 任务拆解

> ★ **编号唯一源 = [`backlog.md`](backlog.md)**（任务 `#141` 起 / 待拍板 `D1` 起）。本文件**只留范围与验收口径**，
> 细节与验收标准看 backlog 对应条目，避免两份清单漂移。

### 已完成里程碑（详细实现状态见 `../archive/01-开发计划-snapshot-20260928.md`）

- **M1~M3**（2026-09-05/06）：Legado L1 选择器层 · AppleCMS T1 全 action + 播放链 · Fastify + Web UI 打通。
- **M4** worker 池化沙箱 + `{{}}`/`<js>` + `@put/@get` + bindings · **M5** 调试面板 + 批量校验 + 源编辑/新建。
- **AppleCMS 兼容性补强（25/25）**：`ac=class` 误判、协议补全、三层选集等。
- **2026-09 应用层主体**（用户逐轮实测驱动）：发现页（筛选隔离 / 分组下拉 / 卡片三行）· 书架（5-1~5-5 + 分组
  全套 + 管理模式）· 阅读界面（图片态 / 悬浮进度条 / 目录侧滑 / 书签 / 字典 / 选中菜单时机）· **字典全链路** ·
  影视播放页选集浮层 · 详情页目录与选集的正倒序 + 筛选 + 刷新隔离 · 长名 Tooltip。
- **工程化**：`scripts/baseline.mjs` 回归护栏 · `scripts/gen-capability-matrix.mjs` 能力矩阵 · `tmp/probe-*.mjs`
  端到端探针 20+ · docs 四区文档体系。
- **阶段性任务**（`#129` 类BP · `#141`~`#156` · `#143`~`#148` 等）逐条结论 + 提交号 → `backlog.md` §9 已归档索引
  + [`../archive/backlog-done-index.md`](../archive/backlog-done-index.md)。
- **当前测试实测（2026-09-28 15:47）**：629 条 = 620 通过 + 9 条环境失败（core 332 / legado 205 / maccms 40 /
  facade 33 / server 19）。

---

## 5. 依赖与外部资源

- **上游语义源**：`F:\legado`（只读）；第三方库行为查源码或文档。
- **语料**：`data/seed/bookSource.json`（485 源，`#651` 起语料只此一处；**不入库，本地自备**）；基线护栏 `scripts/baseline.mjs`。
- **运行时**：Node ≥ 22（`node:sqlite`、内置 `WebSocket` 都要 22+）；Electron 35。
- **人力/审批**：**当前没有待审批项**。`D1`~`D8` 全部结案，**下次拍板从 `D9` 起**（**报编号即可答复**）。
- **协作约定（用户 2026-09-28 定）**：**不新建分支**（全部工作在 `main`）；用户 Add 的支线任务完成即归档并
  **回归主线**，全文见 [`notes-collab.md`](notes-collab.md)。
- **网络**：站点可达性不受控（DNS 污染/限频/验签变更）⇒ 成功率天花板不在引擎。

---

## 6. 风险 & 预案

| # | 风险 | 影响 | 预案 |
|---|---|---|---|
| R1 | **DOM 不互通导致混接规则崩溃** | 架构级 | jsdom 单一 DOM；四种选择器操作**同一棵树** |
| R2 | 严格容器隔离导致一批书源失效 | 跑通率降 5–15% | `escapeAbsoluteSelector` 开关；由回归集定默认 |
| R3 | Kotlin `Regex` 与 JS `RegExp` 语法差异 | 大量 `##` 规则静默失效 | 统一 `compileKotlinRegex()`，**禁止各处裸写 `new RegExp`** |
| R4 | jsdom 性能不足（多源并发聚合） | 聚合搜索延迟 | 已加 DOM 解析共享槽（−39%）；必要时 `home/category` 走纯 JSON 快路径 |
| R5 | Jayway JsonPath 与 `jsonpath-plus` 语义差异 | JSONPath 规则失效 | 建对照测试表，逐条对齐返回值类型与过滤器语法 |
| R6 | 沙箱硬中断丢失状态 | 变量串数据 | 每次调用新建 context；`worker.terminate()` 后整池重建该 worker |
| R7 | 恶意书源（半信任代码） | 安全 | worker + vm 隔离 + 超时 + 内存上限；**不做绝对安全承诺** |
| R8 | 改求值器核心「好变坏」 | 已通过的源变失败 | 改完必跑基线 + `--diff`；每类修复补语料回归锁 |
| R9 | 引擎自伤（把本机连接能力打满） | 成规模假 TIMEOUT，同局域网设备一起卡 | 结构封顶（全局 6 / 单主机 2 / 带宽 30% / 体积 8MB） |

---

## 7. 验收标准

### 功能

- 双引擎（Legado / AppleCMS）在同一 UI 下可**搜索 → 详情 → 目录 → 正文/播放**全链路。
- 用户可见功能按 `porting-roadmap.md` 各阶段验收条目执行（如阶段 1 验收：**清空浏览器数据后书架/进度/设置仍在**；
  PC 与浏览器访问同一服务看到同一书架）。

### 性能

- SSE 聚合搜索**首条结果 < 1s**。
- 目录渲染不是瓶颈（2170 章实测 ~180ms，**慢在源**）。

### 兼容性 / 质量（唯一 KPI = 真实书源回归集跑通率）

- **分级门禁**：M1 ≥ 65%、M4 ≥ 85%（回归集见下）。
- **零回归**：改动后跑 `scripts/baseline.mjs` + `--diff`，出现「由通过变失败」必须单并发复跑定性。
- `pnpm -r typecheck` 全绿；`pnpm -r test` 除**已知 9 条环境失败**（沙箱禁止 spawn curl）外全通过。

### 回归测试集（M0 就要求的硬资产，不能拖）

1. 真实书源集合（社区语料；本机自备 `data/seed/bookSource.json`，**不入库**；缺失时回归集自动跳过）。
2. 每个源跑 **搜索 / 详情 / 目录 / 正文** 四步，记录每步成败。
3. 输出**跑通率矩阵**（源 × 步骤），作为唯一 KPI。
4. 分级门禁：M1 ≥ 65%，M4 ≥ 85%。

> 跑通率是当前**唯一**的进度指标。任何时候不要凭「感觉兼容了」推进。
> 旧版计划的完整条目（含 §5 契约细节、§5.13 编辑界面映射 86 框 vs 117 字段、AppleCMS 兼容性清单）见
> `../archive/01-开发计划-snapshot-20260928.md`。

> **口令「做日终总结」⇒ 按 [`notes-eod.md`](notes-eod.md) 逐项执行**（用户 2026-12-06 命名；本文件与
> `notes-release.md` 是它的细则来源，不再各自维护"今天该做什么"）。

### ★ 发版/收工固定动作（用户 2026-12-05 定）

每次执行「更新文档 → 重打 bundle / dist / release → 推仓库 → 推 GitHub → 日终总结」这套流程时**必须逐项过**：

1. **「设置 · 关于页」**：`CHANGELOG` 补当天一条（无变化也看一眼）；版本号构建期注入，改完 `package.json` 必须重建前端；
2. **`README.md`**：公开能力/发布方式/版本号规则有变化则更新（无变化跳过）；
3. **`NOTICE.md`**：许可、合规、发布产物与校验口径有变化则更新（无变化跳过）；
4. **GitHub Releases**：推 `public` 快照 ≠ 发版 —— 还要在 Releases 挂 `YueDu-<版本>-win.zip`
   （tag `v<版本>`，标题 `YueDu <版本>`，正文列本版要点）；
5. 日终文档 `docs/rounds/<date>-<seq>-<#issue>-eod.md` 收口。

### ★ 正式发版 = CI 全自动（`#970`）

**唯一正式路径**：本地只「升版本 → 推公开快照 → 打 tag」，出包与挂 Release 全在 CI。
完整步骤/判据/已知坑见 [`notes-release.md`](notes-release.md)（三步：改 `package.json` → push 快照 → `git tag v<版本> && git push origin v<版本>`）。

### ★ 发版检查清单（`#153` 落地；**打正式包前逐条过**）

| # | 检查 | 命令 / 判据 |
|---|---|---|
| 1 | 产物目录用**发布模式**生成 | `YUEDU_RELEASE=1 node apps/desktop/prepare-dist.mjs`（不拷源 + 清掉上次开发构建残留） |
| 2 | **产物里没有任何源**（硬证据） | `pnpm check:release`（或 `node scripts/check-release-clean.mjs [目录…]`）⇒ 必须 **exit 0** |
| 3 | 类型与测试 | `pnpm -r typecheck` 全绿；`pnpm -r test` 除**已知 9 条环境失败**（禁 spawn curl）外全通过 |
| 4 | 后端产物是最新 | 改过 `packages/*` ⇒ 先 `node apps/desktop/build-server.mjs` |
| 5 | 只绑本机、CORS 白名单 | `apps/server/src/index.ts` 的 `app.listen({ host: '127.0.0.1' })` 与 `cors.ts` 的白名单未被放宽 |

> ⚠️ 第 2 条**不是形式主义**：该脚本第一次运行就抓到
> `apps/desktop/release/win-unpacked/resources/book-482` 里有 **477 个源**
> ——一个**已经打出来的包带着源**。判据细节（为什么不能全文 grep `bookSourceName`）见脚本头部注释。

### ★ 版本号规则（2026-11-27 起；用户定）

- 格式：`<MAJOR>.<MINOR>.<YYMMDD><NN>` ⇒ `1.0.26112701`
  （三段式 semver，`package.json` 原样写这个值，npm / electron-builder 直接接受，**不补位、不改写**）。
- **前两位怎么升（2026-12-06 补齐）**：
  - `MAJOR`（第 1 位，现 `1`）：**只在「不向后兼容」时 +1** —— 用户数据必须迁移（DB schema 破坏性变更）、
    备份 / 源规则契约不兼容、产品形态根本改变；**日常功能与修复永不升它**。
  - `MINOR`（第 2 位，现 `0`）：**能力线级**新增才 +1（新增一整套引擎 / 新平台形态 / 新分发形态），
    不是每个功能批次；单批功能、修复、优化 ⇒ 前两位保持不动。
  - 前两位的变更**必须用户拍板**并记入当轮 rounds（属于会改变外部认知的版本）。
  - 举例：新增 Android 端能力线 ⇒ `1.1.26121001`；发生破坏性数据迁移 ⇒ `2.0.26121001`。
- 第三位（`YYMMDD`+`NN`）：**每次发版必变**；每天从 `01` 起，同日第二版 `…02`，跨天自动换日期。
  前两位升级时第三位**照常按当天日期+序号生成，不回零、不复用**。
- **三处一致**：`apps/desktop/package.json` 的 `version` = 「设置 · 关于」显示值 = release 目录与 zip 名
  （`release-1.0.26112701` / `YueDu-1.0.26112701-win.zip`）。
- About 页版本是**构建期注入**的（`apps/web/vite.config.ts` 读 `apps/desktop/package.json` 写成 `__APP_VERSION__`）：
  改完版本号必须**重建前端**再出包（`prepare-dist.mjs` 每次都会重建，正是为了防止旧 dist 被原样拷走）。
- 收尾出包（旧 release **只留最近三个**）：
  1. `node apps/desktop/build-server.mjs`
  2. `YUEDU_RELEASE=1 node apps/desktop/prepare-dist.mjs`
  3. `pnpm --filter @yuedu/desktop exec electron-builder --win --config.directories.output=release-<版本>`
  4. 确认 zip / 目录名用**展示版本**（不带任何补齐位），并删掉超出「最近三个」的旧 `release-*` 目录。
   - ★ **下载源要用镜像**（2026-11-28 实测）：直连时 electron zip 能下完，但构建辅助资源会 `HTTP 502 Bad Gateway` 中断；
     前缀 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 与
     `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/` 后一次通过。
   - ★ 打包应用内若含 `fs.rmSync` 大目录删除，注意沙箱环境会把删除劫持到回收站外部程序并超时——
     构建类命令必要时脱离沙箱执行。
