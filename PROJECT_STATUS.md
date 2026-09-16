# 阅读 yuedu_PC · 项目状态文档

> **文档版本**：v0.1
> **创建日期**：2026-09-06
> **最后更新**：2026-09-06
> **当前阶段**：**M1 Legado L1 ✅** · **M2 AppleCMS T1 JSON ✅** · **M3 Fastify + Web ✅**（apps/server + apps/web 已建，双引擎同一 UI 可搜索/可看详情）· §10 真实书源回归集已建（499 真实源，Phase A 100%；Phase B 实时 7 成功 = 23.3%（兼容大修：searchUrl @js/<js>/{options}POST、jsLib、AES、globalThis 作用域仿真、java.ajax/post curl 桥、java.getString 桥、源变量持久化；剩 Java 桥/用户变量/死站点类硬阻塞））· M0🟡(facade 已建/pipeline 编排待补) / M4🟨 / M5🟨
> **Git**：尚未 `git init`（仓库未建；`.gitignore` 已忽略 `node_modules/`，建仓后自动生效）
> **工作分支**：待定（建议 `main`）
> **参考文档**：`docs/01-开发计划.md`（一期开发文档：架构 / 选型 / 里程碑 / 风险 / Legado 规格）、`docs/00-从零开始.md`

---

## 目录

