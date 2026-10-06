# 服务端「假死」与源实测口径 / 流量护栏

> 本文件由 `docs/live/agent-notes.md` 于 2026-10-02 按主题拆出（`#213`）——**原文搬运，未删信息**。
> 索引见 [`agent-notes.md`](agent-notes.md)；纪律总纲见 [`memory.md`](memory.md)；工具/命令见 [`handover-manual.md`](handover-manual.md)。

## ★★ 服务端「假死」与源实测口径（2026-10-02 新增，`#194` / `#197`）

### 服务端看起来「拒绝新连接 / 假死」⇒ 先看 `/api/diag` 的 `blocks`
- **真因是事件循环被同步长阻塞**，不是端口/连接耗尽、不是内存泄漏。实测两块：
  · `render-spawnSync` **max 8896ms** —— `syncRenderHtml()` 用 `spawnSync` 起 Chromium `--dump-dom`
    （`packages/core/src/net/render.ts:157`），同步占用整段 Chromium 生命周期。
  · `l1-eval` **max 9860ms** —— L1 同步 JS，含同步 HTTP（`Atomics.wait` 阻塞主线程等 worker 取回）。
- 阻塞窗口内**任何请求都进不来**（连 `curl /api/engines` 探活也超时）⇒ 表现得像服务死了；**结束即恢复**。
- **排查顺序（省时间）**：① `/api/diag` 看 `blocks` / `blocksText`（进程内计数器，正是为躲开
  「stdout 重定向 + grep」的坑而设计的）→ ② `CLOSE_WAIT` 数（稳定 = 非连接耗尽）→
  ③ `mem.heapUsedMB` vs `heapLimitMB`（锯齿 = 非泄漏，上限约 2096MB）→ ④ 换一台/直连外网作对照。
- **缓解**：批量分段跑（每 ~50 源换一个**全新实例**）+ 低并发（2）。根治 = 把渲染与重 L1 求值移出主线程。

### GBK/GB2312 源「搜索恒 0 条」是引擎缺陷（`#197`，**不是站点问题**）
- 病根：`url` 先被**无条件** UTF-8 百分号编码 ⇒ 之后按 `charset` 编码的替换正则 `[^\x21-\x7E]`
  **再也匹配不到非 ASCII** ⇒ charset 分支**是死代码**。症状**静默**（不乱码、不报错，只是 0 条）。
- 判据（一条 curl 就能定）：同一 URL 只改编码 —— GBK 关键词有结果、UTF-8 关键词 0 条，即病根在此。
- 语料里声明非 UTF-8 `charset` 的源 **44** 个（34 gbk + 10 gb2312，43 个在 `searchUrl`）。

### 判定「源是不是真坏了」的三条口径（避免误删）
1. **「搜索 0 条」≠「站点失效」**：更常见是「该站确实没有这个词」或关键词选得不好。
   本仓基线现在**逐个回退关键词**（源自带 `checkKeyWord` → `我的` → `剑`）。
2. **`checkKeyWord` 不能拿来直接搜**：上游 `BookSource.getCheckKeyword`（`BookSource.kt:216-224`）会拒绝
   含 `http` / `::` / `++` / `--` 的值（那是「校验专用」写法，如 `++https://51acgs.com/comic/11778`），
   回退默认词 `我的`（`CheckSource.kt:17`）。原样搜必然 0 条。
3. **`searchUrl` 为空的源只能走发现页**（`exploreUrl`），**不是故障** —— 别列进清理清单。
- 只有 **DNS 失效 / 连接被拒 / 连接重置 / 证书失败 / HTTP 404·410** 才是「可删」的硬证据。


### 流量护栏 v2 的限额表（`#200`，2026-10-02 用户按参考设置确定；改护栏先对这张表）
| 层级 | 项 | 值 |
|---|---|---|
| 域名粒度（**全局共享**，不按任务独立） | 单域名总并发 | **≤10** |
| | 单域名·单池并发 | ≤8 |
| 即时任务（前端交互） | 每池 · 任务总并发 · RPS | 6 · 30 · 5 |
| | 超时 · 重试 · 失败冷却 | 12s · 2 次 · 200ms |
| 后台批量校验 | 每池 · 任务总并发 · RPS | 8 · 45 · 8 |
| | 超时 | 15s |
| 全局硬护栏（所有任务共享） | 在飞 · RPS · 带宽 | 180 · 25 · **线路 45%** |
| 熔断 | 触发 · 冷却 · 恢复 | 连续 6 次超时/403/429 · 40s · 半开 3 并发，每 5s +1 |

- **并发池拆分**：`detail`（搜索/详情/目录/发现）与 `content`（正文）独立计数、互不抢占。
- **熔断只认「被站点拒」**：超时 / 403 / 429；404、500 是站点正常应答，**不计入**（否则误伤好域名）。
- 实现：`packages/core/src/net/traffic.ts`（策略）+ `net/semaphore.ts`（`Semaphore` / `RateGate`）；
  回归锁 `__tests__/traffic-guard.test.ts`（11 条）。`YUEDU_GUARD_V2=0` 回退到 v1 两级护栏。
- ⚠️ **`Semaphore` / `RateGate` / 冷却 `sleep` 里的定时器一律不能 `unref()`** ——
  等待中的请求必须撑住事件循环，unref 会让等待者永远醒不过来（测试里报
  `Promise resolution is still pending but the event loop has already resolved`）。
- ⚠️ **`resetTraffic()` 不许 clear 闸门对象**：可能正挂着排队的请求 ⇒ 会被永久搁死（不报错）。

## 服务端不可达 / 大面积网络失败的判定（2026-10-06 `#263` 由 `handover-manual` 迁入）

### 「页面全部 failed to fetch / 拒绝连接」
**判据**：`node -e "fetch('http://127.0.0.1:3000/api/sources')…"` —— DOWN 就是 **3000 上没有服务端**
（用户关掉了 `start-server.bat` 窗口 / 后台进程被回收），**不是代码问题**。

### 「大面积网络类失败」的判定顺序（**不要先怀疑站点**）
① **耗时指纹**（堆在 10s = undici connectTimeout；堆在 60s = 我们自己的整请求超时）② **主机离散度**
（跨几十上百主机同时失败 ⇒ 本机侧）③ **DNS 负载探针** ④ **同机三路对照**（注意代理陷阱）
⑤ **护栏对照**（真回归样本在限流实例下复跑，实测 `0/24 → 22/24` ⇒ 归因自伤型）。

### 一眼判（`/api/diag`）
`curl -s 127.0.0.1:3000/api/diag | python -m json.tool` → `guard`（生效护栏）/ `env`（代理事实）/
`net`（requests / peakInFlight / bytes / truncated / throttledMs / retries / err*）/ `blocks`（事件循环阻塞点）。
幂等 GET 在**连接阶段瞬时失败**会自动重试一次（`YUEDU_NET_RETRY`，**不重试** POST / `ENOTFOUND` / 证书错）。
