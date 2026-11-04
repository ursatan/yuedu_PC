# `#773` 冻结根因：22.5s 的 `dom-select op=parse` 与 70s `d=0` 空档

> 轮次：`#773`（`docs/rounds/` 与 `git log` 无冲突，上一轮 `#772` = `aa263dd`）
> 现场：3000 用户实例，`YUEDU_FREEZE_PROBE=1`，速读谷（`https___www.suduguu.com_`）《我在精神病院学斩神》
> 复现：`tmp/probe773-detail.mjs`（3773 tsx / 3774 bundle / 3775 bundle+3 个 CPU 占用者 / 3776 bundle）
> 原则：只取证；**不改业务语义、不加预算**。

---

## 1. 结论先行

| 问题 | 结论 |
|-|-|
| 22.5s 是哪个 op | **`dom-select` 的 `op=parse`**（`org.jsoup.Jsoup.parse()` 走宿主兜底 `handleDomCall`；detail 串里只有 `parse`，没有选择器）。**不是** `select`、**不是**目录页 `/1640/`/`p-2.html` |
| 解析的是哪份 HTML | 速读谷 `ruleToc` 是**纯 CSS**（`@css:#list ul li`）⇒ 目录侧走 `parseHtml`（`dom:parse`），三页分别 **54,969 / 56,178 / 6,679 B**；`dom-select op=parse` 只能来自 **`ruleContent` 的 JS**（`org.jsoup.Jsoup.parse(result)`），对应**正文页 7,633 B** 与 `a.aspx` 续页 **2,598 B** |
| 解析本身慢吗 | **不慢**。本机同一份 55KB 目录页 `new JSDOM` **0.33–0.59s**；7.6KB 正文页 **<0.1s**。22.5s/79.2s 与输入大小**无关** |
| 那 22.5s 花在哪 | **主线程没被调度**。`[stall] recover ms=20085` 的 `main ΔcpuU=0.95s / ΔcpuS=0.11s`（≈4.7% CPU）而 `freeze open=dom:parse` ⇒ 墙钟 22.5s ≈ CPU 1.0s，正好等于本机一次 55KB 解析的 CPU 量 |
| 是不是重复解析 | **不是**。2033 章一次 detail 只有 **3 次** `dom:parse`（每页 1 次），`css:get` **4,076 次**（每章 2 次：`a@text`+`a@href`） |
| 是不是选择器病理 | **不是**。每章只有 `@css:a@text` / `@css:a@href`，本机 4076 次合计 **1.8–3.2s**（0.44–0.79ms/次）；live 10,997 次/116s（10.6ms/次）= **同比例放大 13–24×** |
| 70s `d=0` 空档 | **仍在 `Atomics.wait` 之外的无 marker 同步段**：`open=''`、`last=kv:snap`、CPU 仅 1.89s/70s。已排除「sync-http 计数未涨」「KV 写盘已异步」「flushSync ≤3s」；本轮补了 `sync:wait` / `curl:sync` 两个 marker，下次现场复现即可锁定 |
| 最小修法 | **没有 ≤30 行能把 81s 压到 10s 的代码修法**（时间不是被算法吃掉的，是被调度/内存环境吃掉的）。本轮只落 **诊断**（默认关）+ `/api/diag.parse`。环境侧建议见 §6 |

**一句话**：`22.5s = 1 次 55KB 级 JSDOM 解析（CPU ≈1s）+ 主线程被抽掉 95% 调度时间`。
同一份代码、同一本书、同一台机器，健康时段 **5–10.6s**（2033 章）、目录 999 章/页 **1.2s**；现场是 **81.24s**（67×）。

---

## 2. 现场数字（3000 `/api/diag`，只读）

```
l1  = { workerEnabled: false }          ← 全部回主线程
dom = { enabled: false, calls: 0 }      ← DOM worker 未启用，jsoup/选择器全在宿主
freeze.marks:
  dom:parse   n=20  totalMs=202896  maxMs=79247      ← 单次最长 79.2s
  css:get     n=10997 totalMs=116,xxx maxMs=3839
  dom-select  n=6   totalMs=27146   maxMs=22494      ← 用户日志里那条 22.5s
blocks: dom-select 6/27146 m=22494 · l1-eval 5/26315 m=13085 · sync-http 20/19272 m=4865
```

