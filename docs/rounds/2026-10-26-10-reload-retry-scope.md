# 2026-10-26-10 · `#636` 第二层：`Reload()` 链路修复（重试+预算 + 三层作用域语义）

> 接续 `-26-08`/`-26-09`：jsLib 预下载已修（重试+预算），本轮做「第 1 步：`Reload` 走重试+预算」并按用户要求复现到能定位为止。

## 0. 结果一览

| 层 | 症状 | 状态 |
|---|---|---|
| jsLib 预下载（`-08`） | `Reload is not defined` | ✅ 已修（20s×3/60s 预算） |
| `java.importScript`（本轮第 1 步） | `…/de.js 内容获取失败或者为空` | ✅ 已修（同一策略，唯一实现在 `core/selector/js-file.ts`） |
| **lib 作用域** | `Get is not defined`（在 `user_Check` 里） | ✅ 已修：lib 名字镜像到 realm 全局（**按源门控**） |
| **脚本作用域** | `data is not defined`（在 de.js 解密载荷的 `Data` 里） | ✅ 已修：远程库源改走「全局作用域 Script」求值 |
| 站点/配置层 | `NETWORK@request: URL 非法` | ⬜ 非引擎问题：该源 `Get('url',1)` 要跑 `testUrls` 多站点探测，需要**书源变量**里配好 `url`/`urls`（已试配 `{"url":"https://www.baozimh.com"}` 仍失败，疑似变量格式/镜像域名不对） |

包子漫画一次搜索的耗时：65s → **~2s**（HEAD 负缓存 + HEAD 8s 上限 + 不再整层挂死）。

## 1. 第 1 步：`Reload`/`importScript` 的「重试 + 预算」（唯一实现）

- 策略与判据全部收进 `core/selector/js-file.ts`：`SCRIPT_FETCH_POLICY`（3 次 / 单次 20s / 总预算 45s）、
  `isTransientScriptFetchError`、`shouldRetryScriptFetch`（4xx 不重试）、`fetchScriptTextRetry`。
- worker 宿主 rpc 的 `importScript`/`cacheFile` 接上；失败时错误信息带**每次尝试的原因**。
- **L1 有意不重试**（curl 同步阻塞主线程 = `#480-a` 机制；且 `SYNC_BUDGET_MS` 会让第二次变假重试），只补失败原因。
- 引擎的 jsLib 预下载改为复用同一个瞬时错误判词（消灭两处正则漂移）。
- 锁：`core/src/__tests__/script-fetch-retry-636.test.ts` **14/14**。

## 2. 复现过程中的三个真修（都有栈/日志为证）

### 2.1 超时被注入层盖掉
引擎注入的 `http` 一律用 `requestTimeout(ctx)`（剩余行动预算），实测给 HEAD 分到 **52s**，
把搜索预算吃光 ⇒ 后面真正要下载的脚本只剩 1s（`请求超时（>1000ms）`）。
修：`http` req 增加 `timeout` 字段，引擎侧取 `min(r.timeout, requestTimeout(ctx))`；
**HEAD 默认 8s**（实测正常 1.1~4.3s、一次挂 25s+，且 etag 在本仓根本没用）。

### 2.2 `Get is not defined`：lib 名字必须也落在 realm 全局
栈：`at user_Check (eval…:48:5)`。`user_Check` 是 `de.js`（**混淆 + 自解密 eval**）载荷定义、挂到全局的函数，
它的闭包只看见「全局」，看不见我们挂在 `libScope` 上的 `Get`。
上游没有这个问题：Rhino 的 `SharedJsScope` 产出**就是**脚本的全局。
修：lib 求值后把自有键镜像到 `realm.global`，随后 `realm.adopt()` 并入复位保留名单（跨求值存活）。
**按源门控**：仅 `jsLibUrls(原始jsLib).length > 0`（远程 URL 表）的源开启；
内联 jsLib 的普通源维持 `#611 step3` 隔离锁（锁 6/6 继续全绿）。

