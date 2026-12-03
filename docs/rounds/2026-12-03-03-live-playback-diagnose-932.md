# `#932` 直播播放诊断：CCTV13/17/CGTN 差异、六源抽样、回看清单

> 用户前提：3000 已重启、Ctrl+F5 后实测。本轮**未重启 3000、未重建 dist**；
> 所有代理证据都打 `http://127.0.0.1:3000/api/proxy`，仅用临时 3101 验证当前源码的频道 UA。
> 3000 进程 24608 的 bundle 构建于 2026-12-02 23:59，**不含今天 11:42 的 #931/#932 源码改动**，
> 所以下面「播放器行为」记录的是线上现状，不是改后预期。

## 1. 三频道差异（同源 iptv4 / 同组央视频道）

| 频道 | 上游清单 | 分片 | 8~10s 后清单 | 页面表现 | 结论 |
|-|-|-|-|-|-|
| CCTV13 | 200 / 299B / seq **267287238** / TD 8；`PROGRAM-DATE-TIME=2023-01-19T10:42:28`（**1414 天前**） | 直连与代理 **字节完全一致**：2,138,876 / 2,283,824 / 2,059,164B，均 200 | seq 仍 267287238，**新增分片 0** | 3 个分片播到 `t=23.9s`（3×8s）后停住；清单继续 200（11 次，669B/44~80ms），缓冲 end=24s，报 `bufferStalledError`，转圈 | **上游清单停更**：假直播、3 条固定分片。代理与传输正常 |
| CCTV17 | 直连 `CERT_HAS_EXPIRED`（TLS 证书过期） | 无分片可下 | 代理两次都 502 | 代理回 `PROXY_FAIL` 502，`upstreamUrl` 为原始地址；hls 5 次清单 502 后 `manifestLoadError` | **上游证书过期**；代理 502 收口（#928）正确。**不是我们的分片/播放器问题** |
| CGTN | 200 master 129B → 子清单 520B / TD 10 / seq **1796059651**（持续前进） | 子分片 200，2.6~2.8MB/片 | 子清单每 10s 刷新，新分片持续出现 | `t` 3→32s 持续前进，缓冲 30→60s，无 fatal | **正常**；代理只做透传 |

补充：CCTV13 的直连/代理三段分片字节逐一相等，说明代理没有截断或改写分片；CCTV17 直连
Node fetch 就报证书过期，代理返回 502 正是如实上报。两者的差异不在同一条链路上。

## 2. 六源 playback 抽样（每源 40 条，清单→子清单→首片，10s 超时）

| 源 | 解析 | 抽样 | 成功 | 成功率 | 失败分类 |
|-|-:|-:|-:|-:|-|
| iptv4（在线） | 332 | 40 | 24 | 60.0% | dns_connect 12（CCTV17 等证书过期）、stale_playlist 3、auth 1 |
| Guovin（在线） | 1596 | 40 | 12 | 30.0% | timeout 13、dns_connect 8、manifest_4xx 3、auth 2、stale 1、direct_fail 1 |
| 平台直播（在线） | 155 | 40 | 35 | 87.5% | timeout 5 |
| 直播源473（本地） | 469 | 40 | 21 | 52.5% | dns_connect 9、stale 2、auth 2、manifest_4xx 2、timeout 1、direct_fail 3 |
| 直播源1303（本地） | 1284 | 40 | 4 | 10.0% | timeout 20、manifest_4xx 5、dns_connect 7、auth 4 |
| 直播源1320dgtv（本地） | 1291 | 40 | 18 | 45.0% | manifest_4xx 7、auth 6、timeout 4、dns_connect 2、direct_fail 2、manifest_5xx 1 |
| **合计** | — | **240** | **114** | **47.5%** | 在线 71/120=59.2%，本地 43/120=35.8% |

失败归因：

- **上游站点侧（绝大多数）**：403/404/503、DNS/ECONNRESET、TLS 证书过期/主机名不符；
  `直播源1320dgtv` 的 `1.94.31.214/php/.../socks5.py` 整段 404（中转脚本已死）。
- **超时**：1303 的 20 条分散在 `stream1.freetv.fun`（6）、`iptv.huuc.edu.cn`（5）等十余个主机，
  不是单一代理瓶颈；探针 10s 截止比播放器清单 15s 更严，真机成功率会略高。
- **`304 非媒体`**：万源新闻 `live.m3u8` 对无缓存请求回 304（上游行为），不是播放器解析错。
- **我们能修的引擎问题**：**频道级 `http-user-agent` 被忽略**。`ipv4` 的凤凰回看默认 UA 一律 404，
  清单里的 `http-user-agent="iPhone"` 没有进入播放请求。本轮已修（见 §4）。

