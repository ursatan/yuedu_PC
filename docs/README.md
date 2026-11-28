# docs 总索引

> 本仓库文档的**唯一入口**。想找什么先看这里。
> 结构约定：**live = 当前有效**，**rounds = 每轮增量记录（只追加、不压缩）**，**archive = 只读历史快照**（含 2026-11-25 归档的 `archive/logs/` 旧流水），**ref = 大块原始数据**。
> ★ 2026-10-26（`#632`）起：**每轮新开一个 `rounds/` 文件**，不再往旧流水追加、也不再为了凑字数压缩旧表。

---

## 目录职责

| 目录 | 用途 | 规则 |
|---|---|---|
| **`live/`** | 【活跃工作区】正在使用、会被持续更新的核心文档 | 只保留**当前有效**信息；单文件正文**目标 4500~6750 字、容忍到 7500**（`#185` 2026-10-01 用户放宽：±500 内都算达标，**满足完整性优先，不为达标而压缩**，确需再拆分）；**禁止堆积历史**；超 7500 字先快照进 archive 再精简 |
| **`rounds/`** | 【★ 轮次记录区】每轮一份：做了什么、真因、实测数字、踩坑 | **只追加、写完不改、不设字数上限**；命名 **`<日期>-<当天第几轮>-<短名>.md`**（例 `2026-10-26-03-conc-default-web-build-docs.md`）；标题行写 `# <日期>-<NN> · #<编号> …`；编号体检 `node scripts/rounds-index.mjs` |
| **`archive/`** | 【归档快照区】过期版本、历史快照；`archive/logs/` = 2026-10-25 及更早的逐日流水 | **只读**，只做备份回溯，日常不编辑；`logs` 已并入此处，不再单独设目录 |
| **`ref/`** | 【静态参考区】原始 JSON / 长脚本 / 原始调试输出 / 大块对照表 | 主文档只放**链接 + 摘要**，不内嵌大段原始内容 |

---

## live/ 核心文档（当前有效）

