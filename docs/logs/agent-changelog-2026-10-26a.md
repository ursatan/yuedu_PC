# agent changelog 2026-10-26a —— `#629` 目录求值性能：**20s → 2.2s**（生产实测，已达手机端区间）

> 承接 `-25d`（`#628`）。上一轮结论里有一条是**错的**，本轮先把它推翻，再给出真正的答案。
> 用户原话目标：「1600 章左右目录 legado 手机 App 端大概 2~3s 完成；我们的 Web 端 15~20s」。

## 0. 结果

| 口径 | `-25d` 结束 | 本轮结束 |
|---|---|---|
| 生产 `/api/run/stream` detail（bundle，1612 章） | **6.96s** | **2.13 ~ 2.22s**（4 次连测） |
| 探针（tsx 直跑，求值+组装） | 6.1~8.1s | 3.1~3.4s（`3.23` 见下面 RECYCLE 对照） |
| `l1-eval` 每请求增量 | 5（已修） | 5 |
| **`[stall]` 日志条数** | 每秒涨 ~1000 次 `l1-eval` | **0 条** |

生产比探针还快的原因：生产跑的是 esbuild **预打包 bundle**，探针走 tsx 按需编译（JIT 与模块加载都更差）。
⇒ **性能结论必须以 bundle 生产链路为准**，否则会系统性低估。

## 1. 先订正上一轮的一个错误结论

`-25d` 写：「lib 复用这条结构性走不通，与 `#624` 的 `realm.reset()` 冲突，已回退」，并据此挂了 `#629`
（"reset 策略重设计"）。

**这条归因是错的**，而且误导性很强 —— 它让人以为要去动 `#624` 的隔离语义。真相是两条**各自独立**的原因，
都能修，且都不需要动 `#624`：

| 真因 | 机制 | 修法 |
|---|---|---|
| ① lib 顶层 `this.xxx = …` | 旧写 `factory.call(realmGlobal)` ⇒ `this` 是 realm 全局 ⇒ `reset()` 每次抹掉 | 改 `factory.call(scope, scope)`，`this` = scope（与上游 `RhinoScriptEngine.eval(jsLib, scope)` 同形） |
| ② lib 的**隐式全局**（无 var 赋值） | 同样落在 realm 全局，同样被 `reset()` 抹掉；lib 一旦不再重跑就永远不会被重建 | 首次建好 lib scope 后立刻 `realm.adopt()`，把这些键并入 realm 的复位保留名单 |

`#624` 本身没有问题：它的 `reset()` 是为了解决「脚本 `var Proxy='1,2,3'` 污染全局」这个真 bug
（测试 780 在 `YUEDU_JS_VM=0` 下当场抓获）。要修的是**使用方式**，不是语义。
代码里原先那段「不能缓存复用 libScope」的注释已被替换掉，并写明它被推翻的经过。

## 2. 为什么上一轮调研没能定位到正确答案

不是没查上游，而是**测量方法失效**：本机（4 核 i3-4160）wall time 波动达 **±25%~±40%**，
同一份代码三次跑出 `3.76 / 4.83 / 5.81 ms/章`。在噪声里做 A/B，任何"优化"都可能是假的。

本轮改用的**不受负载影响的证据**，这才是能下结论的部分：

1. **受控微基准**（`tmp/probe-eval-cost-629.mts`）：无网络、同一池纯求值循环、取多次最小值。
   稳定度 ±5%（runs=[1.44,1.50,1.29] 这种）。
2. **worker 侧分段计时**（新增 `YUEDU_DEBUG_WORKER_TIME=1`，默认关闭、零开销）：
   直接把单次 eval 在 worker 里的时间拆成 `natives / pre / lib / bind / run / reset`。
3. **`pool.eval` 往返分布**（探针侧包一层，不动产品代码）：p50 / p95 / max。

⚠️ 分段计时的打印周期写成了每 400 次，而 worker 每 **100** 次 eval 就回收换新 ⇒ 计数永远清零、一行也没打出来
—— 这个失败反而直接暴露了真正的大头（见 §3.3）。改成每 50 次后数据才出来。

## 3. 本轮落地四处改动（每处都有上述证据）

### 3.1 jsLib 作用域复用（`#629` 的本体）

对齐上游 `app/src/main/java/io/legado/app/model/SharedJsScope.kt:103-124`：
`scopeMap = LruCache(md5(jsLib), ScriptBindings)`，`preventExtensions` 冻结，**从不 reset**。
本仓改为 `__yueduLibScopeFor(libText, libFns, natives, realm)`：按 `(libText, realm)` 缓存。