★ 这三条计数在 `content@1s` 的 stall、随后几条 `[stall]`、`recover` 之间**完全不变**（`6/27146`、`5/26315`、`20/19272`）
⇒ 是**同一次尚未返回的调用**跨了多条 stall，不是新请求叠加（`recordBlock` 只在调用返回后才写）。

对照 `#771` 的判据：

| stall | 墙钟 | `main Δcpu` | CPU 占比 | `freeze open` |
|-|-|-|-|-|
| `stall ms=5011` / `recover 20085` | 20.1s | `0.95s` | **4.7%** | `dom:parse`（`last=sandbox:post`） |
| `recover 13833` | 13.8s | — | — | `dom:parse`（`last=kv:snap`） |
| `stall 5222` / `recover 4637` | 4.6s | `0.22s` | **4.8%** | `css:get`（`last=toc:eval`） |
| `stall 5177` / `recover 8935` | 8.9s | `0.28s` | **3.1%** | `css:get`（`last=toc:eval`） |
| `stall 6172` / `recover 70294` | **70.3s** | `1.89s` | **2.7%** | **`d=0 open=''`**（`last=kv:snap`） |

⇒ 凡是「解析/选择器慢」的窗口，CPU 占比都只有 3–5%；**这是墙钟被拉长，不是工作量变大**。

---

## 3. 本机复现（同一本书、同一份源）

`node tmp/probe773-detail.mjs`（数据为真实库的只读副本 `tmp/probe773-w1`，端口 377x）：

| 实例 | 产物 | 章数 | run-1 | run-2 | `[toc]` 每页 | `dom:parse` | `css:get` | `stall` |
|-|-|-|-|-|-|-|-|-|
| 3773 | tsx 源码 | 2033 | 6.5s / 8.5s | 4.5s / 6.6s | 0.91–1.21s | 3 次 / 1.0–1.4s | 4076 次 / 1.8–3.2s | **0** |
| 3774 | `server-bundle.mjs` | 2033 | 7.4s | 5.1s | — | 3 次 / 924ms | 4076 次 / 1.8s | 0 |
| 3775 | bundle + **3 个 CPU 占用者** | 2033 | 9.8s | 7.5s | — | max 973ms | 4076 次 / 2.9s | 0 |
| 3776 | bundle（`/api/diag.parse` 验证） | 2033 | 10.6s | 6.6s | — | 3 次 / 1,359ms，**maxMs=589 / maxLen=54,969** | 8152 次 / 3.2s | 0 |

- **bundle 与 tsx 一致** ⇒ 不是打包产物的问题。
- **3 个占用者只放大 1.3–1.7×**（`css:get` 0.44→0.72ms、`dom:parse` 589→973ms）⇒ 单纯「CPU 被别的线程抢」**解释不了 20×**，现场还叠加了内存/页文件/磁盘维度（8,098MB 机器仅剩 1.6GB 空闲、页文件已用 943MB、`data` 与页文件在 HDD；Trae CN 单进程累计 **68,351s CPU / 1.8GB WS**）。
- 页面尺寸实测（`tmp/p773-*.html`）：目录页1 **54,969 B**、页2 **56,178 B**、页3 **6,679 B**、正文页 **7,633 B**、`a.aspx` 续页 **2,598 B**。

### 逐章均摊（2033 章）

| 阶段 | 每章 | 说明 |
|-|-|-|
| `css:get` ×2 | 0.88ms | `a@text` + `a@href`，**与章数线性**，不是 O(n²) |
| `parseHtml` ×3 | 共 1.0–1.4s | **每页 1 次**（999/999/35），无重复解析 |
| `toc:assemble` ×3 | 共 15–34ms | 结果组装 |
| `sse:json` / `sse:write` | 共 7–14ms / 0ms | `info` 帧 0 章，`done` 帧一次 |

⇒ 本机 2033 章 **≈5–7s**，正好对上用户的「10 秒都算慢」。现场 81s 的差额不是任何一段代码多做的，而是同一批工作被拉长 12–67×。

---

## 4. 22.5s 的输入与原因（逐项二分）

