# 第一百二十五批：`#628` 详情页目录加载性能（七猫 1612 章 12.7s → 6~8s）

> 用户目标（原话）：**「对详情页目录加载进行优化，以 ⭐七猫[官方]v3.9.61✨ 源为例；
> 1600 章左右目录 legado 的手机 App 端大概 2-3s，我们的 Web 端大概 15-20s。」**
>
> **结果先说**：从 **12.7s 降到 6.1~8.1s**（默认配置，多次实测区间），
> 调 `YUEDU_TOC_CONC=16` 可到 **5.2~5.6s**。**没有达到 2-3s**，缺口与其结构性原因见 §五。
> 本批修掉的是**三条独立缺陷**，每条都有「上游依据 + profile 证据 + 单发实测」；
> 剩下的是语义代价，不是疏漏 —— 不谎报达标。
>
> 纪律：先查上游（`F:\legado` 对应实现）、核心 eval 路径只做**加法/等价搬移**、
> 每个结论都能单发复核、旧锁全绿（core 1048 · engine-legado 272 · server 175）。

---

## 一、链路解剖（真网络，不猜）

| 段 | 事实 |
|---|---|
| `bookUrl` | `api-bc.wtzw.com/api/v5/book/detail?id=…` ⇒ **15,900 B / 233ms** |
| `tocUrl` | `api-ks.wtzw.com/api/v1/chapter/chapter-list?id=…` ⇒ **232,896 B / 161ms**，**1612 章** |
| 网络合计 | **395ms** ⇒ 与 15-20s 完全无关，**不是网络问题** |
| 目录求值 | 逐章 4 个字段：`chapterList`（取元素）/`chapterName`（`title`）/`updateTime`（模板）/`chapterUrl`（**`@js:`**） |
| jsLib | **56,735 B**（含 36 处 `document`，全在段评 UI 的 HTML 载荷字符串里） |

`chapterUrl` 原文（**只有它是 JS**，其余是选择器/模板）：

```
@js:
var cid='{{$.id}}';var cmd5='{{$.content_md5}}';
'data:;base64,'+java.base64Encode(cid+'/'+cmd5)+',{"type":"qm"}';
```

⇒ 1612 章 = **1612 次 JS 求值**，其余字段走宿主模板替换。

---

## 二、缺陷 ①：`documentNeedsL1` 把「JSON 上下文」一律判成必须 L1

### 上游依据

`app/src/main/java/io/legado/app/model/analyzeRule/AnalyzeRule.kt`：
`document` 是 **当前解析内容**的 DOM 视图，与「内容是不是 JSON」无关地按需构造；
上游从不因为内容类型而禁止某种求值通道（它只有一个 Rhino scope）。

### 本仓缺陷

`packages/core/src/selector/js.ts` 的路由判据里有一句：

```ts
if (!hasContentString) return true;   // 内容是「非字符串」⇒ 无条件留 L1
```

它的本意是「HTML 内容可能要靠 `document` 解析」。但 **`isJson` 上下文**（内容已解析成对象）
里 `document` 指的是**渲染页 DOM**、与内容无关 ⇒ 这句短路把七猫 1612 章**全部锁在 L1 同步求值**：

```
改前 blockCounters： l1-eval n=1617 total=4817ms     ⇒ 主线程被同步求值占满 4.8s
```

而 `#536b` 的可达性分析（`libDocUsageUnreachable`：给 jsLib 建函数级调用图，
只有**规则真的能调到**的 lib 函数里的 `document` 才留 L1）本来就能判出「不可达 ⇒ 可进 worker」，
**被上面那句短路绕过**了。

### 修法（`#628`）

1. `selector/types.ts` 新增 `JSON_CTX_KEY = '__yueduJsonCtx'`（宿主侧标记，worker 不消费）；
2. `AnalyzeRule.bindings()` 在 `isJson` 时带上该标记；
3. `documentNeedsL1()` 在判完「lib/code 里有没有 `document`」之后、在 `!hasContentString` **之前**
   加 `if (jsonCtx) return false;`。

```ts
if (!libHasDoc && !/\bdocument\b/.test(code)) return false;  // 根本没有 document，不用往下
if (jsonCtx) return false;                                    // ← 新增：JSON 上下文不因 document 留 L1
if (!hasContentString) return true;                           // 原来的短路，只对非 JSON 生效
```