| 文档 | 管什么 | 什么时候看 |
|---|---|---|
| [`live/agent-handover.md`](live/agent-handover.md) | **跨账号交接**：换账号/换平台后的启动清单、可复制的交接台词、必需资源位置（文档/探针/技能/记忆）、交接协议、往返交接 | **换账号时第一份读它** |
| [`live/takeover-prompts.md`](live/takeover-prompts.md) | **可直接粘贴的两段交接提示词**（从未参与 / 再次接手）+ 异常中断（429/积分/排队/断电）四态判定表 | **交接时把整段粘给新 Agent** |
| [`live/handover-manual.md`](live/handover-manual.md) | **新 Agent 自举手册**：跑起来、诊断工具箱、环境陷阱、SOP | 开工先读 |
| [`live/memory.md`](live/memory.md) | 铁律 / 用户偏好 / 术语映射 / 环境常量 / 参考链接 | 判断「该不该这么做」时 |
| [`live/agent-notes.md`](live/agent-notes.md) | **Agent 经验笔记（索引）** = 旧 `memory/MEMORY.md` 的详细版**入口**（旧记忆 2026-11-25 已归档到 [`archive/memory/`](archive/memory/INDEX.md)）。`#213` 从单文件按主题拆成 7 个分册，`#263` 二次细分（`notes-probe*` / `notes-conventions-{ui,cover,highlight}` / `notes-replace-*`）—— **原文搬运、零信息丢失** | **先看本行**，再去对应分册 |
| [`live/notes-collab.md`](live/notes-collab.md) | 分册·协作约定：编号唯一源 · 不建分支 · 小步提交 · 收尾同步五处 · 阈值口径 · 429 打断规避 · 「已定性·不做」 | 定「怎么交付/归档」时 |
| [`live/notes-probe.md`](live/notes-probe.md) | 分册·排查纪律（通用）：探针三个维度 + 通用教训 + 页面片段外置（D8-B） | 写探针 / 验收前 |
| [`live/notes-probe-ui.md`](live/notes-probe-ui.md) | 分册·排查纪律（UI）：浮层真实鼠标 · 滚动容器 · 断言防空转/对偶 · 端到端四坑 | 验浏览器交互时 |
| [`live/notes-env.md`](live/notes-env.md) | 分册·环境硬约束 + 批量任务纪律：沙箱拦截清单 · 行尾混用 · 起不了子进程 · 构建保护 | 命令跑不通时 |
| [`live/notes-conventions-ui.md`](live/notes-conventions-ui.md) | 分册·项目约定（界面）：主题三层 · 发现页三态 · 列表项作者来源 · 浮层菜单一二与朝向 | 动界面 / 列表 / 浮层时 |
| [`live/notes-conventions-cover.md`](live/notes-conventions-cover.md) | 分册·项目约定（封面）：封面四条口径 · 竖排排版 · 四条硬规则 · 字距魔数 | 动封面时 |
| [`live/notes-conventions-highlight.md`](live/notes-conventions-highlight.md) | 分册·项目约定（阅读）：高亮样式 vs 全局下划线 · 六种形状 · 两套浮层各关各的 | 动高亮 / 划线时 |
| [`live/notes-conventions-data.md`](live/notes-conventions-data.md) | 分册·项目约定（数据）：阅读样式归属 · 书内搜索 · 正文偏移坐标系 · 同步策略 · 源分组 · 协议与安全边界 | 动数据流 / 同步时 |
| [`live/notes-ops.md`](live/notes-ops.md) | 分册·服务端与源实测：「假死」真因 · GBK 源恒 0 条 · 判「源真坏」三条口径 · 流量护栏 v2 · 服务端不可达判定 | 批量实测 / 改护栏前 |
| [`live/notes-local-book.md`](live/notes-local-book.md) | 分册·本地书（`#202`）：四条不变量 · 解析判据 · 已知边界（`#212`/`#217`/`#228`） | 动本地书导入 / 阅读时 |
| [`live/notes-replace.md`](live/notes-replace.md) | 分册·净化（替换）·模型：上游三层生效模型 · 「起效」定义 · 三开关 · 易错四点 | 改净化规则时 |
| [`live/notes-replace-scope.md`](live/notes-replace-scope.md) | 分册·净化·范围：手动规则集 · 设置页 vs 阅读界面 · 本仓落地 · 为何不做 `manualReplaceRuleIds`/`scopeSource` | 同上 |
| [`live/notes-replace-js.md`](live/notes-replace-js.md) | 分册·净化·JS：`@js:` 八要点 · 沙箱 `with(Proxy)` 套 IIFE · `$N` Java 展开 · `\b`/`\B` ICU 折算 | 改 `@js:` / 正则时 |
| [`live/notes-desktop.md`](live/notes-desktop.md) | 分册·桌面端（`#209`）：托盘 · 全局快捷键双判据 · 文件关联 HKCU · 开机自启 · 偏好落盘 · 自检阶梯 | 动 Electron 外壳时 |
| [`live/notes-doctor.md`](live/notes-doctor.md) | **源医生使用说明**（无 LLM）：判/验/报三条链路 · 源管理 `?doctor=1` · 工坊内联诊断 · 试跑决策表（取页 vs 动态取页 · 物料按 tab） · 诊断卡 · 开关与边界 | **用医生或改医生前**（`#550`~`#556`） |
| [`live/notes-doctor-probe.md`](live/notes-doctor-probe.md) | 分册·源医生·试跑深水区（**怎么跑**）：发现试跑（三形态 + 分类地址求值 + 自动纠正）· 搜索试跑（`{{}}`/`<js>`/选项尾巴/两页分工）· 列表容器给元素 · 登录界面只校验规则不渲染 · `bookUrlPattern` · 详情/目录/正文自动取物料链 + 物料格式化 | 改试跑/探针时 |
| [`live/notes-doctor-probe-miss.md`](live/notes-doctor-probe-miss.md) | 分册·源医生·试跑结论（**怎么读**）：0 命中四态（自带容器 / `:eq` 兄弟序号 / `.N` 不在段末 / 元素命中无该属性）· JSON 项缺键 + 近似建议 · 4xx 错误页不作物料 · 目录字段作用域串项 | 看到「解出空」时 |
| [`live/backlog.md`](live/backlog.md) | ★ **挂账任务清单 = 编号唯一源** + **§1 当前主线状态表**（主线定义在 [`ref/roadmap-2026-10-18.md`](ref/roadmap-2026-10-18.md)）：任务 `#141` 起 / 待拍板 `D1` 起 | **决定「做哪一项」或要指定编号时** —— 报编号即可 |
| [`live/project-status.md`](live/project-status.md) | 当前目标、阻塞与风险、**已完成**、里程碑（**待办清单已移出到 `backlog.md`**） | 想知道「现在到哪一步了」时 |
| [`live/dev-plan.md`](live/dev-plan.md) | 当前开发计划：范围 / 不在范围 / 任务拆解 / 验收标准 | 规划新功能时 |
| [`live/porting-roadmap.md`](live/porting-roadmap.md) | **历史**移植阶段路线（Phase 1~8，已交付）、兼容性策略、**回滚方案** —— ★ 当前主线不在这里，见 [`ref/roadmap-2026-10-18.md`](ref/roadmap-2026-10-18.md) | 讨论「历史上移植到哪一步 / 出问题怎么退」时 |
| [`live/legado-capability-matrix.md`](live/legado-capability-matrix.md) | Legado 能力对照摘要 + 当前缺口 | 判断「某个能力实现了没」时 |
| [`live/engine-integration-spec.md`](live/engine-integration-spec.md) | 新引擎接入契约（`RuleEngine` 最小面 / 统一数据模型 / 筛选发现语义 / 接入 checklist） | 新增引擎或改共享层时 |
| [`live/engine-integration-impl.md`](live/engine-integration-impl.md) | 引擎适配落地（WebView 分层渲染 / 脚本内 URL 构造 / 空结果 hint / 源登录 / Rhino 兼容 / 用户源持久化） | 同上 |