| 假设 | 判据 | 结论 |
|-|-|-|
| ① HTML 解析本身慢（病态结构） | 三候选页 2.6–56KB；`nodes≈2,100`；`<script>/<style>` 极少；本机 `new JSDOM` 0.33–0.59s | **排除**（22.5s/0.5s = 45×，与大小无关） |
| ② CSS 选择器病理 | 目录/正文规则只有 `#list ul li`、`a@text`、`a@href`、`.con p`；本机 4076 次 1.8s、无 `max` 尖峰（最大 64–87ms） | **排除** |
| ③ 同步 RPC 等待（worker 在算、主线程 `Atomics.wait`） | `l1.workerEnabled=false`、`dom.enabled=false` ⇒ 无 worker 可等；`dom-select` 记录在**宿主**完成 | **排除**（本轮补 `sync:wait` marker 以便下次确认） |
| ④ 重复解析（同一大页多次 parse / 多章各 parse 全页） | `dom:parse n=3/次 detail`，`parseHtmlStats.maxLen=54969` 且 `buckets.small=3` | **排除** |
| ⑤ 主线程调度/内存等待 | 同上 5 行 stall：CPU 占比 2.7–4.8%；`open=dom:parse` 但 `cpuU≈1s` | **✅ 成立（唯一自洽解释）** |

补充：`dom-select op=parse` 来自 `ruleContent` 的 `org.jsoup.Jsoup.parse(h)`（源规则原文在本轮只读取证里，`ruleToc` 为纯 CSS）。正文页仅 **7.6KB** ⇒ 22.5s 的墙钟对一个 7.6KB 文档是 **300×**，更加坐实「不是解析」。

### 4.1 `[toc]` 81.24s → 5.47s：同一输入的间歇性（不是缓存）

| 现场 `[toc]` | 章数 | 判读 |
|-|-|-|
| 999 章 **81.24s** | 999 | 只有页 1 成功；`[legado] 后续目录页失败 …/p-2.html 请求超时（>15000ms）` ⇒ 页 2 被 `#769` 的 15s 预算掐断 |
| 999 章 **5.47s** | 999 | **同一页 1**（54,969 B、≈2,100 节点），同样只成功一页 |
| 432 章 **1.19s** | 432 | 另一本书（页 1 更小），对上本机「999 章/页 1.2s」 |

- **没有缓存可命中**：`parseHtml` 每次 `new JSDOM(...)`；`dom-shared-cache` 只缓存 jsoup RPC 的共享 DOM，且现场 `dom.enabled=false`；`ruleToc` 纯 CSS ⇒ 两次都是**完整 parse 一次页 1**，节点数相同。
- 因此 **14.8×（81.24/5.47）只能来自调度/内存/页文件**，不是输入差异；5.47s ≈ 本机健康值（1.2s/页）的 4.6×，与现场整体 4–5× 放大吻合。
- 81.24s 那次同时出现 `[hub] 动作总耗时超 120000ms 上限，提前返回错误（底层任务继续）`：客户端早已收到错误帧，**后面的 `[toc]` 只是后台任务跑到完** ⇒ 也不能用「客户端断开 → SSE 背压」解释（`res.write` 不阻塞，断开后写是 no-op）。

---

## 5. 70s `d=0` 空档时间线（`stall ms=6172 detail(stream)@5s` → `recover ms=70294`）

| t | marker / 计数 | CPU | 判读 |
|-|-|-|-|
| 0s | `last=kv:snap`（n 未再涨） | 启动前累计 | KV 快照是**最后一笔完成**的 marker |
| 0–6.2s | `d=0 open=''`，`idle=6209ms` | — | `idle` = 距**最近一次 marker 变化**（不是距最近一次发布）⇒ 这 6.2s 没有任何标记进出 |
| 5s | 看门狗报 `stall`（心跳静默） | `main cpuU=…` | 心跳停了 = 主线程没在跑 ticker |
| 6–70s | `dom-select`/`l1-eval`/`sync-http` 计数**不动** | — | 未完成 → `recordBlock` 尚未执行（`sync-http` 只在 `Atomics.wait` 返回后记） |
| 70.3s | `recover`，`ΔcpuU=1.89s ΔcpuS=0.28s` | **2.7%** | 70s 只累计 1.9s user + 0.28s system ⇒ 绝大部分时间既没跑 JS 也没跑内核 |
| 活动 handle | **未采集** | — | 探针/`/api/diag` 都没有 handle 计数（见下「时间线缺口」） |

★ `d=0 open=''` 在 marker 上**同时兼容**两种情形：①卡在未埋点同步段；②整段被 OS 抽掉（缺页/页文件）。
区分只能靠 CPU delta + handle 采样；现有日志能确定的只有「**不在已埋点的 11 个同步段里**」。

**排除清单**