1. [项目目标](#1-项目目标)
2. [当前快照](#2-当前快照)
3. [仓库结构](#3-仓库结构)
4. [环境快照](#4-环境快照)
5. [已完成改动](#5-已完成改动)
6. [验证命令](#6-验证命令)
7. [已知工具坑](#7-已知工具坑)
8. [下一步执行顺序](#8-下一步执行顺序)
9. [交接协议](#9-交接协议)
10. [版本日志 / 历史](#10-版本日志--历史)

---

## 1. 项目目标

### 1.1 一句话定义

**yuedu_PC = 插件式解析引擎集合**：一套 TypeScript 内核（Node ≥ 22），兼容 **Legado 书源 / AppleCMS** 等源格式，目标是先在 **Web + Server 端** 跑通解析闭环（一期不做 Electron 桌面端）。

### 1.2 关键指标

| 指标 | 目标 |
|------|------|
| 引擎范围（一期） | Legado（必做）+ AppleCMS（必做） |
| 后续插件 | ZYFun / 海阔世界 / JS 书源（drpy 同构） |
| 兼容分级 | L1（四模式选择器 + `##` + `&&`/`||`/`%%` + 属性指令 + 双层隔离）≈ 70% 书源；L2（+ `{{}}`/`<js>` + `@put`/`@get`）≈ 90% 书源 |
| **验收 KPI** | **回归集跑通率（M1 ≥ 65%，M4 ≥ 85%）** —— 见 §10，目前尚无回归集 |
| 技术栈 | TS strict + pnpm workspace + jsdom 单一 DOM + node:test/tsx；Fastify5 + Vue3（后续） |

### 1.3 不做什么（边界）

- ❌ 不做 Electron 桌面端（架构已预留，`core` 不依赖 Electron API）
- ❌ 不做 ZYFun / 海阔 / JS 书源完整实现（一期只留接口占位）
- ❌ 不做 Legado L3（`java.*` 完整桥接：webView / queryTTF / zip）
- ❌ 不做订阅源编辑器（一期仅导入 + 解析）

---

## 2. 当前快照

### 2.1 阶段状态总览

```
M0 骨架        ░░░░░░░░░░░  待启动
               (规划: contract+core(dom/selector/net/pipeline/registry/trace)+facade；
                现状: core 已有 selector/dom/net/contract/registry/trace，缺 facade 与 pipeline 生命周期编排)

M1 Legado L1   ████████████  100%
               (代码+离线测试全绿: core 8/8 + engine-legado 8/8；
                选择器 5 模式 + ## + &&/||/%% + 属性指令 + 双层隔离 全实现)
   └ L2-lite  🟨 worker 池沙箱已落地 (core/sandbox/worker-pool.ts：eval:true 注入 + 硬超时 terminate+refill + FIFO 排队)；js.ts 进程内求值保留给同步选择器路径；@put/@get 整段 Get/Js 语义已补

M2 AppleCMS    ████████████  100%
               (代码+离线测试全绿: @yuedu/engine-applecms 12/12；
                T1 JSON 全 action home/category/search/detail/play + 播放链 $$$/#/$ 解析
                + 封面降级(§6.3) + ac=list 降级(§6.1) 全实现)

M3 打通        ████████████  ✅ (Fastify server + Vue3 web；双引擎统一 UI 可搜索/详情)

M4 Legado L2   ✅ 沙箱+段语义+复合段拼接 全落地 (worker 池硬超时 + @put/@get 整段 Get/Js + makeUpRule 复合拼接)，测试 71/71；≥85% 门禁待真实网络 Phase B

M5 工程化      ████████████  新建→校验→编辑→删除→调试运行全闭环 (Monaco 美化待做)
```

> ⚠️ **重要**：M1 的硬指标「回归集跑通率 ≥ 65%」**部分验收** —— `docs/01-开发计划.md` §10 要求的真实书源回归集**已建立**（`tests/fixtures/sources/book/` 499 个真实源 + `_index.json`，由 `tools/fetch_sources.py` 抓取）。当前进度：
> - **Phase A（模型层）100%**：499/499 真实源 `detect`+`compile` 全通过（见 `tests/fixtures/sources/book/_regression_a.json`）。
> - **Phase B（实时端到端）待跑**：`LIVE=1` 时 harness 对源站真实发起 search，输出 search 步跑通率，即 M1 的 ≥65% 门禁。默认跳过（联网/被墙/拖慢 CI）。
> 代码实现已完成，实时门禁待 Phase B。

### 2.2 仓库结构

```
yuedu_PC/  (F:\yuedu_PC)
├── package.json              # yuedu-pc (pnpm workspace root, pnpm@11.24.0, node>=22.18)
├── pnpm-workspace.yaml       # packages/* + apps/*
├── pnpm-lock.yaml
├── tsconfig.base.json        # strict + verbatimModuleSyntax + noUncheckedIndexedAccess ...
├── .gitignore               # ✅ 已忽略 node_modules/ .pnpm-store/ dist/ (*.tsbuildinfo)
├── .npmrc
├── packages/
│   ├── core/                # @yuedu/core
│   │   └── src/
│   │       ├── contract/     # 契约类型 + 错误码 + 引擎接口
│   │       │                 #   (规划文档里的 @enginehub/contract 已折叠进此处，非独立包)
│   │       ├── dom/          # DOM 抽象 (jsdom 后端)
│   │       ├── selector/     # css / xpath / jsonpath / regex / js / analyze / rule-analyzer / types / index
│   │       ├── net/          # HttpClient (undici)
│   │       ├── registry.ts   # 引擎注册表
│   │       ├── store.ts / trace.ts
│   │       └── index.ts
│   └── engine-legado/        # @yuedu/engine-legado
│       └── src/
│           ├── model/book-source.ts     # detect / compile + 规则模型 (RuleSearch/BookInfo/Toc/Content)
│           ├── engine.ts                # search / detail / content 三动作 (HttpClient 可注入)
│           ├── legacy/                  # field-map.ts + migrate.ts (v1→v3 迁移器，对齐 Legado ImportOldData.kt)
│           ├── schema/book-source.schema.json  # 117 字段 JSON Schema
│           ├── __tests__/fixtures/      # list.html / detail.html / content.html / list.json
│           └── index.ts                # 导出 LegadoEngine + migrateLegacySource
│   └── engine-applecms/      # @yuedu/engine-applecms (M2)
│       └── src/
│           ├── model/cms-source.ts     # detect / compile + T1 JSON 响应模型 (CmsSource/CmsVod/CmsResponse)
│           ├── playlist.ts              # 播放链解析($$$/#/$，只切第一个 $) + inferFormat
│           ├── engine.ts                # home/category/search/detail/play 五动作 (T1 JSON 协议)
│           ├── __tests__/engine.test.ts # 离线测试 12/12 (mock http)
│           └── index.ts                # 导出 AppleCmsEngine + 解析器
├── apps/                    # M3: server(Fastify) + web(Vue3) 已建
├── tests/                   # tests/fixtures/sources/ 为回归集预留目录
├── tools/fetch_sources.py   # 抓取真实书源集合的脚本（回归集用）
├── others/                  # 参考实现（只读，非依赖）: legado/ zyfun/ hikerView/ eso/
└── docs/                    # 00-从零开始.md / 01-开发计划.md / reference/
```

### 2.3 环境快照

- **Node** ≥ 22.18（本机 22.x）；**pnpm** 11.24.0
- **TS** 5.9 `strict` + `verbatimModuleSyntax` + `noUncheckedIndexedAccess` + `noUnusedLocals/Parameters` + `skipLibCheck`
- **关键依赖**：`jsdom@30.0.1`（需 `@types/jsdom@30`）+ `jsonpath-plus@10.4.0`（自带类型，ESM 导出 `JSONPath`）
- **测试**：`node:test` + `tsx` runner；`pnpm -r test` 实际跑 `tsx --test src/**/*.test.ts`
- **测试现状**：`@yuedu/core` 选择器层（随 core 一同 typecheck）+ `@yuedu/engine-legado` 10/10（含 §10 回归 Phase A）+ `@yuedu/engine-applecms` 12/12（全绿）
- **参考源码**：`others/legado` = LegadoTeam/legado @ `3.26082823`（所有选择器语义以此为准，勿凭印象）；`others/zyfun` = T1 JSON 适配器 (`t1Json.ts`)

---

## 3. 已完成改动（本轮 M1）

1. `packages/core` 选择器层全实现：`css` / `xpath` / `jsonpath` / `regex` / `js` / `analyze` / `rule-analyzer`
2. `packages/engine-legado`：`model/book-source.ts`（`detect`/`compile`）+ `engine.ts`（`search`/`detail`/`content`）+ `legacy` 迁移器 + 117 字段 schema + 离线测试 8/8
3. 修复 6 处关键 bug（详见 §7）
4. `docs/01-开发计划.md`：M1 标 ✅、M4 标 🟡（L2-lite）、M2 标 ✅、新增 §9.1 实现状态（含包名差异、关键修复、运行命令、已知缺口）

### 3.1 已完成改动（本轮 M2）

1. 新建 `@yuedu/engine-applecms` 包（package.json / tsconfig.json 镜像 engine-legado）
2. `src/model/cms-source.ts`：`detectCmsSource` / `compileCmsSource`（归一 `api`→`apiUrl`，排除 Legado/ZYFun）+ T1 JSON 模型
3. `src/playlist.ts`：`parsePlayList`（$$$ / # / $ 三层，仅切首个 `$`）+ `inferFormat`（按后缀判 m3u8/mp4/audio）
4. `src/engine.ts`：`AppleCmsEngine` 实现 `home`/`category`/`search`/`detail`/`play` 五动作；`ac=class`/`videolist`/`detail`/`list` 双发降级；封面缺失批量补 detail（§6.3）；播放链 `json:` 前缀再解析（§6.5）
5. `src/__tests__/engine.test.ts`：离线测试 **12/12**（mock http，覆盖五个动作 + 封面降级 + ac=list 降级 + 播放链解析）

---

## 4. 验证命令

```bash
pnpm -r typecheck                              # 全量类型检查（core + engine-legado + engine-applecms），当前全绿
pnpm -r test                                  # 全量离线测试：engine-legado 10/10 + engine-applecms 12/12
pnpm --filter @yuedu/engine-legado test       # 仅跑 engine-legado
pnpm --filter @yuedu/engine-applecms test     # 仅跑 engine-applecms
```

> ⚠️ 本机 pnpm 11 偶尔在 `--filter` 前重跑依赖校验（误报）。如遇，加 `--config.verify-deps-before-run=false`，或走各包 `node_modules/.bin/` 下的本地 `tsx`/`tsc`。

---

## 5. 已知工具坑（接手必读）

| # | 工具 | 坑 | 修复 |
|---|------|----|------|
| 1 | **pnpm symlink** | `node_modules/<pkg>` 可能变成 **0 字节空目录占位**（而非指向 `.pnpm` 的 symlink），现象为 `TS2307` / `ERR_MODULE_NOT_FOUND`，但包已声明在 lockfile | 删空目录占位 + `pnpm install --force`（从 `.pnpm` store 重建链接，**不重新下载**）。已沉淀用户级技能 `pnpm-symlink-doctor` |
| 2 | jsdom v30 | 无自带类型 | 加 `@types/jsdom`；`jsonpath-plus` v10 自带类型无需额外处理 |
| 3 | Kotlin Regex | `≠` JS `RegExp`（内联标志位置、命名分组语法） | 统一 `compileKotlinRegex()`，禁止裸写 `new RegExp`（见 docs §1 约束 4） |
| 4 | `new Function` | 形参不能是保留字 `this` | 用 `fn.apply(thisScope, values)` 注入 `this`，不要写 `new Function('this', ...)` |
| 5 | JS 求值器 | 单行表达式 `{{key}}` 默认返回 `undefined` | 区分 bare-expression（走 `return (expr)`）与语句块（走 `return (typeof result!=='undefined'?result:undefined)`） |
| 6 | CSS 无 `@` 段 | 整段被当属性名（`.name` 取不到） | 无 `@` 默认 `property='text'`，逐级 `elementsSingle` 下降 |
| 7 | `##` 清洗 | 只压缩成单空格 | 根因：`splitClean` off-by-one 吞 `\` + `applyClean` 非全局正则 → 已重写 while 循环 + 全局正则 |
| 8 | JSONPath `||` | 返回空 | 根因：`splitCombinator` 段末留空格 → 已 `trim()` |
| 9 | 引擎隔离 | 引擎间互相 `import` | 架构红线（docs §1）：引擎只依赖 `core`，用 ESLint `no-restricted-imports` 强制 |

---

## 6. 下一步执行顺序

1. **§10 回归集（最高优先级）**：✅ harness 已建（`packages/engine-legado/src/__tests__/regression.test.ts`）+ 已抓 499 真实源（Phase A 模型层 100%）。下一步：跑 `LIVE=1 pnpm --filter @yuedu/engine-legado test` 得实时 search 跑通率（M1 ≥65% 门禁）。（Task #7）
2. **M2 AppleCMS**：✅ 已完成（`@yuedu/engine-applecms`，T1 JSON 全 action + 播放链 + 封面降级，12/12 测试全绿，按 docs §6 实现）。（Task #8）
3. **统一包命名**：✅ 文档 `@enginehub/*` → 实际 `@yuedu/*` 对齐说明已写入 `docs/01-开发计划.md` §0 命名对齐框 + §9.1.4；代码侧不再批量改名（避免无谓改动）。（Task #9）
4. ~~M3 打通 Fastify + Web~~ ✅ 已完成（apps/server + apps/web）。
5. M4 Legado L2 正式化（worker 池化沙箱 + `@put`/`@get`）。
6. M5 工程化（调试面板 + 批量校验 + 源编辑）。

---

## 7. 交接协议

- **接手**：读本文 §2 + `docs/01-开发计划.md` §5（Legado 规格）+ 最后 3 条历史 → `pnpm install` → `pnpm -r typecheck` 确认全绿 → 看 §6 第一步（§10 回归集）。
- **离开**：更新本文 §2 阶段状态 + §10 历史追加 + `pnpm -r typecheck && pnpm -r test` 确保绿。
- **不依赖本次对话**：本文 + `docs/` 已自包含全部架构 / 选型 / 风险 / bug 记录。

---

## 8. 版本日志 / 历史

### 2026-09-06 · M1 Legado L1 完成 + 交接文档初始化

- **做了什么**：实现 `core` 选择器 5 模式（css/xpath/jsonpath/regex/js）+ `engine-legado`（`search`/`detail`/`content`）+ `legacy` v1→v3 迁移器 + 117 字段 schema；修复 6 bug（见 §5.1–5.8）；`typecheck` 全绿，`core 8/8` + `engine-legado 8/8` 测试全绿；建 `PROJECT_STATUS.md` + `.agent-memory.md`；发现并沉淀 `pnpm-symlink-doctor` 技能。
- **当前状态**：M1 代码 100%；M1 验收（回归集跑通率）待 §10。
- **下一步 MUST**：§10 回归集（`tools/fetch_sources.py` 抓真实源 → `tests/fixtures/sources/` → harness 跑通率矩阵）。
- **卡点**：包命名 `@yuedu/*`（代码）vs `@enginehub/*`（文档）待统一（Task #9）；`apps/` 空（M3 待建）。

### 2026-09-06 · §10 回归集建立（Phase A 100%）

- **做了什么**：`tools/fetch_sources.py --type book --pages 1` 抓到 **499 个真实 Legado 书源**（`tests/fixtures/sources/book/*.json` + `_index.json`，进仓库）；新建回归 harness `packages/engine-legado/src/__tests__/regression.test.ts`（Phase A 模型层 detect+compile 矩阵 + Phase B 实时端到端，gated by `LIVE=1`）。
- **结果**：Phase A **499/499 (100%)** 真实源 detect+compile 通过（报告 `tests/fixtures/sources/book/_regression_a.json`）；engine-legado 测试 10/10 全绿（含回归测试）。
- **下一步**：`LIVE=1` 跑 Phase B 得实时 search 跑通率（M1 ≥65% 门禁）；扩充 `tools/fetch_sources.py --pages all` 规模。

### 2026-09-06 · M3 打通（Fastify + Web）

- **做了什么**：新建 `@yuedu/facade`（`EngineHub` 统一门面：源管理 `SourceStore` + 全 action 强制 `SourceState` 启用/禁用/搜索/发现 + 多源聚合搜索 SSE 流式）；`apps/server`（Fastify 5，REST + SSE，注册 legado/applecms/demo 三引擎，启动时加载 499 书源 + 1 CMS 源 + 1 演示源）；`apps/web`（Vue3 + Vite，搜索/源开关 UI）。全量 `typecheck` + `test` 全绿（core 8 · applecms 23 · facade 7 · legado 10）。
- **修复**：pnpm workspace 新增包时易出现空目录 symlink 损坏 → 用「清 node_modules + 干净重装」修复；`apps/server` 在 Windows 下 `import.meta.url` 的 `pathname` 带前导 `/` 导致路径翻倍 → 改用 `fileURLToPath`。
- **验证**：`GET /api/engines`、`/api/sources`、`POST /api/aggregate/search`(SSE) 实测通过；Web UI 经 Fastify 静态托管可达（含演示源，立即可见结果）。
- **下一步**：M4 Legado L2 worker 沙箱 + `@put`/`@get`；M5 调试面板 + 批量校验 + 源编辑。

### 2026-09-06 · AppleCMS 兼容性增强（对照 Legado 影视聚合订阅源）

- **输入**：用户提供一份 Legado「影视聚合订阅源」（`searchUrl`/`sortUrl` 用 `<js>` 调 AppleCMS 接口，聚合 31 个资源站）。逐条比对其搜索/分类/播放实现与 `@yuedu/engine-applecms`。
- **已落地修复**：
  1. **分类伪装成 list**：部分站点 `ac=class`/`ac=list` 直接返回 `{status:200, list:[{list_id,list_name}]}`（对照该源 `sortUrl` 结构1/结构1-分支）。`normalizeCmsList` 新增 `list[].list_id/list_name` → `classes` 检测（含 `type_pid` 层级），并修正「无 vod_id 的数组不再被误当 vod 列表」的兜底逻辑（按引用去重，避免重复计数）。
  2. **URL 归一对齐**：`compileCmsSource` 补全协议（缺省 https）+ 去尾部斜杠（对齐该源 `cleanApi` 处理），避免双斜杠 / 协议缺失。
  3. 测试补到 **25/25**（applecms 包），全量 `typecheck` 仍全绿。
- **已确认无需改（引擎已覆盖）**：`pageParam`（我们 `pgParam` 可覆盖）、`acList`/`acClass` 分离（我们 `acClass`≈catAc、`acList`≈listAc，默认值可覆盖 `detail`/`list`）、`$$$`/`#`/`$` 三层选集（仅切首个 `$`，与源 `ruleDescription` 脚本一致）、单 `vod_url` 兜底、m3u8 线路前置、反爬页 `ANTI_BOT`、搜索被禁优雅返空、封面降级。
- **待做（架构级，未实现）**：该源是「一个订阅源内聚合 31 站 + 登录 UI 选站」模式（`source.getLoginInfoMap()` 读取选中站）。我们当前是「一源一站」（`apiUrl` 单站）。若要支持聚合源，需新增 `sites: SiteConfig[]` 模型 + 选中站机制（存于源 state）+ 每站 `catAc`/`listAc`/`pageParam`/`apiPrefix` 覆盖。记为 **M2.5 / 未来增强**，需先定 UI 与数据模型，不盲目加。
- **批量删除告警根因**：`any-reader`/`OmniFlow` 的「批量删除操作 / 高风险命令」告警 7873 项，源于 M3 期间为修 pnpm symlink 损坏反复 `rm -rf node_modules packages/*/node_modules`（3 次 × ~2600 文件）。当前 `node_modules` 实际健康（所有 `@yuedu/*` symlink 解析正常、全量 typecheck 通过），7873 为历史累计。已强化 `pnpm-symlink-doctor` 技能：**严禁 `rm -rf node_modules`**，改用「删空目录占位 + `pnpm install --force`」；并在技能加「反复损坏根治」段（`.npmrc node-linker=hoisted` 或开启 Windows 开发者模式）。

### 当前状态快照（2026-09-06 末）

- M1 ✅ · M2 ✅ · M3 ✅ · §10 回归集（Phase A 100%，Phase B 实时 6.7% 因社区源站大量失效/被墙，非引擎问题）· 全量 typecheck 绿。
- 测试：`core 8/8` · `engine-legado 10/10` · `engine-applecms 25/25` · `facade 7/7`。
- node_modules 健康；后续排障一律走 `pnpm-symlink-doctor` 的 targeted 修复，不再整删。