**唯一没有照抄上游的地方是 `preventExtensions`**（已显式标注「本仓自有设计」）：
上游是单层结构（scope 直接当求值作用域），冻结它能防跨求值污染；
本仓 `#611` step3 是**双层**（本次 bindings 层 `scopeObj` 的原型指向 libScope），
求值写入默认落 `scopeObj` 自身属性、**本来就进不了 libScope**，而 lib 自己的延迟赋值
（`this.xxx` 写在某个函数里而非顶层）会被冻结打成静默失败 ⇒ 冻结风险大于收益。

连带修掉一个**会在复用后变成真 bug** 的地方：原先 `source` 兜底与 `#611` 的 `bind` 结果都
**写回 libScope**。一复用就会把**第一次求值的 scopeObj** 固化进去 ⇒ 换书后仍在用上一本的
`source`/`java` 桩（真实串味）。现在两者都下沉到 `scopeObj`（每求值层）。

- 回退：`YUEDU_JS_LIBSCOPE_CACHE=0`
- 非 vm 模式（`YUEDU_JS_VM=0`）不复用：那里没有 `realm.adopt` 的等价物，保守维持原语义。

### 3.2 natives 快照按 realm 缓存

分段计时显示 `natives=0.35ms/次`（占单次求值 ~12%）。`__yueduBuildNatives` 本身只是遍历
65 个内置名读 `g[n]` —— 贵的是**每次读都要跨 vm context 边界**。名单在同一源里恒定
⇒ 按 realm 缓存，命中判据为「realm 相同 + 名单逐项同序相等」（postMessage 每次给的是新数组，不能用引用比较）。
⇒ `0.35ms → 0.08ms`。

### 3.3 worker 回收阈值按 vm 模式分档（**本轮收益最大的一处**）

`RECYCLE_AFTER_EVALS` 原为 100：**每 100 次 eval 就 terminate + 换新 worker**，于是该 worker 上的
jsLib 作用域、natives 快照、V8 JIT 预热全部作废，还要重编译 35KB WORKER_SRC。

- vm 模式（默认）：`realm.reset()` 已把 context 全局复位 ⇒ 「靠回收兜底泄漏」必要性很低 ⇒ **1000**。
  - 实测（七猫 1612 章，真网络）：`100 ⇒ 3.23ms/章`，`100 ⇒ 4.74ms/章`…统一口径对照见下。
  - 内存对照（4000 次 eval）：`100 ⇒ ΔRSS 134MB`，`1000 ⇒ ΔRSS 152MB`，两档 heapUsed 都稳定在 ~70MB ⇒ 安全。
- 非 vm 模式（`YUEDU_JS_VM=0` 回退档）：没有 realm，泄漏只能靠回收 ⇒ 保持 **100**。
- 回退 / 覆盖：`YUEDU_WORKER_RECYCLE`

对照数据（同一份代码，只改这个环境变量）：

| `YUEDU_WORKER_RECYCLE` | 求值+组装 | `pool.eval` p50 | p95 |
|---|---|---|---|
| 100 | 4.74 ms/章 | 11.53ms | 29.65ms |
| 1000 | **3.23 ms/章** | 9.13ms | 18.63ms |

### 3.4 `src` binding 按需下发

`src` = `bridgeDom(content)`，而目录求值里 content 是**整份章节表**。worker 隔离靠结构化克隆
⇒ 每章整份克隆一次。受控微基准对照（同 lib 同 code，conc=4）：

- 小 bindings：**1.29 ms/次**
- 带 1612 项 `src`：**4.60 ms/次**（贵 3.5 倍，占单次 eval 的 ~72%）

判据用标识符级（`identsOf`，不是字符串 contains）：脚本没提到 `src` 就不下发。
七猫 `chapterUrl` 规则里 `{{$.id}}` 占位符由宿主内联替换 ⇒ worker 收到的 code 根本不含 `src` ⇒ 直接省掉。
- 回退：`YUEDU_JS_TRIM_SRC=0`

⚠️ 这条是本迭代"微基准收益大、真链路收益小"的典型：裁剪后 bindings 实测只有 14 个键、`$`/`result` 各 6 个键
（真正的 content 并未作为 binding 传下去，它走的是别的通道）。**收益有限但方向正确、风险为零**，保留。

## 4. worker 侧单次 eval 的成本构成（分段计时实测）

一次 eval ≈ **3.0ms → 2.3ms**（natives 缓存后）：

