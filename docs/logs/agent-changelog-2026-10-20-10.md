# 2026-10-20（`#551` 源医生 v2-B/C：单字段试跑 + 选择器探针）

> 接着 `#550`（A 内联诊断 + D 归因表 + E 诊断卡）的第二刀。
> 要补的是**「写一条、验一条」的闭环**：改一条字段时，现在只能整源跑一个 action，
> 坏了也不知道是 6 条字段里的哪一条。用户口径仍是**不接 LLM**。

## 1. 交付

| 件 | 落点 | 说明 |
|-|-|-|
| 探针逻辑 | `packages/core/src/diag/probe.ts`（新，~520 行） | `probeField`（B：值/命中数/耗时/码）+ `probeSelector`（C：命中数/样本/0 命中候选） |
| B 接口 | `POST /api/doctor/probe` | `{ rule, content \| url, sourceId?, field?, mode?, isUrl?, baseUrl? }` → `{ ok, value, values, hitCount, samples, length, ms, code?, error?, hints? }` |
| C 接口 | `POST /api/doctor/selector-probe` | `{ selector, content \| url, sourceId?, maxCandidates? }` → `{ ok, hitCount, samples, candidates[{selector,hitCount,why}] }` |
| 编辑器 | `apps/web/src/WorkshopEditor.vue` | **试跑物料区**（粘贴 HTML/JSON 或 URL 取页，不入库）+ 每字段「▶ 试跑」+ 结论行 + **候选一键采用** |
| 归因表 | `core/diag/diagnose.ts` | 加 1 条判据：XPath/CSS 解析错 ⇒ `SELECTOR_MISS`（原来落 `UNKNOWN`） |
| 回归锁 | `core/src/__tests__/probe-551.test.ts` | 17 例（B 10 + C 5 + 反例 2），**17/17** |

## 2. 三条判据（为什么这么写，不是实现细节）

**① 命中数必须来自引擎同一份 `AnalyzeRule`。** 探针直接 `new AnalyzeRule(env)` + `createHybridJsEvaluator`
（同一条 L1/worker 分流）+ `makeRuleBridge`（`#313` 的唯一实现）。没有第二套求值器。
理由就是本仓自己的旧坑：`#158`「两处各写一份后来漂了」锁住 6 个源；探针若与真跑不一致，
用户会照着错的结论改规则 —— 比没有探针更糟。

**② 整轮只 parse 一次 DOM。** 0 命中时要试 N 个候选，若每个候选换一个 `AnalyzeRule` 实例，
就是 N 次 `parseHtml`（`#115` 实测：6.19MB 目录页单次常驻约 530MB、强 GC 不回收 ⇒ 多解析直接 OOM）。
做法是**一个实例跑到底**（`domCache` 只留一槽、同一份内容命中缓存）。

**③ 纯 JS 规则的命中数是 `null`，不是 0。** `<js>…</js>` / 整字段 `@js:` 没有「选中几个元素」这回事。
给 0 会让用户以为选择器写错了 —— 这是**诚实性**问题，不是显示问题。

### 顺带钉住的一条 Legado 语义

`AnalyzeRule.getString` = `getStringList().join("\n")`（实测：`.name` 在含 2 个 `.name` 的页上解出
`雪中悍刀行\n雪中悍刀行2`，**不是**取第一个）。我最初按「取第一个」写测试，跑出来是拼接串 ——
**测试写错了，引擎是对的**。改成按拼接断言，并顺势加了一条 `hints`：
单值字段却命中多个元素时明说「选择器大概率写宽了」（此前这是**静默**的：详情页书名会变成一大坨，没人报错）。

## 3. 实测数字（临时 `PORT=3100` + 独立 `YUEDU_DATA_DIR`，没碰用户的 `:3000`）

| 用例 | 结果 | 耗时 |
|-|-|-|
| `.title@text`（单值，命中 2） | 解出 8 字 · 命中 2 · 带 hints | 787ms（**冷启动**首调） |
| `.author@text`（list） | 2 条 | 97ms |
| `.writer@text`（0 命中） | `SELECTOR_MISS` | 86ms |
| 选择器探针（HTML，0 命中） | 3 个候选（class 频次 top3，各命中 2） | 206ms |
| 选择器探针（JSON，0 命中） | 4 个候选（`$.data.books` 2 · `[*]` 2 · `$.data` 1 · `$.code` 1） | 11ms |
| `@js:(((`（语法错） | `JS_SYNTAX` + 出错片段 | 139ms |
| `@js:source.getKey()` | 源 URL（修复后） | 6ms |

冷启动 787ms = jsdom + 求值器首次构造；热路径 11~206ms，交互无感。
回归：**core 全量 794/794**（原 777 + 新增 17）· 探针 17/17 · 归因表 4/4（加判据后仍全绿）· `tsc`/`vue-tsc` 干净 ·
`pnpm --filter web build` ✓（1941 modules / 2m3s）· `check:docs` 0 超标 · `check:caps` 100/100。

