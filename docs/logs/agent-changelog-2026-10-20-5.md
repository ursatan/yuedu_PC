# 2026-10-20（`#536b`/`#541` document 守卫可达性：七猫全链从 L1 落 worker）

> 用户口径：① 评估「L1→worker/RPC」是否按类型分流；② 试 L1 侧 jsLib 编译一次；③ 试七猫 category 落 worker；
> 「本轮后回归主线」。

## 1. 第 ② 项——**已经是现状**（我上一轮说错了）

`#509` 早已实现 L1 侧 **lib 只编译一次**（`libScopeFactory`，`YUEDU_JS_LIBSCOPE=0` 可回退）。
本次用**真七猫 jsLib（56,735 字节）+ 真 chapterUrl 规则**复测（`tmp/l1-libscope-real.mts`）：

| 路径 | 每次求值 | 712 章（717 次）推算 |
|---|---|---|
| 旧路径（每次重编译 lib） | **5.31ms** | ~3.8s |
| libscope（只编译一次） | **0.83ms** | ~0.6s |

⇒ **6.4×**，无需新做。合成 1400 函数 lib 的对照更夸张（26.9 → 3.6ms，7.5×）。
剩余 0.83ms/次 = code 编译 + scope 重建（`factory.call(g)` 每次执行，保 lib 顶层副作用语义），属可接受。

## 2. 第 ③ 项——七猫 category 落 worker：**做了，收益成立**

**卡点不是 Java 桥**（`needsJavaBridgeL1` 判 worker），而是 `#523` 的 document 成员白名单：
七猫 jsLib 56KB 里 87 个函数，**只有 `paint()`** 用 `document.createElement` —— 它渲染的是**书评页 UI**
（在 WebView 里跑，evaluator 从不执行）。旧守卫扫 `lib + code` ⇒ 一个字把**整个源**锁死 L1。

**实现（`#541`）**：给 lib 建**函数级调用图**（`function NAME(` + 花括号配对，跳过字符串/注释），
从「规则代码引用到的 lib 函数名」做可达闭包；只有**可达函数**里的名单外 `document` 用法才留 L1。
解析失败一律按可达（保守）。回退 `YUEDU_DOC_REACH=0`。

**实测（`tmp/doc-guard-536b.mts`，真七猫 lib）**：

| 守卫 | 路由（blockSamples） | 300ms 忙等期间事件循环 tick（20ms 一次） | 墙钟 |
|---|---|---|---|
| 旧（REACH=0） | L1（l1-eval=1） | **0**（主线程完全堵死） | 301ms |
| 新（可达性） | **worker**（l1-eval=0） | **11**（保持响应） | 347ms |

⇒ 收益 = **主线程不再被堵**，代价 = 单次 +46ms（worker 往返 + lib 编译）。
七猫 category 一次加载 ~4 次同步 HTTP（日志实测单次 1s）⇒ 旧路径**阻塞 ~4s**，新路径 0 阻塞。

**全语料影响（733 源）**：13 源因此从 L1 放行到 worker，含**七猫全链**
（`exploreUrl` / `ruleExplore.*` / `ruleToc.*` / `ruleContent.content` 全部 L1 → worker）、晋江、起点、pixiv×4、乐读等。

**路由普查（新守卫 · 按规则段）**：全 worker **646** · 混合 **9** · 全 L1 **15** · 无规则 63。
剩余 15 源全 L1 的原因：Java 桥/路径未覆盖（大灰狼动态 eval、木里、自用极品）· document 名单外或内容非字符串
（微信读书/书旗/纸间/七猫聚合版等）。

**回归锁**：`document-worker-523.test.ts` 新增 `#536b` 用例 5 条 —— 不可达 ⇒ worker；直接引用 ⇒ L1；
**2 跳可达 ⇒ L1**；规则自身名单外用法 ⇒ L1；`YUEDU_DOC_REACH=0` ⇒ 回旧行为。**core 全量 764/764**。

## 3. 第 ① 项——迁移是否按类型分流（评估结论）

**是**。求值器按「能力探测」逐次判路，不是一刀切（`js.ts` 的 hybrid 求值器，闸门顺序）：

| 闸门 | 判据 | 去向 |
|---|---|---|
| `needsJavaBridgeL1(lib+code)` | JavaImporter 命名空间是否全在 worker 实现内 / `Packages.*` 路径是否全命中前缀表 / Bitmap | 未覆盖 ⇒ L1 |
| `documentNeedsL1(lib, code, 内容是否字符串)` | 成员白名单 + **`#541` 可达性** | 触雷 ⇒ L1 |
| `hostDomBound && DOM_ON_BINDING_RE` | 绑定是活 DOM 且脚本调 DOM 方法 | L1（宿主 DOM 唯一） |
| 绑定可克隆性 | postMessage 能力 | 不可克隆 ⇒ L1 |
| 其余 | — | worker |

**按类型的成本结论（本轮实测）**：

| 脚本类型 | 路由 | 单次成本 | 主线程 | 判断 |
|---|---|---|---|---|
| 纯 CPU 小求值 | L1 | 0.8~0.9ms | 阻塞（但每次 <1ms） | ✅ 正确（worker 要 1.7~2.1ms） |
| 含 `java.ajax` / webView | worker | 异步 | 不阻塞 | ✅ 正确（L1 是 `execFileSync(curl)`，每请求 spawn 进程 + 全程阻塞） |
| 位图编解码 | worker + RPC | 每 op 一次往返（~0.5–2ms） | 不阻塞 | ✅ 合理（像素代码只一份） |
| jsoup DOM 上下文 | L1 | — | 阻塞 | ✅ 设计如此（宿主 DOM 唯一实现） |

**并发**：worker 池 4（批内合流 32/批，`#480-b`）；L1 目录并发 `YUEDU_TOC_CONC=4`（16 会雪崩，`#509` 实证）。
⇒ 「纯 CPU 留 L1、阻塞型 IO 进 worker」这条线本轮又补了个大洞（13 源），普查后 **88% 的源全 worker**。

**仍存的口径问题（记录，不排期）**：
- Java 桥未覆盖的源（大灰狼 `eval('Packages.'+x)` 动态、木里、自用极品）—— 保守留 L1 是有意的。
- 「按类型分流」目前是**规则段粒度**（同一源可混合），不是整源粒度 —— 混合 9 源即此。

## 验证与产物

- `pnpm --filter @yuedu/core typecheck` 干净 · **core 全量 764/764**（含新增 `#536b` 5 条断言）。
- `server-bundle.mjs` 需重打 + `:3000` 重启才生效（core 改了路由）。
