# ADR-0005：错误码只约束新代码

- **状态**：已采纳
- **日期**：2026-12-17
- **适用**：`packages/core/src/contract/error.ts`、`packages/core/src/diag/**`、`apps/server/src/**`

## 背景

当前至少有四套并存的「错误表达」，各有各的消费者：

| 面 | 形态 | 规模/证据 |
|---|---|---|
| 引擎错误 | `EngineError` + `EngineErrorCode` 联合类型 | 12 个码（`contract/error.ts:12-24`），带 `stage`、`trace`、`retryable` |
| 诊断建议 | `DIAGNOSE_CODES` 字符串表 | 11 个码（`diag/diagnose.ts:236`），每个码配「原因 + 下一步」 |
| 源体检归因 | `FailReason = 'net' \| 'anti-bot' \| 'engine' \| 'rule'` | 4 类（`diag/source-assert.ts:16`），用于巡检分布 |
| 路由响应 | 多数 4xx + `{error:{code,message}}`；少数 **200 + `{error}`** | 例：`apps/server/src/app.ts:3625` 的字典端点 |

这四套不是简单重复：引擎码面向「哪一步失败」，诊断码面向「用户下一步做什么」，体检归因面向「统计分布」，路由形状面向 HTTP 客户端。强行统一成一张表，会让每一层都背上不属于自己的语义。

但不设规则，新代码会继续各造字符串：同一个「源被禁用」可能出现 `SOURCE_DISABLED`、`source_disabled`、`disabled` 三种写法，前端只能靠 `includes` 猜。

## 决策

1. **存量不动**：不改既有错误码、既有 200+`{error}` 端点、既有体检归因。存量形状由测试锁住，改动视为破坏性变更。
2. **新代码必须选一个已有的面**：
   - 引擎/规则/网络失败 → 抛 `EngineError`，`code` 只能取 `EngineErrorCode` 的 12 个值之一；不够用时**先扩联合类型 + 补诊断映射**，再使用。
   - 面向用户的「下一步建议」 → 在 `diagnose.ts` 增一条 `DIAGNOSE_CODES`，必须同时给正例（`diagnose-550.test.ts` 会检查每个码都有命中样例）。
   - 源体检/巡检统计 → 只用 `FailReason` 四类，不新增第五类。
   - HTTP 路由 → 失败用 4xx/5xx + `{error:{code,message,detail?}}`；**新路由禁止**再写 200 + `{error}`。
3. **码值格式**：大写蛇形（`SOURCE_DISABLED`），不复用 `message` 当码；`message` 是中文人话，`code` 是稳定标识。
4. **前端只按 `code` 分支**，不解析 `message`；新增码必须同时更新前端兜底文案（未知码显示「操作失败」+ 原 message）。
5. 新旧交界处做**边界映射**：旧端点返回的字符串码在新前端入口处映射到新码，不回头改旧端点。

## 后果

**收益**

- 新代码的错误形状可预测，前端不需要为每个端点写一套解析。
- 诊断码有正例测试兜底，不会出现「文档里有、实际永不触发」的死码。
- 存量端点不被搅动，`app-smoke.test.ts` 的响应形状断言保持稳定。

**代价**

- 四套面继续并存，读代码时仍要判断「这个错误属于哪一层」；文档必须把四层关系写清。
- 新增码要走 core 的发版路径，不能在某个路由文件里临时造字符串；跨包改动比「就地 catch」慢。
- 「新代码」的边界需要评审判断：改造旧端点时如果重写了错误分支，按新代码处理，可能顺带引入形状变化。

**验收**

- 新增的 `throw` 语句只使用 `EngineErrorCode` 中的值；`grep -rn "new EngineError('" apps/server/src packages/*/src` 的码值可逐条对照联合类型。
- 新增 `DIAGNOSE_CODES` 时，`diagnose-550.test.ts` 的正例表同步增加且通过。
- 新增路由的失败响应统一为 4xx/5xx + `{error:{code,message}}`；`app-smoke.test.ts` 增加对应断言。

## 替代方案

1. **一次性统一四套面**：会改动大量存量断言与前端分支，收益主要是「好看」，风险是阅读器与巡检同时回归。否决。
2. **只保留字符串、不建码表**：前端无法稳定分支，排障只能看中文 message。否决。
3. **把所有错误都映射成 HTTP 状态码**：引擎内部失败（选择器未命中、JS 超时）并没有天然状态码，强行映射会丢语义。否决。

## 修订记录

- 2026-12-17：首版。四套面的数量与行号基于 base `c5be11f`。
