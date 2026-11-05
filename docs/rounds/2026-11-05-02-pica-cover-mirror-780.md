# #780 · `s3.go2778.com` 封面 26/40：性质归类 + net-guard 口径审计（只读）

> 2026-11-05 · 只读：未改代码、未重打 bundle、未重启 3000、**未发新的哔咔封面请求**（另一会话在同机采 0-stall 基线）、未写真实库（`data/yuedu.db` 仅 `readOnly:true` 查询源规则）。轮次 `#780`（`node scripts/rounds-index.mjs --next` 当前返回 `#784`，后续新立项从 784 起，779/780 不复用）。
> 证据：`docs/rounds/2026-11-04-22-live-pagesinput-776.md`（776 十轮现场）、`docs/rounds/2026-11-04-23-typeperf-csv-777.md`（777 窗口）、`data/server.log`（11-04 全量，含 777 的 14:44–14:46Z 段）、源规则 `https___picaapi.picacomic.com____`。

## 1. 结论（先看这个）

| 问题 | 结论 | 判据 | 置信度 |
|-|-|-|-|
| 失败是什么性质 | **以「超时（timeout）」为主**；**不是 404**；429/5xx 与超时目前**无法区分** | 11-04 全量 `[net-guard] 域名熔断：s3.go2778.com…（timeout）` 共 2 条（12:14Z、14:45Z），`lastReason` 只有 `timeout`；`/api/proxy` 对 401/403/404 会换 Referer 重试且**必打** `[proxy] 上游 <status>，换 Referer 重试`，11-04 对 go2778 **0 条** ⇒ 没有 404/401/403；429/5xx 走静默透传/502，不记日志 | 中高（404 排除为高） |
| 占比 | **26/40 = 65% 成功，14/40 = 35% 失败**（固定 14 个） | 776 十轮：第 4 轮起固定 26 成功/14 失败；第 5 轮后成功图全命中代理缓存 | 高 |
| 为什么失败批次有时 20s、有时 0.06s | 慢轮 = 14 张各吃到 **20s**（`/api/proxy` 上游超时）或 **25s**（776 探针超时）；快轮 = 镜像**即时错误**（429/5xx，快速返回） | 776 封面阶段：89.9 / 59.9 / 35.3 / 36.1 / 20.7 / **0.12** / 20.6 / **0.06** / 20.9 / **0.07** s | 中 |
| 熔断是否真拖慢详情/正文 | **776 期间没有**：该轮 0 次熔断，detail 2.9–4.9s、速读谷 2033 章 0 stall；s3 的两次熔断都在 776 之外（12:14Z、14:45Z），且只暂停 s3 封面域，picaapi detail/content 不在同域（该日 picaapi 0 次熔断） | 776 表 §3；`server.log` 11690 行附近 inflight 名单 | 高 |
| 「4xx 也算失败」是否成立 | **不成立**（见 §2） | `traffic.ts:185-207` | 高 |
| 「40s 全局暂停」是否成立 | **不成立**：按域名的 `breaker.openUntil`，文案「全局暂停」误导 | `traffic.ts:155-170`、`197-205` | 高 |
| 「4xx 会重试」是否成立 | 引擎不会（只对连接类错误重试）；**代理层会对 401/403/404 换 Referer 再打 1–2 发** | `net/index.ts:1319-1326`、`proxy-referer.ts:25` | 高 |

**一句话**：14 张是镜像侧「**确定取不到**」的对象（最可能 429 限流或 5xx），慢时表现为超时并把 s3 域熔断 40s；它**没有拖累 picaapi 的详情/正文**，拖慢的是**同一批封面的墙钟**（最坏 20–90s）。404 假设可用现有日志直接排除。

## 2. net-guard 口径审计（用户三问逐条对代码）

