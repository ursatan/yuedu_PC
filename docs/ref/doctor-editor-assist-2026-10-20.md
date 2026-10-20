# 源医生 v2（无 LLM）：编辑/调试辅助设计（2026-10-20）

> 用户口径：**源医生不接 LLM**；对源做巡检、通过 toast 通道报告状态；在规则工坊/源编辑/调试通道做辅助、
> 给补丁建议；能拿到「当前编辑源的规则 + 调试信息 + 页面」。
> 本文 = **现状能力盘点**（哪些已有、哪些是断的）+ **无 LLM 能做的六件事**（含 API 契约与分期）。

---

## 1. 现状：源医生现在能做什么

| 能力 | 落点 | 覆盖 | 局限 |
|---|---|---|---|
| 离线分类（9 类） | `scripts/source-doctor.mts`（`#521`） | 729 源：JS 语法错 28 · 缺 URL 9 · 缺搜索 13 · 缺目录 14 · 未实现 API 14 · L1 强留 28 · 模板 7 · 搜索无占位 51 · 缺正文 11 | **只分类、不给修法**；`UNSUPPORTED_API` 名单已过期（okhttp3/JavaImporter/Bitmap 都已实现） |
| 规则 lint（11 条） | `packages/core/src/diag/rule-lint.ts`（`#542`） | 151 条发现；35 条 mec 补丁（L001 26 + L002 9） | **只能 CLI 批跑**，编辑器里看不见；补丁未应用（`#543` 挂账） |
| 结构校验 | `/api/sources/validate-all` | 全量结构必填 | 与 lint/医生**三套口径**未合并 |
| 联网冒烟 | `/api/sources/verify-batch` | 批量跑 search/detail（可 markOnError） | 需手动、会撞 CF/限流 |
| 运行诊断 | `/api/run` 的 trace（stage/rule/error） | 单次运行的分阶段错误 | **结果不给解释**（`SELECTOR_MISS@parse` 是啥？） |
| 系统侧 | `/api/diag`、`/api/system/errors`、`stall-report.log` | 主线程 stall/错误 | 与「某个源为什么坏」没连起来 |

**结论**：源医生的「**判**」已经够（179 条结构/语法发现），缺的是「**用**」——
没进编辑器、没单字段试跑、没页面探针、没归因解释、没巡检播报。这正是无 LLM 也能补的部分。

---

## 2. 无 LLM 能做的六件事（按投入排序）

### A. 编辑器内联诊断（P0，小）

- `POST /api/doctor/inspect`：`{ sourceId?, raw }`（**编辑器里的未保存 raw**，不是磁盘版）→
  `{ findings: LintFinding[], routing: { l1: boolean, reason: string }, required: [...] }`
- UI：每个字段旁一个状态点（红=L001/L002/L008，黄=warn，蓝=info），hover 出消息；
  `fix` 存在时给「修复」按钮 —— 编辑器是**路径式原地改**（`setPath`），补丁可直接落回。
- 复用：`#542` 的 lint 表 + `needsJavaBridgeL1`（同一实现，不复制）。
- 验证：改一个坏字段 → 点都亮；点修复 → 变绿。

### B. 单字段试跑（P0-P1，中）

- `POST /api/doctor/probe`：`{ raw, field, content? , url? }`
- 行为：内容取 `content`（粘贴的 HTML/JSON）或 `url`（走 `/api/proxy`；需要 JS 的走 `/api/sessions/render`）→
  用**该字段的规则**求值（core 的 `AnalyzeRule.getString`，与引擎同一份）→
  `{ value, length, error?, ms, hitCount? }`
- UI：字段旁「▶ 试跑」；结果直接显示「解出 2 字 / 命中 0 个元素 / SELECTOR_MISS」。
- 价值：这是写规则时最缺的反馈 —— 现在只能整源跑一个 action，不知道**哪条**字段坏。

### C. 选择器探针（P1，中）