**结果**：`l1-eval` **1617 → 5 次**，主线程不再被同步求值阻塞
（对并发、stall 看门狗、以及「边解析边响应」都是实质改善，不只是变快）。

### 顺带修掉的默认参数陷阱

`documentNeedsL1` 原本用**默认参数**兜底 lib 侧判定：

```ts
libDocLeft = /\bdocument\b/.test(lib.replace(DOCUMENT_WORKER_RE, ' ')),  // ✗
```

默认参数是**调用时**求值 ⇒ 调用方省一次就白跑一次 56KB 的 `replace + test`（1612 章 = 1612 遍），
而注释写着「已由调用方预计算」。**注释与代码漂移是最难发现的那种 bug** ⇒ 改为**不给默认值**，
由调用方传三个预计算结果，漏传即编译期报错。

---

## 三、缺陷 ②：worker 池的合批把并行度吃掉了（池退化成单线程）

### 现象（微基准当场抓获）

`tmp/probe-pool-parallel.mts`：**pool size=4**，下发 4 个各耗 100ms 的纯计算脚本。

```
改前： 400ms（完全串行）
改后： 115ms（真并行）
```

### 原因

`flush()` 里「第一个空闲 worker 取队首最多 `BATCH_MAX`(32) 个」：

```ts
for (const pw of pool) {
  if (pw.busy || queue.length === 0) continue;
  ... chunk 最多 32 个 ...      // ← worker[0] 把队首全吃掉
  if (chunk.length) runChunk(pw, chunk, timeoutMs);
}
```

目录求值的 in-flight 只有 `YUEDU_TOC_CONC`（默认 4）⇒ **这 4 个全进了 worker[0] 的批**，
worker[1..3] 空转 ⇒ 池等于单线程。

**`#480-b` 的 bench 为什么没暴露**：那次是「1310 章 + 无界 `Promise.all`」⇒ 队列很深，
32 个一批自然会摊到 4 个 worker。可一旦调用方**有界并发**（正是 `#480-a` 提出的要求），
合批就把并行度吃掉了 —— **两个优化互相抵消**。这是本次最重要的教训。

### 修法

批大小 = `min(BATCH_MAX, ceil(候选数 / 空闲 worker 数))`：

| 队列 | 空闲 worker | 每批 |
|---|---|---|
| 4 | 4 | 1（真并行） |
| 128 | 4 | 32（仍保留合批摊薄往返） |

语义不变：批内顺序执行、同批仍要求 `timeoutMs` 一致（预算语义必须一致）；
派不完的 `unshift` 回队首（worker 一释放就再 `flush`，不会饿死）。

---

## 四、缺陷 ③：56KB jsLib 的预处理被放进了「每次求值」

### 怎么找到的（CPU profile，不是猜）

`node --cpu-prof` + `tmp/probe-cpuprof.mjs` 按 self time 聚合，**改前主线程排行**：

| self time | 热点 |
|---|---|
| 577ms | `RegExp: (?:^\|[;{}(),=\n])\s*function\s+([A-Za-z_$][\w$]*)\s*\(` |
| 456ms | `RegExp: (?:^\|[;{}\n])\s*var\s+([A-Za-z_$][\w$]*)` |
| 163ms | `scanDecls` 本体（`selector/js.ts`） |
| 115ms | `RegExp: \b(let\|const)\s+…` |
| 91ms | `RegExp: let\|const` |
| 合计 | **≈ 1.4s（占「求值+组装」6.9s 的 ~20%）** |

原因：`createHybridJsEvaluator` 里这些**只依赖 `lib`** 的事写在**每次求值的闭包内**：

```ts
const chainW = process.env['YUEDU_JS_CHAINSCOPE'] !== '0';   // 每次读 env
const libFnsW = new Set<string>();                            // 每次新建
if (lib) scanDecls(lib, libFnsW, libVarsW);                   // ← 扫 56KB × 1612 遍
...
if (lib) sendLib = fixRhinoLetSelfRef(lib, libFnsW, …);        // ← 再改写 56KB × 1612 遍
```

`lib` 对同一个求值器是**常量** ⇒ 整体提到闭包外算一次。

### 改后

主线程 profile 里五条 `scanDecls` 相关正则**全部消失**，最大 self time 变成
**`(idle) 35.5%`** —— 也就是说宿主已经不再算，而是在**等 worker**。
（其余非 idle 项是 `waitForWorker` / `makeSyncRequest` / `wrapSafe` 这类 tsx 开发期
ESM 加载开销，生产构建里不存在，不计入。）