| 候选 | 排除依据 |
|-|-|
| 本仓 host 侧其它 `Atomics.wait` | `store.flushSync`（`≤3s`、只在退出/关库，`Atomics.wait(signal,…)`）；`java.lang.Thread.sleep` 主线程上限 **200ms** 且记 `thread-sleep`；`worker-pool` / `java-bridge` 其余 `Atomics.wait` 全在 **worker 线程**（不阻塞宿主） |
| `sync-http`（`workerSyncFetch` 的 `Atomics.wait`） | 计数 20/19272、`max=4865`，**没有 70s 级别的样本**（该记录在 wait 返回后一定写入）；本轮已补 `sync:wait` marker，下次可直接否证 |
| KV（`kv:snap` → 写线程） | 主线程只做 `Object.fromEntries(map)` 快照（max 634ms），随后 `writeSnapshot` 是 **await 的异步写 worker**，正常路径**不等 ack、不持锁**；只有退出专用的 `flushSync` 才 `Atomics.wait`（≤3s） |
| `execFileSync(curl)`（L1 `java.ajax`） | `curl --max-time` = 规则 timeout（默认 15s；`jsLib` 上限 8s），且本轮已补 `curl:sync` marker |
| `spawnSync(Chromium)`（`syncRenderHtml`） | 需显式 `YUEDU_SYNC_RENDER=1`；`blocks` 里也从未出现 `render-spawnSync` |
| GC | `freeze gc={…}` 的 `gcMs` 只有几十 ms 级，且 GC 会记 CPU |
| SSE 背压 | `res.write` 不阻塞（`sse:write` 0ms）；且 `[hub]` 已在 120s 返回错误，客户端断开后写是 no-op |

**结论**：70s 是**已埋点范围之外**的停顿（同步等待或整段未调度），现有日志无法唯一定位。

**时间线缺口**：缺「活动 handle」列。下次若仍 `d=0`，在探针开启时（`YUEDU_FREEZE_PROBE=1`）每 250ms 采一次
`process.getActiveResourcesInfo()` 写进 SAB（仍默认零开销），即可区分「等 fs / 等子进程 / 等 socket / 纯缺页」。

**本轮补的 marker（默认零开销，随 `YUEDU_FREEZE_PROBE=1` 打印慢调用）**

- `packages/core/src/net/sync-fetch-worker.ts`：`Atomics.wait` 前后 `probeEnter('sync:wait')` / `probeLeave()`；`waited≥500ms` 打 `[sync-wait] waited=… limit=… timeout=… METHOD URL`。
- `packages/core/src/selector/js.ts`：`execFileSync(curl)` 前后 `probeEnter('curl:sync')`；`≥500ms` 打 `[curl-sync]`。

下次现场复现，`[stall] freeze` 里出现 `open=sync:wait` / `open=curl:sync` 即当场定案；若仍是 `d=0`，说明阻塞在别的同步调用（继续按「最后进入但未退出」二分）。

---

## 6. 修法评估

### 已落地（诊断，默认关；不改语义）

| 改动 | 作用 |
|-|-|
| `YUEDU_DOM_TRACE=1`：`handleDomCall` 打 `[dom-op] op=… sel=… htmlLen=… nid=… ms=…` | 补上 `dom-select` 记录里缺的**输入尺寸**（此前只有 `op sel`） |
| `YUEDU_CSS_TRACE=1`：`cssGetStringList` 打 `[css-op] rule=… roots=… out=… ms=…` | 定位「哪条规则 × 几个根」；本轮证明是每章 2 次 `a@text`/`a@href` |
| `/api/diag.parse`（新字段） | `count/totalMs/maxMs/maxLen/buckets` —— 一眼看「最慢那次解析的是多大的 HTML」（本轮 `maxMs=589 / maxLen=54,969`） |
| `sync:wait` / `curl:sync` marker | 见 §5，补 70s 空档的盲区 |

### 不建议落地（会改语义 / 收益抵不过风险）

| 候选 | 评估 |
|-|-|
| 给目录页加预算/超时 | 已在 `#769` 落过；本轮的 81s 不是预算不够，加预算只会把卡顿藏起来 |
| `parseHtml` 换 `parse5` + 轻选择器 | 能把 0.5s→~50ms，但需要重写选择器语义（`:eq`/`@css`/伪类/`text`），**远超 30 行**且高风险；建议单独立项 |
| 合并 `chapterName`/`chapterUrl` 为一次选择器 | 要改规则契约（`@css:a@text@@@css:a@href` 之类），**改语义**，且本机只省 0.9ms/章 |
| `YUEDU_DOM_WORKER=1` | 只覆盖 `handleDomCall`（jsoup RPC），**不覆盖** `parseHtml`（`asNodes`）⇒ 对目录解析无帮助；且默认关 |

