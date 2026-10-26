# 2026-10-26-06 · 上游是逐字段解析（纠正）· Cookie 每次报警的真因 · 三条求值路的判定树

> 用户三问：① 上游 legado 是不是「一次解析 6 个字段」？② 每次启动都报 Cookie 解密失败，日志还有没有别的问题？
> ③ 现在是不是 worker / L1 / 快路 三条路，怎么选？
> 另外日志里 `1612 章 7.17s` + `[stall] ms=5206` 说明主线程被按住了，一并处理。

## 1. 上游是「逐字段」解析 —— 我上一轮说错了

`F:\legado\app\src\main\java\io\legado\app\model\webBook\BookChapterList.kt:236-279`：

```kotlin
elements.forEachIndexed { index, item ->
    analyzeRule.setContent(item)
    bookChapter.title  = analyzeRule.getString(nameRule)
    bookChapter.url    = analyzeRule.getString(urlRule)
    val info           = analyzeRule.getString(upTimeRule)
    val isVolume       = analyzeRule.getString(isVolumeRule)
    ...
    val isVip          = analyzeRule.getString(vipRule)
    val isPay          = analyzeRule.getString(payRule)
}
```

⇒ 上游同样是**每章 6 次 `getString`**，不是「一次解析出 6 个字段」。
手机端 2000 章 2-3s 的原因是：Rhino 作用域长期存活，单次求值**几乎没有固定开销**；
不是它把 6 个字段合并了。

**所以我们下一步不该去"合并字段"**（那会偏离上游语义），而该看 `getString` 内部
（JSONPath / CSS select / 规则正则每次是否重复编译）。本轮先不动，只记结论。

## 2. 「每次启动都报 Cookie 解密失败」—— 已不再重复

**真因**：旧实现只在解密失败时 `console.warn` 一句，然后**文件原样留在磁盘**，
下一次启动当然还是同一把错钥匙 + 同一份密文 ⇒ **每次必报**；更糟的是，
之后任何一次写 Cookie 都会把它**覆盖**（连找回的机会都没了）。

本轮改成：失败 ⇒ 改名留档 `cookies.json.bad-<时间戳>` + 打印两边 mtime，然后按空登录态继续。
用户 12:51 那次启动已经把它留档成 `data/cookies.json.bad-2026-10-26_04-51-28`，
`data/cookies.json` 已不存在 ⇒ **下次启动不会再报**（除非又产生一份新密文配旧钥匙）。

判据（用户日志原文，UTC）：Cookie 文件 10-25 03:30:56 · 密钥文件 10-25 10:59:58
⇒ 密钥比 Cookie **晚 7.5 小时**，即密钥被重建过；用现有 4 把候选钥匙逐个试解全部失败
⇒ 旧登录态不可恢复，需重新登录相关源。

## 3. 三条路的判定树（全部是**调用时静态判定**，不是学习/猜测）

`createHybridJsEvaluator` 的返回函数，顺序如下（命中即返回）：

| # | 条件 | 走向 | 典型脚本 |
|---|---|---|---|
| 1 | `YUEDU_JS_FASTPATH != 0` 且 `fastExprEligible(code)` | **快路**（宿主，模板缓存编译） | `var cid='x'; 'data:;base64,'+java.base64Encode(...)` |
| 2 | `libNeedsJavaBridge \|\| needsJavaBridgeL1(code)` | **L1** | 用了 `Packages.*` / `JavaImporter` / 未覆盖的 Java 类 |
| 3 | `documentNeedsL1(...)` | **L1** | 裸 `document`、或用到白名单外的 `document.*` |
| 4 | 绑定里有宿主 DOM（`$`/`result`/`src` 非字符串）且脚本调 DOM 方法 | **L1** | `result.toArray()` / `$('.x').text()` |
| 5 | bindings 不可结构化克隆 | **L1** | 绑定里带函数/Map/DOM 桥 |
| 6 | 其余 | **worker** | 含 `java.ajax` 的通用规则（真并行、不阻塞主线程） |

「快路」的判据（`fast-expr.ts`，**全部满足**才进）：长度 ≤2000；只允许字符串/数字字面量、
`var`、`+ ( ) . , ; : =`；标识符只能是本脚本 `var` 名或 `java`；`java.<X>` 的 X 必须在纯函数白名单
（`base64Encode/base64Decode/md5Encode/md5Encode16/encodeURI/timeFormat/strToBytes`）；禁控制流与副作用关键字。

路由结果每次都写在日志里：
`[toc] 1612 章目录 0.68s · conc=4 · fast · l1=0 worker=0 fast=1611 · 探测 1ms`

## 4. 本轮修的真问题：快路是同步的，会按住主线程

用户日志：`1612 章 7.17s` + `[stall] stall ms=5206 inflight=POST /api/run/stream`。
原因不是慢，而是**快路全部在主线程同步跑**：1612 章 × 6 次 `getString` 一口气做完 ⇒ 事件循环
5 秒不转 ⇒ 看门狗报 stall，期间其他请求/SSE 全卡。

修法：目录流水线**每 24 章 `setImmediate` 让出一次**（`engine.ts` 的 `tocEvalWorker`）。
代价：1612 章多 67 次让出（<2ms）；收益：最长阻塞从「整批」降到「24 章」。

实测（隔离实例，1612 章）：

| | 整请求 | 目录段 | `[stall]` |
|---|---|---|---|
| 让出前（满载时用户实测） | 7.17s（目录段） | — | **5.2s 一次** |
| 让出后（本机空闲） | 0.75 / 0.91 / 1.19s | 0.57 / 0.68s | **0** |

> 让出后的时间是空闲机的数；关键是**阻塞上限**从「整批」变成「24 章」，
> 满载时按 24×4ms ≈ 100ms 估算，远低于看门狗阈值。

## 5. 本轮产物

- `engine.ts`：`tocEvalWorker` 每 24 章 `setImmediate` 让出
- 复核：`npx tsc -p packages/engine-legado --noEmit` 干净 · engine-legado **280/280** · 隔离实例 1612 章 0.75~1.19s、`[stall]` 0