## 3. 带回看能力的源与频道

| 源 | 分组 | 频道 | catchup | 可测性 |
|-|-|-|-|-|
| **ipv4**（`live-9a1bbe358959d4e5`） | APTV专享 | **凤凰中文台 / 凤凰资讯台 / 凤凰香港台** | `append`，模板 `?playseek=${(b)yyyyMMddHHmmss}-${(e)yyyyMMddHHmmss}`，未写 days ⇒ 页面按 2 天 | **可测**；需要频道 UA `iPhone` |
| iptv（`live-5c3c97fc68c4c55a`） | 卫视 | 广东卫视4K（仅此 1 条 HTTP 频道保留 catchup） | `append`，5 天，`?playseek={utc:YmdHMS}-{utcend:YmdHMS}` | **不可测**：地址是 `http://192.168.100.1:4022/udp/239.94.0.127:5140` 局域网组播；148 条 RTSP 已按设计跳过 |

凤凰回看实测（2026-12-02 20:00~20:30 窗口）：

| 请求 | 结果 |
|-|-|
| 直连 catchup + `UA: iPhone` | **200**，83,335B，`application/vnd.apple.mpegurl`，VOD 清单，`PROGRAM-DATE-TIME:2026-12-02T19:59:58+08:00`，4s/片 |
| 直连 catchup 默认/okhttp/Chrome UA | **404** |
| 代理 catchup + `&ua=iPhone` | **200**，95,512B；相对分片已补成绝对 `http://timelive.fengshows.cn/...` |
| 该分片经代理 + UA | **200**，`video/MP2T`，1,099,236B |

EPG 选择（本机 `data/epg-sources.json` 已启用 4 条）：

| EPG | 凤凰频道 | 节目时间 | 结论 |
|-|-|-|-|
| `laobaiepg.laobaitv.net/guide.xml.gz` | 凤凰中文 / 资讯 | **覆盖今天**（12-02 16:00 UTC 起） | **首选** |
| `epg.zsdc.eu.org/t.xml.gz` | 凤凰中文 / 资讯 | 节目停在 **2026-11-27** | 过期，当前档匹配不到 |
| `gitee.com/.../112114.xml.gz` | 无凤凰 | — | 不适用 |
| `epg.51zmt.top/e.xml` | — | — | 本轮抓取失败；`ipv4` 清单头绑的正是它 |

按清单实测步骤：直播页选 **ipv4 → APTV专享 → 凤凰中文台**；设置 → EPG 启用
**laobaiepg.laobaitv.net/guide.xml.gz**；在时间轴点昨天的凤凰节目块进回看。
⚠️ 当前 3000 仍是旧 bundle/dist，**不会带频道 UA**，此刻实测仍会 404；需重启 3000
（服务端 bundle）并重建前端 dist（`LiveView` 传 `ua`）后才生效。本轮按要求未做这两步。

## 4. 改动与验证

- `apps/server/src/live-playlist.ts`：`LiveChannel.ua`；m3u 解析 `http-user-agent` /
  `http_user_agent`；JSON 解析 `http-user-agent` / `httpUserAgent` / `ua`；归并时补齐首条非空 UA。
- `apps/web/src/api.ts`：`LiveChannelItem.ua`。
- `apps/web/src/views/LiveView.vue`：播放器 `:ua="current?.ua || source?.ua"`（换线与回看共用）。
- 测试：`live-playlist.test.ts` 新增 m3u/JSON 频道 UA 两条，**25 通过 / 0 失败**；
  server、web typecheck 通过；`pnpm check:docs` 超标 0。
- 临时 3101（当前源码）验证：`ipv4` 凤凰三台 API 已带 `ua=iPhone`；`&ua=iPhone` 的 catchup 200 / 95,512B。
- 副作用记录：启动 3101 时 `data/cookies.json` 因「密钥比 Cookie 新」无法解密，服务端自动留档为
  `data/cookies.json.bad-2026-12-03_04-15-55`（与代码无关，属既有密钥问题）。
- 未 push、未 amend、未 `git add -A`。

## 5. 转 backlog

- **`#933`**：停更清单导致直播永久转圈（CCTV13 形态）——清单 `MEDIA-SEQUENCE` 不前进、
  hls 只报非 fatal `bufferStalledError`；需在播放器/服务端识别「停更」并在 2~3 个 TD 后提示或换线。
- **`#934`**：回看真机验收 + EPG 命中复核——`ipv4` 凤凰 + `laobaiepg`；当前
  `/api/live/epg` 对凤凰 `matched=0`（51zmt 不可达、zsdc 节目单停在 11-27），需复核启用源回退与缓存 TTL。