## ref/ 原始数据（只读）

| 文档 | 内容 |
|---|---|
| [`ref/roadmap-2026-10-18.md`](ref/roadmap-2026-10-18.md) | ★★ **当前主线唯一路线图**（10-18 拍板）：A 流畅 P0 / B 省心 P1 / D 源医生 P2 / C 定制层 P3 / P4 远期；含判据与「明确不做」。**先看它，别拿 Phase 1~8 当主线** |
| [`ref/direction-eval-2026-10-18.md`](ref/direction-eval-2026-10-18.md) | 上文的论证与取证：stall 实证归因（272 次/4 天）· 重写与否 · AI/定制化路线 |
| [`ref/doctor-editor-assist-2026-10-20.md`](ref/doctor-editor-assist-2026-10-20.md) | 源医生 v2 设计（无 LLM）+ 现状能力盘点；**用法看 [`live/notes-doctor.md`](live/notes-doctor.md)** |
| [`ref/legado-capability-matrix-full-20260928.md`](ref/legado-capability-matrix-full-20260928.md) | 能力矩阵**全表**：27+11+12+13+2+1 字段逐条、74 个 Java API、34 个 `AnalyzeRule` 方法 |
| [`ref/tvbox-ecosystem-research-2026-11-28.md`](ref/tvbox-ecosystem-research-2026-11-28.md) | ★ **TVBox 引擎纳入开发报告（v2）**：9 个参考项目的许可三态（MIT 可移植 / AGPL 只取规格 / 保留所有权利禁用）· 协议规范提取（配置五外壳 · site type · spider 契约 · parse 链 · 仓库三形态）· 自有语料实测（697 站点 jar 占 77%）· A~G 路线图 |
| [`ref/tvbox-sidecar-design-2026-11-28.md`](ref/tvbox-sidecar-design-2026-11-28.md) | ★ **三运行时侧车方案**（JVM / CPython / JS）：语料普查（25 jar 全 DEX、803 js 两方言、30 py）· `SpiderRunner --serve` 行协议 · 运行时资产与体积预算 · **已知五坑**（super 自递归 / Proxy 缺方法 / okhttp4 参数序 / SharedPreferences / native 拒绝）· 降级矩阵 · S1~S5 分期 |
| [`ref/tvbox-source-management-eval-2026-11-28.md`](ref/tvbox-source-management-eval-2026-11-28.md) | **源管理评估**（并入 or 独立）：现有能力盘点 · 书源 vs 影视源差异矩阵 · 三方案对比 → **三层模型 + 同一列表 + kind 过滤** · 订阅实体扩展（单线路/多仓/本地 `clan://`）· **JSONC 硬需求（41% 语料）** |

