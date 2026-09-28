# Dev-Plan 当前开发计划

> 摘要：一期（Web + Server，引擎只做 Legado 与 AppleCMS）骨架与主要里程碑已落地；
> **当前正在执行的计划 = 阶段 1.4 前端用户数据迁移**（详见 `porting-roadmap.md`），
> 其余按 `project-status.md` 的待办优先级推进。

---

## 1. 计划版本 & 周期

| 项 | 值 |
|---|---|
| 版本 | **一期（v1.x）**：Web + Server 端；引擎仅 Legado 与 AppleCMS |
| 周期 | 2026-09 ~ 进行中 |
| 基准源码 | `F:\legado`（LegadoTeam/legado @ `3.26082823`） |
| 当前正在执行 | 阶段 1.4（前端数据上服务端）＋ 应用层体验按用户实测清单逐轮推进 |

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
- **RSS 引擎**（`engine-rss`）→ Phase 5（**当前前端已有路由但无引擎，属体验硬伤，需先隐藏或标注**）
- **订阅源编辑器**（一期仅导入 + 解析）
- **照搬 Android UI / Android 专有层**（widget、悬浮窗、通知栏、Intent 分享）
- 本地字典（mdx/mdd 离线词库）→ 远期占位，UI 只给入口与说明，**不做假实现**

---

## 4. 任务拆解

### 当前计划（顺序执行）

- [ ] **阶段 1.4 前端用户数据迁移**｜依赖：**用户拍板 `#66`**｜产出：`apps/web` 10 处 localStorage → `/api/user/*`
- [ ] 阶段 1.5 断网可用（服务端不可达时继续用本地缓存）
- [ ] `#129` jsoup 属性选择器带冒号值（引擎）｜独立｜产出：规则 + 回归锁
- [ ] `#127` explore `usedIndexes` 语义核实｜独立（**先读 Legado 源码，不要改代码**）
- [ ] `#111` / `#112` 静默空长尾（咪咕阅读 / Linpx）｜引擎｜先取证再定类
- [ ] Phase 2 阅读器深化（简繁转换 / 更多阅读设置 / 划线高亮 / 全文搜索）
- [ ] Phase 3 主题系统（**含 `#130` 字号/主题迁服务端**）

### 已完成里程碑（详细实现状态见 `../archive/01-开发计划-snapshot-20260928.md`）

- [x] **M1** Legado L1 选择器层 · **M2** AppleCMS T1 全 action + 播放链 · **M3** Fastify + Web UI 打通（均 2026-09-05/06）
- [x] **M4** Legado L2：worker 池化沙箱 + `{{}}`/`<js>` + `@put/@get` + bindings
- [x] **M5** 工程化：调试面板 + 批量校验 + 源编辑/新建（Monaco 化待补）
- [x] AppleCMS 兼容性补强（25/25）：`ac=class` 误判、协议补全、三层选集等

---

## 5. 依赖与外部资源

- **上游语义源**：`F:\legado`（只读）；第三方库行为查源码或文档。
- **语料**：`data/sources/book-482/`（482 源）；基线护栏 `scripts/baseline.mjs`。
- **运行时**：Node ≥ 22（`node:sqlite`、内置 `WebSocket` 都要 22+）；Electron 35。
- **人力/审批**：`#66` 需用户拍板；`#131`（单本书改分组入口）需用户定接口形态。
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

1. 真实书源集合（社区语料；本仓现用 `data/sources/book-482/`）。
2. 每个源跑 **搜索 / 详情 / 目录 / 正文** 四步，记录每步成败。
3. 输出**跑通率矩阵**（源 × 步骤），作为唯一 KPI。
4. 分级门禁：M1 ≥ 65%，M4 ≥ 85%。

> 跑通率是当前**唯一**的进度指标。任何时候不要凭「感觉兼容了」推进。
> 旧版计划的完整条目（含 §5 契约细节、§5.13 编辑界面映射 86 框 vs 117 字段、AppleCMS 兼容性清单）见
> `../archive/01-开发计划-snapshot-20260928.md`。