> ⚠️ 一次 `vite build` 报失败，但**不是代码问题**：卡在 `emptyDir`（清 dist）那一步，
> 沙箱的安全删除工具 `genie-trash` 超时（`ETIMEDOUT`）。换一个不存在的输出目录后一次通过。

## 4. 两个真问题（症状 → 真因 → 修法）

### ① `source.getKey()` 静默返回空串

- **症状**：探针里 `@js:source.key` 拿到 URL，但 `@js:source.getKey()` 拿到 `''`，且**不报错**
  （`typeof source.getKey === 'function'`）。
- **真因**：`core/selector/analyze.ts:608` 的 `entityStub` 对**取不到的方法**回落成「调用返回空串」的
  嵌套桩（这是刻意的活对象容错）。引擎侧不踩这个坑 —— 它用 `engine-legado` 内部的 `makeSourceStub`
  定义了 `getKey`；而探针只有字段快照，于是被嵌套桩接住 ⇒ **静默空**。
- **修法**：服务端 `probeSourceOf` 补 `getKey: () => bookSourceUrl`（Legado 上游就是这么定义的，
  不是我们推的）。已登记 **`#553`**：把 `makeSourceStub` 提到 core，彻底消除这两份源桩。

### ② `//h1@text` 归成 `UNKNOWN`

- **症状**：XPath 写成 `//h1@text` 时报「未识别的错误：Position 9: Unparsed tokens: @ text」，
  下一步却让用户「去看 trace」。
- **真因**：归因表里没有「选择器本身解析不了」这条判据 ⇒ 落到兜底 `UNKNOWN`。
- **修法**：归因表加一条（`Unparsed tokens|Invalid XPath|Invalid selector…` ⇒ `SELECTOR_MISS`），
  `next` 直接给出正确写法（XPath 取文本 `//h1/text()`、取属性 `//a/@href`）。
  **语料实测：`//…@text` 这种写法 0 例**（`//script[@src]` 是 XPath 谓词，不是 `@attr` 后缀）
  ⇒ 它几乎总是手写笔误，报出来是纯收益。

## 5. 诚实边界（不吹成「等于真跑」）

| 项 | 现状 |
|-|-|
| 规则求值 | ✅ 与引擎同一份 `AnalyzeRule`（**试跑结论 = 真跑结论**） |
| `source` 绑定 | ◐ 只有**字段** + `key`/`getKey`；`get/put`（落盘缓存）等**没有** —— 用到会落空串（`#553`） |
| Cookie / 登录头 / webView | ❌ 探针不注入（`ctx` 级能力）；脚本里 `java.ajax` 走 L1 缺省同步 HTTP |
| 需要 JS 渲染的页面 | ❌ 探针不渲染（渲染是秒级~十秒级且要开浏览器）⇒ 请在「站点探查」取到页面后**粘贴**进来 |
| 候选从哪来 | 纯规则：① 语法变体（去 `@attr` / 去 `##正则` / `class.x`⇄`.x` / 去索引）② 页面统计（HTML class 频次 / JSON 键路径）。每条都带 `why`，可复核 |

## 6. 回归里的一条**误报**（差点当成我引入的）

`apps/server` 全量 141 例里 `login-window.test.ts` 报 1 失败（「`clearLoginBrowserData` 应返回 removed=true」）。
第一反应是「是不是我加的路由把谁挡了」，于是做了对照：把 `index.ts` 换成 HEAD 版本 → **通过**。
看起来实锤，但接着查下去发现：

- 该用例 **只 import `browser-login` + core 的 `findFullChromium`，压根不 import `index.ts`**
  ⇒ 我的路由在**任何路径上都不可能**影响它；
- 同一份代码（我的版本）**连跑 3 次 = 失败 / 通过 / 通过** ⇒ 是真 Chromium 端到端用例的**抖动**
  （断言依赖「profile 目录能被删掉」，残留 Chromium 进程占着目录时就删不掉）。

结论：**不是 `#551` 引入的**。已登记 **`#554`**（先确证是不是残留进程占用，再决定加等待/重试还是换判据）。
教训留在这里：对照实验只做一次就下结论，会把环境抖动误判成代码回归。

## 7. 留账

- **`#552`**（下一刀）：离线巡检 + toast 播报。
- **`#553`**：`makeSourceStub` 提到 core。
- **`#554`**：`login-window.test.ts` 抖动（见 §6）。
- **`#543`** 35 条 lint 补丁仍挂账（用户定「暂不应用」）；`#551` 的「候选一键采用」是**人审内**的
  应用（只换这一条字段的规则串），与那 35 条批量机械补丁不是一回事。