| [`ref/phase0-baseline-20260928.md`](ref/phase0-baseline-20260928.md) | Phase 0 实测基线 + 滚动修复记录（过程数据，查证据用） |
| [`ref/probe-inventory-20260928.md`](ref/probe-inventory-20260928.md) | 探针**完整清单**（20+ 个前端 CDP 探针与取证脚本，常用项说明见 [`live/handover-manual.md`](live/handover-manual.md) §3） |
> 上游源码**不入库**（2026-09-28 用户要求）：`docs/ref/legado-src/` 曾放过 6 个常用 `.kt` 摘录，
> 现已移除 —— **上游全文在 `F:\legado`**（只读参考，`.gitignore` 已排除 `legado/`）。
> 需要对照语义时直接去 `F:\legado` 读，别把上游源码再拷回仓库。

## archive/ 历史快照（只读）

| 文档 | 内容 |
|---|---|
| [`archive/logs/INDEX.md`](archive/logs/INDEX.md) | **逐日流水归档索引**（2026-11-25）：原 `docs/logs/` 92 个 `agent-changelog-*.md`（约 1.12 MB）整体移入；命名沿革、查法、旧路径说明 |
| [`archive/memory/INDEX.md`](archive/memory/INDEX.md) | **旧记忆体系归档索引**（2026-11-25）：`memory/` 44 篇日记 + 10 篇 topics + `.workbuddy/memory/` 15 篇的原文快照与逐组索引；长期结论已并入外部记忆与 `live/notes-*` |
| [`archive/desktop-vs-server-data-relations-20261117.md`](archive/desktop-vs-server-data-relations-20261117.md) | 桌面端 / 独立服务的数据目录、端口、复用判定与导入导出覆盖范围的**只读核查原文**；现行口径见 `live/notes-desktop.md` §10 |
| [`archive/d13-ab-persistent-browser-plan-20261022.md`](archive/d13-ab-persistent-browser-plan-20261022.md) | `D13` A+B 真浏览器常驻会话（`WebContentsView` 池 + 服务端 CDP 常驻）**实施计划原文**；期 1/2 已落地，剩余跳转拦截见 roadmap |
| [`archive/handover-changelog-20260928.md`](archive/handover-changelog-20260928.md) | 交接文档 §4 的**历次批次记录（第 1~23 批）**：每批改了什么、真因、实测数字 |
| [`archive/trae-handover-2026-10-10.md`](archive/trae-handover-2026-10-10.md) | Trae 平台 2026-10-10 交接原文（真相源地图 / 三铁律 / 高频坑 / 接还流程）；与 `live/agent-handover.md` 重复，仅作史实 |
| `archive/02-交接文档-snapshot-20260928.md` | 重构前《交接文档》全量快照（含 §4 历史 + §9 自举段） |
| `archive/移植路线图-snapshot-20260928.md` | 重构前《移植路线图》全量快照（含 Phase 2~8 全部条目、功能全清单 × 移植状态表） |
| `archive/01-开发计划-snapshot-20260928.md` | 重构前《一期开发计划》全量快照（含 §5 契约细节、§5.13 编辑界面映射 86 框 vs 117 字段） |
| `archive/引擎接入规范-snapshot-20260928.md` | 重构前《引擎接入规范》全量快照（含 CDP 登录窗口四坑、导入格式表决等细节） |
| `archive/legado-capability-matrix-snapshot-20260928.md` | 重构前能力矩阵全量快照 |
| `archive/00-从零开始-snapshot-20260928.md` | 重构前《从 0 开始：搭建指南》全量快照（环境、抓源、测试集分层抽样） |