| 段 | 优化前 | 优化后 | 说明 |
|---|---|---|---|
| `natives` | 0.35ms | 0.08ms | 跨 vm context 读 65 个内置名 ⇒ 已缓存 |
| `pre` | ~1.0ms | ~0.7ms | java 桩 / rpc 闭包 / localVars 等每次重建（**未优化，下一轮**） |
| `lib` | 0.5~0.7ms | ~0.05ms | 复用 + 放宽回收后基本消失 |
| `bind` | 0.004ms | 0.004ms | **可做但不值得**：`YUEDU_JS_LIBBIND=minimal` 实测无收益 |
| `run` | ~0.55ms | ~0.55ms | 真正跑脚本 + vm context 切换 |
| `reset` | ~0.55ms | ~0.55ms | `realm.reset()`（`YUEDU_JS_VM=0` 可省，但那条路整体更慢） |

## 5. 用户提的六个问题，逐条回答

（1）**「上游能共享 lib scope，我们为什么做不到？」** —— 能做，本轮已做。做不到的原因见 §1 两条真因。

（2）**「如果正确做法是 lib 复用，那 `#624` 是否有问题、是否需要修正？」** —— `#624` 没有问题，不需要动。
它解决的是「脚本污染内置全局」这个真 bug。要修的是**调用方把 `this` 指向 realm 全局**这个用法。

（3）**「`base64Encode` 不走 RPC，应该怎么实现、要不要修正？」** —— **不修正**。它在 worker 内用 Buffer 本地实现是
对的：走 RPC 反而每章多一次 worker↔宿主往返（Atomics.wait + postMessage），只会更慢。
`-25d` 里"`java.base64Encode` 占 3.8ms/章"是**假归因**：探针改写规则时漏了 `@js:` 前缀，对照档退化成字面量。

（4）**「lib 需要每次重建么？」** —— 不需要。上游从不 reset，`md5(jsLib)` 命中即复用（`SharedJsScope.kt:103-124`）。

（5）**「架构差异能否修正？」** —— 能。手机端单一长期存活 Rhino scope ⇒ `bindings.put` 是引用传递、零拷贝；
我们 worker 隔离必须克隆。这条路不能取消（它是 `java.ajax` 不阻塞主线程的代价），但可以**把每次的成本压小**：
本轮 20s → 2.2s。剩下的 ~0.7ms `pre` 是下一轮的空间。

（6）**「`#629` 是修正架构问题的么？」** —— 部分是：`#629` 原本登记为"reset 策略重设计"，实际落地时
**reset 一次都没改**（`realm.reset()` 照旧每次跑）。真正吃掉大头的是 §3.3 的回收阈值与 §3.2 的 natives 缓存。
⇒ 编号已按实际内容改述。

## 6. `#630`（自适应并发）现状

**没有动**。`l1-eval` 已从 1617/请求降到 5 ⇒ `#480-a` 当年降并发的动机（L1 同步求值阻塞主线程导致调度雪崩）
在当前负载下基本不成立；但**没有做过排队压测来证明**，所以仍然不敢直接把默认 4 调高。保留挂账。

## 7. 护栏

| 项目 | 结果 |
|---|---|
| `npx tsc -p packages/core --noEmit` | 干净 |
| `npx tsc -p packages/engine-legado --noEmit` | 干净 |
| core 全量 | **1048 / 1048** |
| engine-legado 全量 | **272 / 272** |
| server 全量 | **175 / 175**（含此前那条漂移的 `login-window`，本次环境干净也过了） |
| `scripts/docs-size.mjs` | 0 超标 |
| 回退开关逐个实跑 | `YUEDU_JS_LIBSCOPE_CACHE=0` / `YUEDU_JS_LIBBIND=minimal` / `YUEDU_JS_TRIM_SRC=0` / `YUEDU_JS_VM=0` / `YUEDU_WORKER_RECYCLE=100` 全部可用、无报错 |
| 生产 bundle 复核 | 重打后进包校验通过（`__yueduLibScopeFor` / `__yueduNatives` / `YUEDU_JS_TRIM_SRC` 均在 bundle 里） |

⚠️ **交付流程坑（已第二次踩）**：`start-server.bat` 跑的是**预打包 `apps/desktop/server-bundle.mjs`**，
改源码不会生效。上一轮 `-25d` 提交后 bundle 停留在 10-24 ⇒ 用户看到的所有 stall 都是旧代码的表现。
改完 core 必须 `sh apps/desktop/build-server.sh` + 重启，否则"明明改了却没效果"。

## 8. 本轮产物

- 改动：`packages/core/src/sandbox/worker-pool.ts`、`packages/core/src/selector/js.ts`、`.gitignore`
- 新增探针：`tmp/probe-eval-cost-629.mts`（受控归因微基准）
- 新增防坑脚本：`tmp/strip-worker-backticks.mjs`（清 WORKER_SRC 模板串内注释的反引号 —— 本轮又踩了一次，共 6 次）
- `.gitignore` 补 `data/vault.key`：`secret-vault` 运行时生成的密钥文件（0600），此前未被忽略、差点误提交
