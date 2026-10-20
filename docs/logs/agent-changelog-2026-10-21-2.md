# 2026-10-21（`#553` 源桩收敛：`makeSourceStub` 提到 core，探针与引擎同一份）

> `#551` 交付时留下的一笔账：试跑探针的 `source` 只给了**字段快照 + 自补 `getKey`**，
> 而真桩（含 `getVariable` / `get/put` / `getLoginInfoMap` / `getHeaderMap` / `hasLogin`）
> 长在 `engine-legado/src/engine.ts` 里、**未导出** ⇒ 两份实现，必然漂移。
> 这一刀把真桩提到 core，探针改吃同一份。

## 1. 症状 → 真因

**症状**：`#551` 端到端实测时，`@js: source.getKey()` 在探针里**静默返回空串**
（`typeof source.getKey === 'function'`，值却是 `''`），只能临时在服务端补 `getKey`。

**真因**：`selector/analyze.ts` 的 `entityStub` 对**取不到的方法**会回落成
「调用返回 `''`」的可下钻空桩 —— 于是「桩里没有这个方法」和「方法返回空」**长得一模一样**。
探针给的是纯字段快照 ⇒ 所有方法都落到这条回落路径。

> ★ 本轮实测到一条更狠的：**没有 source 绑定**时 `typeof source.getKey` **也是 `'function'`**
> （同样的可下钻空桩）。所以「用 `typeof` 判断桩在不在」必然判错 —— 这正是 `#551` 那个 bug
> 当初没被检查抓到、只能靠端到端撞出来的原因。已写成回归锁（`source-stub-553.test.ts` ④）。

## 2. 交付

| 件 | 落点 | 说明 |
|-|-|-|
| 源桩唯一实现 | `packages/core/src/source-stub.ts`（新） | `makeSourceStub` / `SourceStubOpts` / `SOURCE_KV_SLOT` / `readSourceKv` / `sourceKvGet` / `sourceKvPut` |
| 最小上下文 | `contract/engine.ts` 的 `SourceStubCtx` | 只含 `variables` / `loginInfo` / `cookies`；`EngineContext` 结构性满足 |
| 引擎 | `engine-legado/src/engine.ts` | 删掉本地 141 行（桩 + kv 三个函数），改 `import { makeSourceStub, SOURCE_KV_SLOT } from '@yuedu/core'`；唯一带 header 的调用点改成 `{ sourceHeaders, onPutConcurrent }` |
| 探针 | `core/diag/probe.ts` | `source` 语义改为**原始 JSON**（未桩化），内部 `makeSourceStub` 建桩；`sourceFields` 用 `cloneableFieldsOf(stub)`，与引擎同形 |
| 服务端 | `apps/server/src/index.ts` | 删掉 `probeSourceOf`（21 行半套桩），直接把 `raw` 交给探针 |
| 澄清 | `selector/js.ts` 的 `defaultSourceStub` | 加注：那是「**根本没有源**」的兜底，**不是**第二份桩；加方法要改 `source-stub.ts` |
| 回归锁 | `core/src/__tests__/source-stub-553.test.ts`（新） | 16 例，四类（桩面 / 副作用隔离 / 探针端到端 / 反例） |

**顺带收益**：登录信息族（`makeSourceLoginStub` 及其 3 个内部函数）参数类型也放宽到
`SourceStubCtx` —— 它们本来只用 variables/loginInfo，之前跟着 `EngineContext` 一起被绑死。

## 3. 三个设计点（写在文件头，改之前先读）

**① 参数是 `SourceStubCtx`，不是 `EngineContext`。**
探针没有 `http` / `sandbox` / `trace`。若签名要完整上下文，探针只能 `as unknown as` 硬塞 ——
之后谁在桩里用 `ctx.http`，在探针里就是静默 `undefined`（「假装有」的典型形态）。
给最小接口 ⇒ 缺什么编译期就报什么。

**② `putConcurrent` 的落点必须注入，不能写死。**
引擎语义 = `updateConcurrentRate(getKey(), v)`（真改本进程限频表）；但**试跑不该改限频**
——验证一条字段规则不是「运行期调参」。默认 no-op，脚本仍拿到 `true`（与真跑同形），
副作用隔离在探针之外。已用 `concurrentRateState()` 锁住（默认不写、注入后才写）。

**③ `getHeaderMap()` 缺省 `{}`，是诚实边界。**
引擎注入「源 header 规则 ⊕ 登录头」；探针没有请求上下文。依赖签名头的脚本，
试跑结果可能与真跑不同 —— 已写进路由注释与设计文档的边界表。

## 4. 实测（临时 `PORT=3101` + 独立 `YUEDU_DATA_DIR`，真实源 `7296`＝🌸爱丽丝书屋）

| 探针表达式 | 结果 |
|-|-|
| `source.getKey()` / `source.key` | `https://xn--vcsx64d.alicesw12.xyz/` ✓ |
| `String(source.getVariable())` / `source.variable` | `''` ✓（空串，不是 `'{}'` —— `#148` 的判据） |
| `(source.put('k','v-553'), source.get('k'))` | **`'v-553'`** ★ 收敛前只能得到 `''`（write 落在空桩里） |
| `source.get('nope')` | `''` + `EMPTY_CONTENT`（可见，不静默） |
| `JSON.stringify(source.getHeaderMap())` | `{}` |
| `JSON.stringify(source.getLoginInfoMap())` | `{}` |
| `source.getComment()` | `国内发布页：https://www.asw2.cc/` ✓ |
| `String(source.hasLogin())` | `true` ✓ |
| `String(source.putConcurrent("2/1000"))` | `true`，且限频表未改 ✓ |
| `source.bookSourceName` | `🌸爱丽丝书屋(免翻)` ✓ |

**回归**：core **818/818**（802 + 16）· engine-legado **232/232** · server 151（150 过，
1 = `#554` 既有抖动）· `tsc` 三包干净 · `server-bundle.mjs` 重建 ✓。
本轮无前端改动 ⇒ 不重跑 web build。

## 5. 诚实边界

| 项 | 现状 |
|-|-|
| worker 侧重建的 `source` | **仍是另一份**（`__yueduPrepareBindings` 按 `SOURCE_FIELDS_KEY` 重建 + 方法经 RPC 回流）。这是**跨线程不可克隆**的物理限制，不是重复实现 —— 方法面须与宿主桩同步，暂无自动校验 |
| `defaultSourceStub` | 「无源绑定」兜底形态，非第二份桩（已加注） |
| 探针的 `getHeaderMap()` | `{}`（见设计点 ③） |
| 探针的限频副作用 | 不写（设计点 ②），脚本返回值一致 |

## 6. 留账

- **`#554`**：`login-window.test.ts` 抖动（本轮全量又一次失败、单独跑通过，与 `#553` 无关）。
- 下一个可用号：**`#555`**。