### 环境侧（真正能回到 10s 的方向，按证据排序）

1. **Trae CN 进程**：单进程累计 68,351s CPU / 1.8GB WS（本机 i3-4160 2C/4T、8GB）。
2. **内存/页文件**：空闲仅 1.6GB、页文件已用 943MB；`data/` 与页文件都在 HDD。建议把 `data/`（含 `yuedu.db`、`kv.json`）移到 SSD，并减少并发大内存进程。
3. **桌面端渲染**：2033 项目录 + 40 封面同屏，Electron 渲染进程会持续吃 CPU（本机 `[stall]` 多出现在「哔咔 40 封面 → 详情/目录」之后，与此吻合）。
4. 复测口径：同一本书、同一时段，先 **关掉 Trae CN** 再跑一次 detail + 目录，预期回到 **5–10s**（本机健康值）。

---

## 7. 复现命令 / 文件

```powershell
# 数据：真实库只读副本（不碰 data/yuedu.db）
node tmp/probe773-prep.mjs

# 3773 tsx 源码 / 3774 bundle / 3775 bundle + 3 个 CPU 占用者 / 3776 验证 diag.parse
$env:PORT='3773'; node tmp/probe773-detail.mjs
$env:PORT='3774'; $env:PROBE773_BUNDLE='1'; $env:PROBE773_DATA='tmp/probe773-w2'; node tmp/probe773-detail.mjs
$env:PORT='3775'; $env:PROBE773_BUNDLE='1'; $env:PROBE773_BURN='3'; node tmp/probe773-detail.mjs

# 单页基线（jsdom / parse5 / 逐章选择器）
npx tsx tmp/probe773-page.mts
npx tsx tmp/probe773-parse.mts
npx tsx tmp/probe773-p5.mts

# 只读取证 3000 的源规则（判断 22.5s 是否来自 ruleToc 的 JS）
node tmp/probe773-live-src.mjs
```

| 文件 | 内容 |
|-|-|
| `tmp/p773-book399.html` / `-p2.html` / `-a2.html` / `-ch.html` | 目录页1/页2、a.aspx、正文页原文 |
| `tmp/probe773-logs/3773.log` … `3776.log` | `[parseHtml]` / `[css-op]` / `[dom-op]` / `[stall]` 全量日志 |
| `tmp/diag773-3000.json` / `-3000b.json` | 3000 `/api/diag` 快照（`l1/dom/freeze/blocksText`） |

端口：3773–3776 **全部已释放**（`Get-NetTCPConnection` 均 0）；3000 只读访问，未重启、未杀进程、未写库。

---

## 8. 测试 / 产物

- `pnpm --filter @yuedu/core typecheck`、`pnpm --filter @yuedu/server typecheck` ✅
- 定向复现：3773/3774/3775/3776 四实例全部 2033 章、`tocError=""`、**0 条 `[stall]`**
- bundle 重打：`apps/desktop/server-bundle.mjs` 20,702,799 → **20,704,307 B（+1,508，+0.007%）**；`dom-worker.mjs` 12.4MB、`batch-child.mjs` 17.5MB
- `pnpm check:docs` ✅

---

## 9. 仍未知 / 下一步

1. **70s `d=0`**：仍未唯一确定（缺「外面那层」的 marker 与 handle 采样）。下一步：现场开 `YUEDU_FREEZE_PROBE=1` 复现一次，看 `freeze open=` 是否变成 `sync:wait` / `curl:sync`；若仍 `d=0`，先补 `process.getActiveResourcesInfo()` 采样，再按「最后进入但未退出」继续二分。
2. **21× 放大的物理原因**：CPU 抢占只复现 1.7×；现场 21× 更像**内存/页文件/HDD**叠加。需要现场在复现瞬间同时采样 `\Process(node)\Page Faults/sec` 与 `\\Memory\\Pages/sec` 才能定量。
3. **`dom:parse max=79,247ms`**：下次现场跑完后直接读 `/api/diag.parse.maxLen`，即可确认「79s 那次解析的 HTML 到底多大」。
4. `#769` 的 75s 预算：本轮证据不支持回退（预算没挡住任何健康路径），维持。