| 用户判定 | 代码事实 | 位置 |
|-|-|-|
| 熔断计数把 4xx 也算失败 | **否**。只有 `!ok && (timedOut \|\| status===403 \|\| status===429 \|\| /TIMEOUT|超时|连接被拒|连接被重置/)` 才计数；404/5xx 不计数 | [traffic.ts](file:///f:/yuedu_PC/packages/core/src/net/traffic.ts#L185-L207) |
| 同上（真实调用传了 status 吗） | **没有**。成功只传 `{ok:true}`，失败只传 `{ok:false, timedOut}` ⇒ `status===403/429` 分支是**死代码**，403/429 实际也不计数 | [index.ts](file:///f:/yuedu_PC/packages/core/src/net/index.ts#L1298-L1318) |
| 40s 暂停是「全局」还是「按域名」 | **按域名**：`breakers` Map per domain，`domainLimitOf` 归零该域并发；其它域名不受影响。日志文案「全局暂停」应改 | [traffic.ts](file:///f:/yuedu_PC/packages/core/src/net/traffic.ts#L155-L170) |
| 暂停会不会阻塞交互路由 | **不会跨域**；同域时 `acquireTraffic` 在 `waitMs > 本次预算` 时**直接抛**（封面预算 20s < 40s ⇒ 快速失败，不空转）；但预算 ≥40s 的调用（如 detail 75s）在同域**会 sleep 到冷却结束** | [traffic.ts](file:///f:/yuedu_PC/packages/core/src/net/traffic.ts#L294-L308) |
| 4xx 是否有快速失败 | 引擎：是（HTTP 4xx 不重试，只 `RETRYABLE_NET_CODES` 连接类重试）；代理：401/403/404 会换 Referer 试 2 档，404 因此**必留日志** | [index.ts](file:///f:/yuedu_PC/packages/core/src/net/index.ts#L1319-L1326)、[proxy-referer.ts](file:///f:/yuedu_PC/apps/server/src/proxy-referer.ts#L25) |

附带一个真实缺陷：`noteTrafficResult` 的 403/429 计数是**不可达分支**。若以后想让「防盗链 403」参与熔断，必须把 `status` 真的传进来；但**不建议**对图片池这么做（见 §3-B）。

## 3. 最小改法（均未落地，等拍板）

| # | 改法 | 改动量 | 风险 |
|-|-|-|-|
| A | `/api/proxy` 对 `cover=1` 的非 2xx/超时打**采样日志**（host + status + ms，每 host 每 60s 最多 5 条） | ~15 行，零行为变化 | 日志噪声（有采样上限）；正是本轮缺的那块证据 |
| B | `noteTrafficResult` 加 `pool`/`kind`：**图片池只对 timeout 计数**，4xx（含 429）一律不计数；API 池可选把 403/429 计数（需同时把 status 传进来） | ~20 行 + 2 个用例 | 图片池不再因 429 熔断 ⇒ 限流期会持续打镜像；可配合 C |
| C | 熔断期 **low 优先/图片池不等待**（`pool==='low'` 或 `priority==='low'` 直接抛，不看 budget） | ~6 行 | 明面上无（现在 20s<40s 已等价）；把语义钉死，避免未来把预算调到 >40s 又退化成 sleep |
| D | `cover=1` 的上游超时 **20s → 6s**（或 8s），失败批次最坏 `6s × ceil(14/8) ≈ 12s` | 1 行常量 | 少数「慢但能成」的图会牺牲；本轮 14 张在 20s 全失败，牺牲面小 |
| E | 镜像失败回退 `ip` 模式（`storage-b` IP+Host） | 需改源规则或前端 `onerror` 回换 URL | 改动面大（源脚本/前端），且有 storage1 等非 SB 域不可达的旧问题 ⇒ **不建议本轮做** |

另：日志文案「⇒ 全局暂停 40s」建议改成「⇒ 仅暂停该域名 40s（其它域名不受影响）」，这是零风险但能直接消除本条的误判来源。

## 4. 封面 URL 形态核查（是否需要 Referer/Host/UA）

- 形态：`https://s3.go2778.com/static/tobeimg/<hash>/rs:fill:300:400:0/g:sm/<base64>[.jpg]`，由源规则 `picab_cover_mode=mirror` 生成：`PICA.MIRROR + "/static/" + media.path`，**保留原始 `tobeimg` 路径**；base64 段解码后才是 `storage-b.picacomic.com/static/...` 真身（解码发生在镜像侧）。
- 代理带什么：源 `header`（`User-Agent: okhttp/3.8.1`、`api-key`、`app-*`）+ `Referer` 阶梯（源站点 origin）；**没有 `Host` 覆盖**（`&h=` 未传）。
- 是否需要更多头：**不需要**。同一 host、同一套头下 26/40 成功；失败是「固定 14 个对象」，与请求头无关。26 个成功即已证明 UA/Referer 足够、镜像不校验防盗链。「缺 Referer/Host 导致全 404」的假设不成立。

## 5. 需要实机复现才能定的清单（等 0-stall 基线结束再做）

1. **14 张逐 URL 状态码**（404 / 429 / 5xx / 超时各几）：先落 A（采样日志），再跑**一轮**封面；或直接对 14 个 URL 做 **≤8 张、串行、直连镜像** 的小样本（不经 3000，避免污染队列）。
2. **429 vs 超时的比例与并发关系**（并发 2/4/8）：确认是否限流触发；决定要不要封面并发上限（而不是继续靠 40s 熔断）。
3. **这 14 张在 `storage-b` 原始域/IP 模式能否取到**：决定 E 是否值得（若都能取到，E 的收益直接是 40/40）。
4. **镜像是否校验 Referer/Host**：取 1 张成功 URL 做「裸 / 带 Referer / 带 Host」三变体即可（预期三者都 200）。
5. **776 时段是否真的 0 熔断**：本轮已用 `server.log` 确认；复现时同时抓 `openUntil`/`trips` 计数以对齐。

## 6. 本轮未做

- 未发任何新封面请求、未压 3000、未改代码、未重打 bundle、未重启服务、未写 `data/yuedu.db`。
- 未把 429/5xx 拆开：代理层没记状态，硬拆只能靠新采样（A）或直连小样本（清单 1）。