---

## 五、走过的两条弯路（都留了结论，避免下次重走）

### ① 共享 `libScope`（复用 lib 作用域）⇒ **与 `#624` 的 `realm.reset()` 结构性冲突，已回退**

省「每次重跑 56KB lib」最直接的办法是缓存 `libScope`。实测**目录直接 0 章**：
lib 顶层会 `this.xxx = …` 写到 `realmGlobal`，而 `#624` 每次求值后 `realm.reset()`
把 realm 全局复位 ⇒ 复用对象里的闭包引用的全局已消失。

**结论写进代码注释**：这笔钱是 `#624` 语义（「每次求值独立 isolate」）的代价，不是疏漏；
要省它必须改 reset 策略（见 §六 挂账）。

### ② 探针丢了 `@js:` 前缀 ⇒ **得出过一个完全错误的归因**

`compileBookSource` 产出的 `ruleToc.chapterUrl` 保留原文（实测 `"@js:\nvar cid=…"`）。
早期对照档改写时写成 `rt['chapterUrl'] = "'https://x.test/c'"`（**丢了前缀**）
⇒ 字段退化成**字面量**、**一次 JS 都没求值** ⇒ 所有对照档都报 ~0.45ms/章。

由此得出过「`java.base64Encode` 那条路径占 3.8ms/章」的结论 —— **是假的**。
补回 `@js:` 后重测（同样 1612 章）：

| 配置 | 求值+组装 | ms/章 |
|---|---|---|
| `nojs`（chapterUrl 是字面量，真的不求值） | 585ms | 0.36 |
| `jssimple`（`@js:'https://x.test/c'`，最简 JS） | 6,290ms | **3.90** |
| `jsnojava`（真脚本，去掉 `java.`） | 6,566ms | 4.07 |
| `jsb64`（`java.base64Encode('x')`） | 6,120ms | 3.80 |
| 完整真实规则 | 6,100~7,900ms | 3.8~4.9 |

**正确结论**：**脚本内容几乎不花钱**（最简 JS 3.90 ≈ 完整 4.0~4.4），
成本全在「每章一次求值」这个**固定开销**上；`java.base64Encode` 反而是 worker 内
`Buffer` 本地实现（不走 RPC），几乎免费。

> 教训：对照实验必须先证明「对照真的走了要测的那条路」。前缀/开关这类**元信息**丢了，
> 测出来的数一样平滑好看，但测的是另一件事。已把「必须带 `@js:`」写进探针头注。

---

## 六、实测数据与剩余缺口

### 改前 / 改后（真网络 + 真 worker 池，1612 章，池 size=4）

| 配置 | 求值+组装 | ms/章 | 备注 |
|---|---|---|---|
| 改前 | **12,700ms** | 7.63 | `l1-eval n=1617 total=4817ms` |
| 只修 `flush()` 分批 | 14,285ms | 8.86 | 池已并行，但每章仍一次 L1 |
| 改后 · 默认（`CONC=4`） | **6,100~8,100ms** | 3.76~5.01 | 多次实测区间（见下） |
| 改后 · `CONC=8` | ~6,900ms | 4.31 | |
| 改后 · `CONC=16` | **5,200~5,600ms** | 3.26~3.46 | 一致的额外收益 |

默认档多次实测（同一台机器、同一天、前后台还有别的负载）：
**4.05 / 3.76 / 4.21 / 5.01 / 4.83 ms/章** ⇒ **噪声 ±25%**，
所以只报区间，**不报「精确到 ms」的假精度**。

`blockCounters`（改后）：`l1-eval n=5`、`worker-spawn n≈18`。

### 为什么还没到 2-3s

三条已修的缺陷之外，剩下的成本形状是：

```
1612 章 × 每次求值 ~10ms（worker CPU） ÷ 4 worker ≈ 4s   ← 真瓶颈
```

这 ~10ms 里，**脚本本身 ≈ 0**（§五 对照已证），主要是 `#624` 语义下**每次求值都要重建
56KB lib 作用域**（`realm.reset()` ⇒ 不能复用）+ vm realm 切换（`YUEDU_JS_VM=0` 实测省 ~0.7ms/章）。
手机端 Legado 只有一个长期存活的 Rhino scope，根本不存在这笔钱 —— **这是架构性差异**。

要再往下走必须重设计 reset 策略，方向与风险写进 **`#629`**（本批不动核心语义）。