### 2.3 `data is not defined`：远程库源的求值改走「全局作用域 Script」
栈：`at Object.Data (eval…:3:5)`。`ruleSearch.js` 顶层 `var data,…` 在函数式 runner 里落**函数作用域**，
而 de.js 载荷的函数闭包只看全局 ⇒ 跨脚本引用断链。
V8 等价上游的做法只有把求值放进 **Script 上下文**（顶层 var ⇒ 全局属性）；函数式 runner 怎么包都不行。
修：`libGlobalNames` 的源在 vm 模式改走 `realm.compile('…with(scope){eval(code)}…')`——
顶层 var 落全局，`with` 仍提供 lib/bindings 解析；`__yueduP`/`__yueduRetOut` 临时键不进 adopt
⇒ 每次 reset 清掉，`#624` 隔离语义不变。回退：`YUEDU_JS_LIBSCRIPT_OFF=1`（连同 `YUEDU_JS_LIBGLOBAL_OFF=1`）。

## 3. ★ 本轮最大的坑：**三段白名单，一段不加就静默丢字段**

`libGlobalNames` 从引擎到 worker 要过**三道手工白名单**，前两道不加不报错、字段悄悄消失：

```
engine opts → HybridEvalOptions          （① 选项类型）
  → pool.eval(evalOpts) → queue.push     （② QueuedJob 类型 + push 转发）
    → flush() → worker.postMessage(jobs.map(…))（③ postMessage 字段挑选）
      → worker onMessage → runEval(msg)
```

我按顺序补了 ①②才发现在 ③ 又丢一次（`libGlobalFlag=undefined` 排查了三轮）。
**教训写进 worker-pool 注释**：给 eval 消息加字段必须同时改三处，缺一处就是「宿主发了、worker 收不到」。

## 4. 顺带修的

- `fetch` 回退路径 GET/HEAD + `body:''` 直接抛（undici）——`a.raw` 分支早有保护，主分支补齐。
- HEAD **失败负缓存**（120s，`YUEDU_HEAD_FAIL_TTL_MS`）：`Reload` 只在 HEAD 成功时写 `etagtime` 保护，
  失败一次就每 eval 重打 ⇒ 记住失败 2 分钟快返回（语义不变：失败本来就是 `{code:0}`）。
- 诊断开关 `YUEDU_DEBUG_JSLIB=1`：宿主侧 lib 拼装（含 Get/Reload）· worker 侧作用域快照 ·
  **原始错误栈**（此前只有加工过的一行字，定位全靠猜）。

## 5. 遗留

- 包子漫画簇（14~20 源）引擎侧已通到「发搜索请求」，剩 `URL 非法`：源自己的
  `Get('url',1)` 会跑 `testUrls`（多镜像测速 + `login()` 提示），需要正确的**书源变量**
  （`url`/`urls`，具体格式要看源注释）。**不是引擎缺陷**，留给「书源实测」专项配变量验证。
- 探针素材：`tmp/jslib636/`（jsLib/common/loginUrl/searchUrl/ruleSearch/de + live-de）·
  `tmp/probe-hybrid636.mts` `tmp/probe-usercheck636.mts` `tmp/measure636.mjs` `tmp/scan636.mjs`。

## 6. 回退开关汇总

| 开关 | 作用 |
|---|---|
| `YUEDU_JS_LIBGLOBAL_OFF=1` | 关闭 lib 名字镜像（回到 `#611` 隔离） |
| `YUEDU_JS_LIBSCRIPT_OFF=1` | 远程库源改回函数式 runner（回到「data 不可见」） |
| `YUEDU_HEAD_FAIL_TTL_MS=0` | 关闭 HEAD 负缓存 |
| `YUEDU_JS_FASTPATH=0` | 关闭快路（`#633`） |
| `YUEDU_TOC_CONC=4` / `auto` | 目录并发（`#630`） |