## docs/ 根级旧入口指针（6 份 · 只保留指向）

> 2026-09-28 文档重构后，根下这 6 份只剩「已迁移 → 新路径」指针：
> `00-从零开始.md` · `01-开发计划.md` · `02-交接文档.md` · `legado-capability-matrix.md` · `移植路线图.md` · `引擎接入规范.md`。
> **保留原因**：源码注释 / 脚本仍按旧文件名引用（`docs/01-开发计划.md`、`docs/02-交接文档.md`、
> `docs/移植路线图.md`、`docs/legado-capability-matrix.md`），archive 快照的历史叙述也按旧名指路。
> **规则**：勿删、勿追加内容；改现行内容请去 `live/` 对应文档（`dev-plan` / `handover-manual` /
> `porting-roadmap` / `legado-capability-matrix` / `engine-integration-spec`）。

## archive/logs/ 变更流水（已归档 · 只读）

> **2026-11-25 归档**：原 `docs/logs/` 整个目录移入 [`archive/logs/`](archive/logs/INDEX.md)（92 个文件、约 1.12 MB）。
> 2026-10-26（`#632`）起逐轮过程已由 `rounds/` 接管，logs 早已停写；留在 `docs/` 顶层只会误导「新记录写哪」。
> 索引入口：[`archive/logs/INDEX.md`](archive/logs/INDEX.md)（规模 / 命名沿革 / 查法 / 旧路径说明）。

---

## 文档维护硬性规则（每次改文档都要遵守）

1. **live 只维护当前生效信息**：已完成任务、过期方案**不要原地堆积** ⇒ 生成带时间戳快照进 `archive/`。
   ★ **待办清单只允许存在一份**（`live/backlog.md`）：其它 live 文档只放**指针**，
   不在两处维护同一份清单（两份必然漂移）。
2. **阈值触发**：live 单文件正文 > **7500 字**（目标 6750、±750 容忍；`#185`：**完整性优先、不为达标而压缩，
   确需再拆分**）⇒ ① 完整内容另存带时间戳快照到 `archive/` ② 精简 live 主文档（**按主题拆到 `notes-*` 分册**
   优于硬压）③ 在 changelog 追加归档记录。
   ★ **护栏**：跑 **`pnpm check:docs`**（`scripts/docs-size.mjs`，`#263` 新增；口径 = **非空白字符数**，超标 `exit 1`）。
3. **每轮新建 `rounds/` 文件**（不再写 `logs/`）：命名 `<日期>-<NN>-<短名>.md`，标题行带编号；
   `rounds/` **不设上限**（历史事实不压缩）。做完的任务从 `backlog.md` **删行**，
   `node scripts/rounds-index.mjs` 负责列全量、给下一个可用编号、并交叉校验编号状态。
   ⚠️ 早期文件用的是**序号**（`202609`~`202612`，同日可有多个）⇒ 那是历史遗留，**一律保留不动**。
   ★ **archive/ 一律豁免阈值**：归档快照含 2026-11-25 并入的 `archive/logs/` 旧流水，铁律是「不改已有内容」
   ⇒ 无法精简也不该精简，`docs-size.mjs` 对 archive **不设上限**。
4. **Markdown 规范**：标准 `#`/`##`/`###` 层级，禁止大段无层级文本；大段调试输出用
   `<details><summary>…</summary>` **默认折叠**；超长 JSON/脚本/原始返回**禁止内嵌**主文档 ⇒ 存 `ref/` 并写链接。
5. **信息分离**：live 放【结论 / 当前状态 / 生效约束 / 正在执行的计划】；过程、调试、历史变更放 `rounds`/`archive`/`ref`。
6. **每次改完文档**：在本轮 `rounds/` 文件里补一段（不新开文件）；只有"状态"变了才动 `live/`。

> 迁移/归档的历史操作记录见 [`archive/logs/agent-changelog-202609.md`](archive/logs/agent-changelog-202609.md) 的 2026-09-28 条目。