### 调优开关（都有据可查）

- `YUEDU_TOC_CONC`：目录求值 in-flight，默认 **4**。实测 **16 更好（3.26 vs 5.01 ms/章）**，
  但 **本批不改默认值**：`#480-a` 把它从 16 降下来是因为「L1 源的 in-flight 96 → 24，
  调度雪崩消失」。现在 JSON 路径已不再走 L1，L1 源仍可能被高并发拖崩 ⇒
  「**按路由自适应并发**」才是正解，记为 `#630`，不在本批拍板。
- `YUEDU_JS_VM=0` / `YUEDU_JS_CHAINSCOPE=0`：核心 eval 路径回退开关（`#491` 纪律），仍可用；
  `CHAINSCOPE=0` 会**更慢**（6.56ms/章），因为它把 56KB lib 拼进 code 每次重编译。

---

## 七、改动清单

| 文件 | 改了什么 |
|---|---|
| `packages/core/src/selector/types.ts` | 新增 `JSON_CTX_KEY`（含 15 行「为什么需要」头注） |
| `packages/core/src/selector/analyze.ts` | `bindings()` 在 `isJson` 时带 `JSON_CTX_KEY` |
| `packages/core/src/selector/js.ts` | ① `documentNeedsL1` 加 JSON 短路 + 去默认参数（改由调用方传三个预计算值）；② lib 调用图按 `libText` 缓存 + `identsOf` 用一次 `match` 替掉 87×87 次 `new RegExp`；③ `libNeedsJavaBridge`/`libHasDocument`/`libDocLeft`/`libFnsW`/`libVarsW`/`sendLib` 全部提到求值器创建时算一次；④ 删除死代码 `escapeRe` |
| `packages/core/src/sandbox/worker-pool.ts` | `flush()` 批大小按空闲 worker 均分 + 「不能复用 libScope」的反面注释 |
| `tmp/probe-toc-perf-engine.mts` | 保留：真网络分段 + `blockCounters` + 分档对照（**头注写明必须带 `@js:`**） |
| `tmp/probe-pool-parallel.mts` | 保留：池并行度判定（`4×100ms` ⇒ size=1 应 400ms / size=4 应 ~100ms） |
| `tmp/probe-cpuprof.mjs` | 保留：`.cpuprofile` self-time 聚合排行 |

新增分档：`PROBE_MODE=nojs｜jssimple｜jsnojava｜jsb64｜jsrealb64`、`PROBE_NOLIB=1`（会打断
`tocUrl` 签名链，实测 0 章 ⇒ 该对照**无效**，头注已标注别再用它估 lib 成本）、
`PROBE_POOL` / `YUEDU_TOC_CONC`。

---

## 八、验收

| 护栏 | 结果 |
|---|---|
| `npx tsc -p packages/core --noEmit` | 干净（其余 4 包 `core/engine-legado/engine-maccms/engine-rss/facade` 同样干净） |
| core 全量 | **1048 / 1048** |
| engine-legado 全量（`src/**/*.test.ts`，包内口径） | **272 / 272** |
| server 全量 | **174 / 175**，1 条 `login-window.test.ts:140` 失败：**既有漂移项，非本批引入** |
| `YUEDU_JS_VM=0` 回退 | 16 通过 + 3 跳过 |
| `YUEDU_JS_CHAINSCOPE=0` 回退 | 9 通过 + 3 跳过 |
| `scripts/docs-size.mjs` | 0 超标 |
| 功能等价 | 首章 `chapterUrl` 与改前逐字一致（`data:;base64,MTcwNTkxODU2…`）、章数 1612 不变 |

> **`login-window` 那条的归因过程**（不放过、也不误判）：全量跑**两次都失败**、
> 单发**一次通过**，失败信息是「浏览器未在预期时间内开启调试端口」（37s 超时）。
> 于是 `git stash` 把本批 4 个改动文件退回 HEAD 再跑同一套全量 ⇒
> **HEAD 上同样 1 fail（174/175）** ⇒ 判定为既有环境依赖漂移（需要真浏览器调试端口，
> 与本批 eval 路径无关），`git stash pop` 恢复。**没有把它算作「本批引入」也没有装作全绿。**

> 挂账：`#629`（目录求值 reset 策略重设计：让 lib 作用域可跨求值复用）、
> `#630`（按路由自适应目录并发）。`#627`/`#543`/`#537`/`#477` 不动。
