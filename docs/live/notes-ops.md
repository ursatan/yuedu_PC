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
（用户退出了 `YueDu.exe --server-only` / 关掉了 `start-server.bat` 窗口 / 后台进程被回收），**不是代码问题**。

### 「大面积网络类失败」的判定顺序（**不要先怀疑站点**）
① **耗时指纹**（堆在 10s = undici connectTimeout；堆在 60s = 我们自己的整请求超时）② **主机离散度**
（跨几十上百主机同时失败 ⇒ 本机侧）③ **DNS 负载探针** ④ **同机三路对照**（注意代理陷阱）
⑤ **护栏对照**（真回归样本在限流实例下复跑，实测 `0/24 → 22/24` ⇒ 归因自伤型）。

### 一眼判（`/api/diag`）
`curl -s 127.0.0.1:3000/api/diag | python -m json.tool` → `guard` / `env` / `net` / `blocks`（阻塞点）。
幂等 GET 在连接阶段瞬时失败自动重试一次（`YUEDU_NET_RETRY`；**不重试** POST / `ENOTFOUND` / 证书错）。

## ★★ 全量基线 Runbook（怎么跑全线 · 2026-10-15 `#472` 成文）

> **背景**：`#472` 之前「怎么跑全线」不成文 ⇒ 2026-10-15 我用 :3000 同机实例跑，用户 Web 端被挤到
> 「卡片全拉不到」。本节把流程钉死，**下次照抄，别即兴**。

### 铁律（先读，违反必出事）
1. **绝不占用 :3000 的实例与数据目录去跑批量**。:3000 是用户实测 Web 端的口子；
   批量必须**另起实例 + 另用数据副本**（见下）。
2. **必须配 `YUEDU_DATA_DIR` 指向 `data/` 的副本**（`copy-item data\* <tmp>\ -Recurse` 先做一份）。
   ⚠️ 源覆盖层是**整份内存快照覆盖写** `imported-sources.json`（见 `apps/server/src/source-overlay.ts`
   `persist()`）—— 两个实例共用一个 `data/` 时，**任一实例的写入都会冲掉另一实例期间的源改动**
   （用户在 UI 上保存的源修复最容易这样丢）。
   ★ **改源免重启**走 `PUT /api/sources/:id`（body 是 **raw 本身**，不是 `{raw}`）：立即生效并自动落盘；
   手改 `imported-sources.json` 会被运行中实例的内存态覆盖。
3. **同一台机器只跑一份批量**：即使端口不同，出站带宽 / DNS / TCP 仍共享 ⇒
   用户侧表现为「内容卡片拉不到」「偶发 12s 超时」。批量与用户实测**不要并行**。
4. ★★ **2026-10-16 用户改口径（以本条为准）**：**100 源一个实例 + 并发 20**（700 源实测 38 分钟）。
   单实例连跑 700 源**多次卡死** ⇒ 由分段驱动器 `.tmp-472/run-segments.mjs` 自动换新实例续跑；
   并发为赶时间而提 ⇒ **用户实测期间仍照铁律 3 避让**；单段 60s、单源 240s 看门狗不变。

### 标准流程（照抄）
```powershell
# ① 先复制数据目录（保护用户源；见铁律 2）
$ts = Get-Date -Format 'yyyyMMdd-HHmmss'
Copy-Item f:\yuedu_PC\data\* "f:\yuedu_PC\.tmp-472\datacopy-$ts\" -Recurse

# ②③④**一步到位（推荐）**：驱动器自己起实例 / 跑 100 源 / 换新实例 / 最后聚合
$env:SEG_DATA="f:\yuedu_PC\.tmp-472\datacopy-$ts"
$env:SEG_SIZE='100'; $env:BASELINE_CONC='20'; $env:SEG_BASE_PORT='3220'
node .tmp-472\run-segments.mjs                 # → .tmp-472/summary.md + site-side.csv

# 修正口径后按类整批重跑（如 KINDS=rss,maccms）／超时抽样低并发复检
node .tmp-472\rerun-kinds.mjs                  # KR_CONC=10，结果落 results-kind.jsonl
node .tmp-472\recheck.mjs                      # RECHECK_CONC=6，结果落 results-recheck.jsonl
node .tmp-472\aggregate.mjs                    # 按可信度合并三个结果文件
# 手动单段（只在重现某段时用）：**绝不用 taskkill node.exe**（:3000 是用户的），按 PID 杀

> ⚠️ **`sourceUrl` 列曾全员空**：runner 取 `raw.*`，而 `/api/sources` **顶层就有 `url`** ⇒ 改顶层优先；
> maccms 连 `raw` 都不下发且 id 有损不可逆 ⇒ 读数据副本 `imported-sources.json` 的 `raw.apiUrl`。

### ★★★ 量具口径（2026-10-16 修，论证见 [基线结论页 §四](baseline-472.md)）
- **终段动作按引擎能力走**：`maccms` = **`play`**（无 `content`）；订阅源正文 = **`html`**（与 `paragraphs`
  互斥）；legado 不受影响 ⇒ 修完按 kind 整批重跑 + 结果文件**按可信度合并**（旧口径行不得盖新口径行）。

### 判据与口径（避免误判）
- **不走 `/verify`**（门控是 legado 形状，RSS/maccms 会被误判）；直驱 `/api/run`（三引擎同形）。
- **能力缺失记 n/a**（不进清单）：用户关的 `exploreEnabled` / 无 `exploreUrl` / RSS 无 `searchUrl`；
  「搜索 0 条」≠ 故障（关键词「我的」是上游默认词）；非 RSS 源 `detail` 0 章 = 目录故障。
- **站点侧判据**：DNS 失效 · 连接拒绝重置 · TLS · 5xx · 403 · 404 · 超时 · 429；规则侧（选择器/RULE_PARSE/
  正文空）由我们修，**不要混进站点侧 CSV**。★ **网络错误是中文描述**（连接被重置 / 证书已过期 /
  DNS 解析失败 / `正文页 HTTP 403`），判据只认 errno ⇒ 整类漏判（#472 漏了 90 条真站点侧）。
- 错误文本要带 **cause 真码**（否则 `NETWORK@request` 无法归类）。
