# 2026-10-26-02 · #630 目录并发按路由自适应（并挖出半成品里的串行化 bug）

> 承接 `-26a`（`#629`）。本轮从**上个账号留下的未提交半成品**接手：`js.ts` + `engine.ts` 已改完、
> 探针写好一半、**没验证也没提交**。按 `agent-handover.md` §2.1 处置表，先补齐验证 → 修 → 提交。

## 0. 结果

| 口径（生产 `/api/run/stream` detail，1612 章，同一 bundle 背靠背 6 连测各取后 4 次均值） | 修复前（`YUEDU_TOC_CONC=4`） | 本轮（自适应） |
|---|---|---|
| 墙钟 | **5061ms** | **3224ms**（−36%） |
| 章数 | 1612 | 1612 |
| `[stall]` 条数 | 0 | 0 |
| 选档日志 | — | `[toc] 并发自适应：worker 路由（探测章 worker+1 / l1+0） ⇒ conc=16（章数 1612，探测 4ms）` |

> 注：`-26a` 记的 2.1~2.2s 是**凌晨空闲机**测的；本机 09:45 带后台负载时两组一起变慢（4 档 5.06s）。
> ⇒ 只报**背靠背配对差**，不跨时段比绝对值（原旧记忆 ④b 的纪律，全文已归档 `docs/archive/memory/MEMORY-snapshot-20261018.md`）。

## 1. ★ 半成品里有一个真 bug：自适应其实退化成「串行」

原实现「探测第 0 章」调的是 `tocEvalWorker()` —— 那是**整批流水线**（`for(;;)` 一直取到 `els.length`），
不是「跑一章」。于是：探测一步就把 1612 章**串行（conc=1）**跑完了，后面的 `Promise.all` 长度算成 0。

实测（`tmp/probe-toc-conc-630.mts`）：

| 场景 | 固定 16 | 原「自适应」 |
|---|---|---|
| worker 路由 | 6930ms | **8018ms** |
| L1 路由 | 14169ms（固定 4） | **16852ms** |

⇒ 症状是「改了比不改还慢」。修法：抽出 `tocEvalOne(i)` 只求值**单章**，流水线复用它；
探测走 `await tocEvalOne(tocCursor++)`。修后 `worker+1`（正是一章一次 JS 求值），探测耗时 4~45ms（预热后）。

## 2. 决策逻辑抽成纯函数并加锁（`#630` 的四条安全规则）

新增 `packages/engine-legado/src/model/toc-concurrency.ts`：`resolveTocConc()` + `parseExplicitConc()` +
`parseMaxWorkerConc()`；引擎只负责「取计数 → 交给它判 → 用返回值」。

| 规则 | 行为 |
|---|---|
| ① 显式 `YUEDU_TOC_CONC` | 完全禁用自适应，照用（调优/回退通道） |
| ② 章数 < 32 | 不探测，取 4（探测要花一次单章求值，短目录不划算） |
| ③ 无路由统计 / 探测章**没有 JS 求值**（两个计数都没动） | 取 4（判定不了就最保守） |
| ④ `YUEDU_TOC_CONC_MAX`（默认 16） | worker 档硬顶，clamp 到 1~64；非法值回落 16（写错环境变量不会把并发降到 1） |

新锁 `src/__tests__/toc-conc-630.test.ts` **7/7**：逐条断言上表 + 混合路由（既走 worker 又走 L1）算 L1。

## 3. 判据：两组独立测量（都写进了代码注释）

**worker 路由（真并行）**：空闲机 4 ⇒ 2.23s、16 ⇒ 1.80s、32 ⇒ 1.60s；
本轮配对复测（同进程交替跑，排除冷启动）：4 ⇒ 3.09/2.61 ms/章、16 ⇒ 2.61/2.46 ms/章
⇒ **16 从不差于 4，最好时快 15%**；32 收益递减 ⇒ 取 16。

**L1 路由（同步求值）**：提高并发是**负优化且单调恶化** —— l1-eval 累计 4 ⇒ **11.8s**、16 ⇒ 20.7s、
32 ⇒ **26.7s**；墙钟 14.2s → 23.3s → 29.0s。这就是 `#480-a` 当年 stall 34s 的机制 ⇒ **保持 4**。

⚠️ 为什么**不从规则文本猜路由**：L1 判据散在 `createHybridJsEvaluator` 的 4 个分支
（Java 类桥 / `document` 成员 / 宿主 DOM 绑定 / 不可克隆 bindings），任一处改动都会让「猜」失效。
⇒ 在求值器上埋 `__yueduRouteStats`（`l1` / `worker` 各累计一次），数**实际落点**。

## 4. 护栏

| 项目 | 结果 |
|---|---|
| `pnpm -r typecheck` | 干净（8 包） |
| core | **1048 / 1048** |
| engine-legado | **279 / 279**（+7 本轮新增锁） |
| engine-maccms / engine-rss / facade | 41 / 128 / 93 全绿 |
| apps/server | **175 / 175** |
| apps/web | 567 / 567 |
| apps/desktop | 48 / 48 |
| 生产 bundle 复核 | 重打后 `__yueduRouteStats` ×2、`YUEDU_TOC_CONC_MAX` ×1、`[toc] \u5E76\u53D1\u81EA\u9002\u5E94` 在包内 |

## 5. ★ 发现但**未修**（已挂 `#631`）：`pnpm --filter @yuedu/web build` 是坏的

`packages/core/src/selector/java-net.ts:36` 从 `zlib` 导入 `gunzipSync`，浏览器侧被 externalize：

```
"gunzipSync" is not exported by "__vite-browser-external", imported by packages/core/src/selector/java-net.ts
```

- 引入于 `e6277f4`（`#605`，10-24）；`apps/web/dist/index.html` mtime = **10-24 01:29** ⇒ 之后就再没构建成功过。
- 期间有 **3 个提交动过 `apps/web/src`**（`#617`/`#618`、`#620`/`#621`/`#625`、`#626`/`#614`）
  ⇒ **3000 上跑的 UI 缺这三批前端改动**（导出 txt/epub、备份勾选、URL→源识别、epub 图片转存等）。
- 与本轮无关（本轮只碰 `js.ts` / `engine.ts`），按「不新开任务」只登记不下手。

## 6. 两个探针踩坑（都已规避）

1. **bundle 里的中文被转义成 `\uXXXX`** ⇒ `grep "并发自适应"` 返回 **0 不代表没进包**。
   复核要用 ASCII 标识符（`__yueduRouteStats` / `YUEDU_TOC_CONC_MAX`）或转义串。
2. **`blockCounters()` 是进程级累计** ⇒ 一个进程里连扫多档并发，不 `resetBlocks()` 就把上一档加进来
   （第一版探针就是这样，数字看似单调递增、其实是累加）。已修。

## 7. 本轮产物

- 改：`packages/core/src/selector/js.ts`（路由计数埋点）· `packages/engine-legado/src/engine.ts`（自适应 + 单章探测）
- 新：`packages/engine-legado/src/model/toc-concurrency.ts` · `src/__tests__/toc-conc-630.test.ts`
- 探针：`tmp/probe-toc-conc-630.mts`（并发扫描，`PROBE_ROUTE=l1` 强制 L1；`PROBE_CONCS=0` = 自适应）
  · `tmp/probe-prod-630.mjs`（生产 HTTP 通道）
- 回退：`YUEDU_TOC_CONC=4`（或任意正数）⇒ 完全回到旧行为