- `POST /api/doctor/selector-probe`：`{ url|content, selector }` → `{ hitCount, samples: [outerHTML 截断 ×3] }`
- 0 命中时给**启发式候选**（纯规则，不用 LLM）：去掉 `@attr` 的纯选择器 ·
  `tag.class` ↔ `class.x` · 上一层父级选择器 —— 逐个试，报各自命中数。
- 价值：把「选择器写错」从猜变成看。

### D. 失败归因表（P0，小；把 `#521` 的分类变成「下一步」）

- 一张静态表（`diagnose.ts`）：`错误码/现象 → 可能原因 → 下一步`，例如：
  - `SELECTOR_MISS@parse` → 选择器 0 命中 → 先看页面是不是 CF/登录页（C 探针）
  - `HTTP 403` → 过闸/登录态 → 验证窗/登录
  - `JS_TIMEOUT` → 脚本死循环/同步阻塞 → 看 B 的 ms
  - `NO_URL` → 规则没产出 bookUrl → 用 B 试跑 bookUrl
- UI：调试结果旁「可能原因 + 下一步」。
- 价值：把「专家经验」固化成表（**A 项目 `troubleshoot.md` 的落地**）。

### E. 调试信息摘要（P0，小）

- 把 `/api/run` 的 trace（stage/rule/error/content 长度与前缀）做成**诊断卡**：
  「阶段=toc｜规则=chapterUrl｜错误=SELECTOR_MISS｜内容 12KB（疑似 CF 页）」。
- 价值：现在 trace 是原始数据，用户读不懂。

### F. 巡检 + toast 播报（P1-P2，小-中）

- 服务端定时（启动后一次 + 每 6h，`YUEDU_DOCTOR_PATROL=0` 关）：跑**离线** `validate-all + lint`（快、不联网）
  → 汇总差异 → 通过现有 **toast 通道**（`onToast` / `java.toast`）推一条：
  「源医生：3 个源规则异常（详情）」，点开进源管理筛选。
- 联网冒烟仍由用户手动 `verify-batch`（避免 CF/限流 + 打点污染）。
- 价值：用户不用主动想起来跑诊断。

---

## 3. 「能拿到什么」的边界（诚实版）

| 想拿 | 现在有没有 | 备注 |
|---|---|---|
| 当前编辑源的规则（未保存） | ✅ 前端有（`WorkshopEditor` 的 raw） | 通过 `inspect` 的 `raw` 参数传，不用落盘 |
| 调试信息（stage/rule/error） | ✅ `/api/run` trace | 需要「翻译」成人话（D/E） |
| 页面 | ◐ 能拿（`/api/proxy` 取静态页；`/api/sessions/render` 取渲染后 DOM） | 需要 JS 的页面走渲染（有成本，~秒级） |
| 站点侧 vs 源侧 vs 网络侧归因 | ❌ 现在没有 | 无 LLM 也能做**三选一**：HTTP 状态/内容形状/选择器命中数足够区分大部分 |

---

## 4. 分期（建议）

| 期 | 内容 | 产出 |
|---|---|---|
| **P0** | A 内联诊断 + D 归因表 + E 诊断卡 | 编辑器里能看到 lint 与「为什么坏」 |
| **P1** | B 单字段试跑 + C 选择器探针 | 「写一条、验一条」的闭环 |
| **P2** | F 巡检 + toast | 不用主动跑，异常自己报 |

**不做**：LLM 生成/改写规则（用户明确不接）、联网自动修（`#543` 的补丁仍走人审）、
让医生改用户源而不给 diff。

---

## 5. 与既有编号的关系

- `#543`（35 条补丁挂账）：A 的「修复」按钮就是把这批补丁变成**一键可应用**，应用时仍走人审。
- `#521`（离线底座）与 `#542`（lint 表）：**判据都复用**，不重写。
- 新编号：`#550`（A+D+E）· `#551`（B+C）· `#552`（F）。
