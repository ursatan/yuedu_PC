# 音频缓存线 · 规划与 P1/P1.5 审计（P1 → P3）

- 日期：2026-11-16
- 范围：音频类书源（`bookSourceType=1`）的整章离线缓存：磁盘布局、接口、播放链路、云朵、设置页治理、手动下载任务。
- 本文用途：把「已做完 / 还差什么 / 为什么分期」写清楚，并给出可复核的审计证据；后续改动以本文为基线。
- 不改 `docs/rounds/**` 里的历史文件；历史轮次记录仍在原处。

---

## 0. 结论摘要

1. **P1 与 P1.5 的既定清单全部落地**，逐项判定见 §3；没有「未实现」项。
2. 审计发现 **3 处需要补齐的实现缺口**（不影响主链路，但属于口径/体验问题）：
   - 整本下载入队途中按「取消整本」，入队循环仍会继续发请求（应立刻停）；
   - 后台自动预取（`stream`）完成后不通知阅读浮层，云朵要等下次打开目录才消；
   - 设置页只显示音频总量，看不出 manual / stream 占比，也没有「已超配额但仍保留手动内容」的显式提示。
   这三项已在本轮（P2 第一批）补齐，见 §6。
3. **P2 第一批已全部完成**（按模式统计、超配额提示、残留清理、整本取消即时性、预取云朵联动、无主缓存清理、按 `bookKey` 按书清理），边界与验收见 §2、§6；**第二批复核确认无剩余项**（§6.1）。**P3 经真实源抽测判定不做**（§2、§6.2、§8）。
4. 两条口径已由用户拍板并落地（不再变更）：
   - `index.json` 单独丢失 / 条目无法归属 → 重建一律 `mode:'manual'` 兜底，不参与自动淘汰；
   - 无主缓存（目录在、书已不在书架）**连 manual 一起删**，但只作为显式清理动作（先出清单、用户确认后删），**不做启动时自动扫删**。
5. **真实互联网音频源抽测已完成（2026-11-16，隔离实例 3398）**：17 个音频源里 6 个能解析出真实音频地址，实际跑通「落盘 → `/api/audio` 直出 → 跨会话命中」的只有 3 个（喜马拉雅仅会话内、潇社、荔枝）；书音M 卡在预取 Referer 403；11 个取不到媒体地址。**音频源库里 m3u8 数量 = 0**，因此 **P3（HLS 离线打包）判定为不值得做**，证据与理由见 §6.2。

---

## 1. 设计基线（已定，不再改口径）

| 项 | 约定 |
|---|---|
| 根目录 | `<YUEDU_DATA_DIR>/audio-cache/`（独立于 `data/cache/` 六类缓存、独立于浏览器 IndexedDB） |
| 书键 | `bookKey = md5_16(bookUrl)`；`bookUrl` 缺失时调用方回落 `itemKey` |
| 章键 | `chapterKey = md5_16(chapterUrl)`；`chapterUrl` 缺失时回落标题 |
| `md5_16` | 32 位十六进制 MD5 的中间 16 位（`slice(8,24)`），对齐上游 `md5Encode16` |
| 磁盘布局 | `<dir>/<bookKey>/<chapterKey>.<ext>` |
| 权威来源 | **文件是否存在**；`index.json` 只做「键 ↔ URL/标题/大小/模式」映射与统计，丢了可扫描重建 |
| 原子写 | 临时文件 `.tmp-<pid>-<rand>` + `rename`；扫描/命中/启动清理都会忽略/清掉 `.tmp-*` |
| 模式 | `stream`＝播放时后台顺手缓存（可被配额淘汰）；`manual`＝用户手动离线（**永不自动淘汰**） |
| 配额 | 默认 2GB；`0` = 不限；超限时**只**按 LRU 淘汰 `stream`；只剩 `manual` 时宁可超配额也不删 |
| 索引丢失兜底 | `index.json` 丢失/条目无法归属时，重建条目一律记 `mode:'manual'`（用户拍板），即这些文件**不参与自动淘汰** |
| 无主缓存 | 目录在、对应书已不在书架：**只在**「清理无主缓存」显式动作里删除（**含 manual**），启动/定时**不**自动扫删；执行前先返回清单（书 / 章 / 字节 / 其中 manual）供用户确认；服务端删除前二次校验，期间回到书架的书自动跳过 |
| 无法归属条目 | 重建后 `bookUrl` 为空的条目**无法证明**不在书架 ⇒ 只计入 `unattributed` 提示，**不进删除清单**（只能走按书清理或清空） |
| 单章上限 | 512MB（防坏源写满盘） |
| m3u8 | P1/P2 **不落假缓存**，只记 `unsupported:'hls'` 标记 + 提示「流式源不支持离线」；P3 做 HLS 打包 |
| 首播策略 | **A：播放不阻塞**。播放先直接流式播；同时后台整章落盘；下一次命中本地文件后走 `/api/audio` 直出 |
| 云朵口径 | 音频书的云朵按 `chapterUrl` 查**真实文件**；正文书云朵逻辑一行不动 |

---

## 2. 分期边界与理由

### P1（已完成）
独立缓存模块 + 本地直出接口 + 首播后台落盘 + 云朵真实判定 + 设置页占用/配额/清理。

分期的理由：先把「文件是权威」这条地基和云朵判定切准。云朵一旦说谎（假缓存），后续所有离线语义都不可信。

### P1.5（已完成）
手动「⬇ 离线到本机」：单章 / 整本入队、进度、取消、失败原因、`mode:'manual'` 永不淘汰、m3u8 明确拒绝。

分期的理由：`mode:'manual'` 与任务队列是同一套任务账本的两面。没有队列，「永不淘汰」的手动内容就没有可观测的进度/失败/取消，用户只会看到「点了没反应」。

### P2（第一批已完成；第二批复核无剩余项）
治理与可观测性：按模式统计、超配额显式提示、残留清理（临时文件/空目录）、整本取消的即时性、自动预取的云朵联动、无主缓存显式清理、按 `bookKey` 按书清理、索引丢失的 manual 兜底。

分期的理由：这些不改变缓存的写入/播放语义，只让「用户看得懂、清得掉」。放在 P1.5 之后，是因为 P1.5 才产生 manual 数据，没有 manual 数据时「按模式统计」与「无主清理」没有意义。

**已完成的两条口径（用户拍板，不再变更）**：
- `index.json` 单独丢失或条目无法归属 → 重建一律 `mode:'manual'`，不参与自动淘汰；
- 无主缓存（目录在、书不在书架）**连 manual 一起删**，但只作为显式清理动作：先返回清单（书 / 章 / 字节 / 其中 manual）→ 用户确认 → 服务端二次校验后删除；**不做启动时自动扫删**。

**P2 明确不做**：任务历史落盘（服务器重启后任务表清空；磁盘文件与云朵仍正确，只是看不到历史失败原因）——收益低于读写成本，留待有明确需求时再做。

### P3（不做；2026-11-16 真实源抽测后判定）
m3u8 / HLS 离线：拉取播放列表 → 下载分片 → 本地重写播放列表 / 或转封装为单文件，播放时由本地 HLS 直出。

**判定：现阶段不做。** 依据：用户源库里 `bookSourceType=1` 的 17 个音频源**没有一个**使用 m3u8（含 m3u8 的 31 个源全是视频/动漫/RSS），P3 的真实音频需求为 0；P1 现有的「只记 `unsupported`、不落假缓存、云朵提示」已在真实 m3u8 上验证成立，不会产生坏数据。真正影响离线可用率的是另外两个 P1 问题（签名 `chapterUrl` 导致跨会话 miss、预取 Referer 403），见 §6.2 结论。

分期的理由：HLS 不是「多一个扩展名」，而是多一套资源图（播放列表 + 分片 + AES 密钥 + 相对地址），还要处理 `#EXT-X-KEY`/`#EXT-X-MAP`/码率自适应。P1 先把单文件源跑通，避免把两种完全不同的离线模型混在一个版本里；P3 需要单独的存储与清理口径（一个章节 = 一个目录而非一个文件）。

---

## 3. 逐项审计（P1 + P1.5 清单）

判定口径：**已实现**＝代码在、主链路在用、有运行面证据；**部分实现**＝主链路在但口径/边界不完整；**未实现**＝没有代码。

| # | 清单项 | 判定 | 证据（代码位置 / 运行面） | 说明 |
|---|---|---|---|---|
| 1 | 独立 `audio-cache` 根目录 | 已实现 | `apps/server/src/index.ts` 初始化 `createAudioCache({ dir: path.join(DATA_DIR,'audio-cache') })`；`audio-cache.ts` 头注与 `AudioCache.dir`；配额文件 `<DATA_DIR>/audio-cache-config.json` | 不在 `data/cache/`，也不进 IndexedDB |
| 2 | 键 `md5_16(bookUrl)` / `md5_16(chapterUrl)` | 已实现 | `audio-cache.ts` `md5_16` / `audioBookKey` / `audioChapterKey`；`scan()` 只认 `/^[0-9a-f]{16}$/` 的目录与文件名 | 缺失时分别回落 `itemKey`、标题（与上游一致） |
| 3 | 文件存在即权威、`index` 可扫描重建 | 已实现 | `locate()` 先 `readdir` 找 `<chapterKey>.*`，不读 index 判定；`loadIndex()` 对「索引有、文件没了」直接丢弃；`scan()` 把目录里未记账的文件补进来 | 重建条目按拍板记 `mode:'manual'`（见 §1「索引丢失兜底」）；`loadIndex`/`locate` 的模式缺失也回落 `manual` |
| 4 | `/api/audio` 支持 Range 206 / 416 | 已实现 | `index.ts` `parseAudioRange()` + `GET /api/audio`；206 带 `content-range` / `content-length`，越界 416 带 `bytes */total`；未命中 404 `AUDIO_NOT_CACHED` | 运行面已验：整段 200、`bytes=100-199` 206、`bytes=-16` 206、越界 416、未缓存 404 |
| 5 | 首播策略 A：播放不阻塞 + 后台整章落盘 | 已实现 | `apps/web/src/stores/audio.ts` `playAt()` 先走 `/api/audio` 命中本地，否则回落 `/api/proxy` 流式并调 `maybePrefetch()`；`prefetchAudioChapter()` 默认 202，`wait:true` 仅自检用 | 播放链路不 `await` 下载 |
| 6 | 云朵按 `chapterUrl` 查真实文件；文本分支不受影响 | 已实现 | `ReaderOverlay.vue` `refreshCachedKeys()` 音频分支走 `fetchAudioCacheStatus(audioBookUrl(), chapters)`；`isChapterCached()`/`cloudTitle()` 只在 `isAudio` 时用音频集合；文本分支仍走 `cachedChapterKeys(sid)` | 音频分支与正文分支在同一个 if/else 里，互不覆盖 |
| 7 | 设置页占用与清理 | 已实现 | `CacheGovernancePanel.vue` 音频块（占用/章数/书数/流式不可离线数、配额输入、清空、按书清理列表）；`SettingsView.vue` 挂载 `<CacheGovernancePanel />` | 清理只删音频目录，不碰书架/进度/正文缓存 |
| 8 | 2GB 默认配额；超限只淘汰 `stream` | 已实现 | `DEFAULT_AUDIO_QUOTA_BYTES = 2GB`；`evict()` 只挑 `mode==='stream'` 的最旧项；`oldestStream()` 显式跳过 `manual`；`updateConfig()` 改配额后立即淘汰 | 运行面已验：缩配额到 400KB 后 manual 保留、stream 被删 |
| 9 | m3u8 只标 `unsupported`、不落假缓存 | 已实现 | `isStreamOnlyAudio()`；三处判定（入队前、解析出的 `media.format`/URL、重定向后的 `finalUrl`）都 `markUnsupported()` 并返回 `unsupported:'hls'`；`markUnsupported()` 写 `file:''` 不建文件 | 云朵保留并提示「流式源不支持离线」 |
| 10 | 手动下载 `mode:'manual'` 永不自动淘汰 | 已实现 | `saveFromStream({mode:'manual'})` 记账；`evict()`/`oldestStream()` 只动 `stream`；自动预取在跑时点下载会原地升级 `existing.mode='manual'` | 运行面已验（见 #8） |
| 11 | 队列 / 进度 / 取消 | 已实现 | `index.ts` 内存任务表（`queued/running/done/error/cancelled/unsupported`、并发 3、TTL 10min、上限 1000）、`GET /api/audio/jobs`、`POST /api/audio/cancel`；`utils/audio-cache.ts` `startAudioDownload/fetchAudioDownloads/cancelAudioDownload`；store 轮询 800ms + 关浮窗提示 | 运行面已验：进度 `0 → 51200/153600 → 102400 → done 153600`；下载中取消 → `cancelled` 且本地 404、无残留文件 |
| 12 | 按书清理 | 已实现 | `audio-cache.clear(bookUrl)` 只删该 `bookKey` 目录；`POST /api/audio/clear {bookUrl}` 先 abort 该书在跑任务再清；设置页按书列表逐本清理 | 全清与按书清都回传 `{items,bytes}` |

**判定汇总：12/12 已实现，0 部分实现，0 未实现。**

> 审计中发现的 3 处体验/口径缺口（§0 第 2 条）不属于原清单项，已作为 P2 第一批补齐。

---

## 4. 验收方式（可复核）

### 4.1 静态
- `apps/server`：`npx tsc --noEmit`
- `apps/web`：`npx vue-tsc --noEmit`

### 4.2 接口（隔离实例，勿动 3000）
起一个独立实例（`PORT=3397`，`YUEDU_DATA_DIR` 指向临时目录），然后：
1. `GET /api/audio`：整段 200；`Range: bytes=100-199` → 206 + `content-range`；`bytes=-16` → 206；越界 → 416；未缓存 → 404。
2. `POST /api/audio/status`：有文件 → `cached`；`.m3u8` → `unsupported`。
3. `POST /api/audio/prefetch`（`mode:'manual'`）：已缓存 → `{cached:true}` 不建任务；`.m3u8` → `{unsupported:'hls'}`；其余 → 202 + `jobId`。
4. `GET /api/audio/jobs` 观察 `queued → running(bytes 递增) → done`；`POST /api/audio/cancel` 中断后为 `cancelled`，文件不存在。
5. `PUT /api/audio/config` 缩配额：只淘汰 `stream`；`GET /api/audio/stats` 的 manual/stream 分项符合。
6. `POST /api/audio/clear`（带/不带 `bookUrl`，或带 `bookKey`）：只删音频文件与索引。
7. `POST /api/audio/orphans` → 只列出「书不在书架」的缓存；`POST /api/audio/purge-orphans {bookKeys}` → 只删仍在无主清单里的 key（含 manual），回到书架的跳过。

### 4.3 本轮实际跑过的证据
- 模块级（`createAudioCache` 直接调用）：manual 落盘 + `onProgress` 回调；stream 落盘；配额缩到 400KB 后 **manual 保留 / stream 被删**；中途 `abort` 返回 `CANCELLED` 且无残留；`markUnsupported` 不产生文件。
- 接口级（3397 临时实例）：m3u8 立即拒绝、已缓存跳过、失败任务带原因、清理会连带停任务。
- 端到端（临时 Legado 音频源 + 本地慢速媒体服务）：`running 0 → 51200/153600 → 102400 → done 153600`；`/api/audio` 本地读 200/153600；下载中取消 → `cancelled`、本地 404；`status` 实时反映 `cached`。
- P2 第一批收尾（索引兜底 / 无主清理 / 在架 manual 保护）的模块级与隔离实例证据见 §6「验收」。

---

## 5. 已知风险与未验证项

1. **`index.json` 丢失后的模式降级（已按拍板解决）**：`scan()` 重建条目一律记 `manual`，`loadIndex()`/`locate()` 的模式缺失也回落 `manual` ⇒ 索引单独丢失后这些文件**不会被配额淘汰**。代价是极端情况下「原本的 stream 文件」被永久当作 manual 占用配额；用户拍板接受（宁可占空间，不可误删用户手动内容）。
2. ~~**真实互联网音频源未逐源验证**~~ → **已补测（2026-11-16）**：17 个真实音频源分层抽测，证据与结论见 §6.2。抽测暴露两个比 P3 更值得修的问题：①签名 `chapterUrl`（喜马拉雅/书音M）使缓存键每次打开书都变，跨会话无法命中；②预取直接写源站 Referer（`index.ts:8172-8176`），未走 `/api/proxy` 的 Referer 阶梯，导致书音M 落盘 403。
3. **`content-length` 缺失时无百分比**：只显示「下载中」。不伪造进度是刻意的。
4. **任务表只在内存**：服务重启后 `jobs` 为空。磁盘文件仍在，云朵/本地直出正确；只是看不到失败原因与历史进度。
5. **自动预取不区分「播放过但失败」**：`prefetched` 在本会话内不会重试同一章；手动 `⬇` 可以重试。
6. **`hub.run('content')` 阶段不可取消**：取消信号在进入媒体下载后才生效；解析阶段（通常数百毫秒）会等它返回。
7. **配额只看字节**：`unsupported` 标记与空目录不占字节，不参与淘汰统计。

---

## 6. P2 第一批（已完成）

| 项 | 实际行为 |
|---|---|
| 按模式统计 | `stats()` 返回 `manualItems/manualBytes/streamItems/streamBytes/overQuota`；`bookList` 每本带 `manualItems/manualBytes`。设置页显示「手动 N 章 / 后台 M 章」，按书列表同样分开展示 |
| 超配额提示 | `overQuota` 时设置页显式说明「已超配额：自动淘汰只清『后台缓存』，**手动内容不计入自动淘汰**」；此时淘汰已停手，不会为了回到配额以下删 manual |
| 整本取消即时性 | 整本下载的入队循环每轮检查 `batchRunning`，点「全部取消」后立即停止继续发请求；没有活跃任务时也会把按钮状态复位 |
| 自动预取云朵联动 | store 轮询同时观察 `stream` 任务：完成 → 写入本地已缓存集合并发 `yuedu:audio-cache-changed`（不弹 toast）；`manual` 仍走原先的完成 toast |
| 残留清理 | `POST /api/audio/prune`：清 `.tmp-*` 进程残留、空书目录、无章节的空索引项；**不动任何已记账的 manual/stream 文件**。设置页「清理残留」 |
| 按书清理 | 设置页一律传 `bookKey`（`POST /api/audio/clear {bookKey}`）→ `removeBooks([key])` 精确删目录；索引重建后条目无 `bookUrl` 也不会误清全盘 |
| 无主缓存预览 | `POST /api/audio/orphans`（只读）：用书架 `bookUrl`（兼容 `encodeItemKey` 形态）比对缓存 `bookUrl`，返回 `orphans`（书/章/字节/其中 manual）与 `unattributed`（`bookUrl` 为空、无法归属：只提示，不进删除清单） |
| 无主缓存删除 | 设置页「清理无主缓存」先弹确认框（前 10 本明细 + 合计 + 其中 manual 章数/字节 + 无法归属说明），确认后 `POST /api/audio/purge-orphans {bookKeys}`；服务端重新计算无主集合，**只删仍在无主清单里的 key**（期间回到书架的书跳过），**manual 一并删除**；启动/定时不做自动扫删 |

**验收（本轮实际跑过）**：
- 模块级（`createAudioCache` 直接调用，两个场景各自独立目录 + 独立配额文件）：
  - 索引丢失：4 个文件（A/B × manual/stream）删掉 `index.json` 重建 → `manualItems=4 / streamItems=0`；配额压到 50KB → 4 个文件全部保留、`overQuota=true`；`listOrphans(()=>false)` → `orphans=0`、`unattributed={books:2,items:4}`。
  - 无主清理：书架只有 A（`encodeItemKey('legado\0'+A)` 形态）→ `orphans` 只含 B（2 章，其中 manual 1 章 300KB）；`removeBooks` → 只删 B（`items=2, manualItems=1`），B 目录消失，A 的 manual/stream 文件都在；随后配额压到 50KB → A 的 stream 被淘汰、A 的 manual（200KB）保留、`overQuota=true`。
- 接口级（`PORT=3397` + 临时 `YUEDU_DATA_DIR` 隔离实例）：书架写入 `legado%00https://a.example/book/1` 后，`POST /api/audio/orphans` 只返回 B；带 A+B 两个 key 调 `purge-orphans` → `cleared` 只含 B（含 1 章 manual）、`skipped=1`，A 目录两文件完好；`prune` 返回零残留；`clear {bookKey}` 精确删掉 A 并回传 2 章。
- 静态：`tsc --noEmit`（server）与 `vue-tsc --noEmit`（web）通过。

**3000 状态（2026-11-16 更正）**：上一轮记录写「3000 没有监听进程」是**错的**。本轮复核：3000 一直在监听（PID 22420，跑 `apps/desktop/server-bundle.mjs` 的旧 bundle），`GET /` 正常；本轮全程未触碰、未重启、未重打 bundle。所有真实源验证都走隔离实例 `PORT=3398` + 临时 `YUEDU_DATA_DIR`。

### 6.1 P2 第二批复核（2026-11-16）：无剩余项

复核依据：§2 的 P2 定义只有下列 8 项，逐项回代码核对，均已在第一批落地；文档中没有其他「P2 待办」。因此本轮**没有新增实现**（不另造需求）。

| P2 项 | 代码位置 | 实际行为 |
|---|---|---|
| 按模式统计 | `audio-cache.ts:716-771` | `stats()` 输出 manual/stream 章数与字节、`overQuota`、`unsupported`；`bookList` 每本带 manual 分项 |
| 超配额提示 | `CacheGovernancePanel.vue:79-82` + `audio-cache.ts:768` | `overQuota` 时明示「只淘汰后台缓存，手动内容不计入自动淘汰」 |
| 残留清理 | `audio-cache.ts:777-834` + `index.ts:8389` + 面板按钮 | 只清 `.tmp-*`、空书目录、空索引项；已记账文件不动 |
| 整本取消即时停 | `stores/audio.ts:425-427`、`499-519` | 入队循环每轮检查 `batchRunning`，取消后不再向服务端发新任务 |
| 预取完成刷云朵 | `stores/audio.ts:267-281`、`306-333` | stream 任务 `done` → 本地已缓存集合 + `yuedu:audio-cache-changed`（不弹 toast） |
| 无主预览/执行 | `audio-cache.ts:844-914` + `index.ts:8399/8422` + 面板 `purgeOrphans` | 先出清单（含 manual 分项），确认后只删仍在无主清单的 key；服务端二次校验 |
| 按书清理传 bookKey | `index.ts:8445` + 面板 `clearAudioBook` | 索引重建后无 `bookUrl` 也能按目录精确清 |
| 索引丢失 manual 兜底 | `audio-cache.ts:372/440/530` | 重建、索引缺字段、命中缺字段一律按 `manual`，不参与自动淘汰 |

**范围外（不算 P2 剩余项）**：任务历史落盘。服务端任务表是内存表（`index.ts` 音频任务表），重启后 `jobs` 为空；磁盘文件、云朵、本地直出不受影响，只是看不到历史失败原因。文档此前已将其列为「收益低于读写成本、暂不做」，未获口径变更，不纳入本轮。

**本轮复核证据**：
- 模块级（独立目录 + 独立配额文件）：`PASS stats-prune-evict = true`（统计 manual 2/stream 2、unsupported 1；prune 只清 1 个 `.tmp` 4096B + 1 个空目录，记账的 4 文件 716800B 不动；配额 50KB 后只淘汰 stream、manual 500KB 保留且 `overQuota=true`）、`PASS indexLoss-manual = true`、`PASS orphans-removeKeepShelf = true`（只删 B 的 2 章含 1 章 manual，A 的 manual/stream 均在）。
- 静态：`tsc --noEmit`（server）、`vue-tsc --noEmit`（web）通过。
- 3000：**当次记录有误**；复核见 §6 末尾「3000 状态（2026-11-16 更正）」——3000 一直在监听（PID 22420），本轮未触碰。

### 6.2 真实互联网音频源端到端抽测（2026-11-16）

**环境与边界**：源码在隔离实例 `PORT=3398` 上跑（未占 3000）；`YUEDU_DATA_DIR` 指向 `.tmp-audio-real/data`（用户数据库 `yuedu.db` 的只读复制）；源库只读，未改任何源规则；跑完已停实例、删临时目录。播放验证用 `chrome-headless-shell` + CDP，读 `currentTime / readyState / webkitAudioDecodedByteCount / 事件序列`，不以「已开始」推断出声。

**源库盘点（798 源）**：`bookSourceType` 分布 0=538 / 1=17 / 2=94 / 3=9 / 4=21 / 无=119；**`bookSourceType=1`（音频）17 个，其中使用 m3u8 的 0 个**；全库提到 m3u8 的 31 个源全部是视频/动漫/RSS（type 0=4、2=2、4=10、无=14）。⇒ 「至少一条音频 m3u8 源」在现有真实源库中不成立。

#### 6.2.1 喜马拉雅（渐进式 m4a，3 章）

书：`龙图案卷集（今宵/顾辰领衔多人有声剧）| 探案`；`bookUrl=http://mobile.ximalaya.com/mobile/others/ca/album/track/37662345/true/1/200`。媒体地址：`https://vod.xmcdn.com/download/1.0.0/group4/...m4a?buy_key=…&sign=…&timestamp=…&token=…&duration=692`（**签名 URL**）。

| 章 | 解析媒体 | prefetch(manual) | 缓存文件 / 字节 | `/api/audio` 全量 | Range `bytes=100-199` | 越界 | 首播（`/api/proxy`，9s 采样） | 命中后本地播放 | status / 云朵 |
|---|---|---|---|---|---|---|---|---|---|
| 001悬案 | m4a | 202 → done | `audio-cache/4b9d43fc2732c748/e6cf9b17022f0de8.m4a` / 2,145,838 | 206 `audio/mp4` 2,145,838 | 206 `bytes 100-199/2145838`，100B | 416 | currentTime 8.98s、readyState 4、decoded 28,706B、buffered 全片 692.9s、`playing` | 9.02s / decoded 28,841B | cached ✔ |
| 002云中刀客云中刀 | m4a | 202 → done | `.../a7aa893f781fc812.m4a` / 2,063,195 | 206 | 206 `bytes 100-199/2063195` | 416 | 9.01s、readyState 4、decoded 28,839B | 9.00s | cached ✔ |
| 003刀斧镇聚头 | m4a | 202 → done | `.../ea5a139479f582b0.m4a` / 2,005,103 | 206 | 206 `bytes 100-199/2005103` | 416 | （未播；缓存链路同上） | — | cached ✔ |

`/api/proxy?Range=0-2047` → 206、`audio/mp4`、2048B、`ftypM4A` 魔数 ⇒ 首播确实是真实音频字节。

**跨会话（关键缺陷）**：隔 2.5s 再拉一次 detail，三章的 `sign / timestamp / token` **全部变化**；用新 URL 查 `/api/audio/status` → `cached:[]`（云朵全消失），`/api/audio` 旧 URL 206、新 URL 404，磁盘文件仍在。⇒ 缓存键 `md5_16(chapterUrl)` 对签名媒体**只在当次会话有效**，重开书即失效并重复占盘。

#### 6.2.2 书音M（aikeu 302 → Kuwo mp3，3 章）

书：`花颜策`；章节 payload 是 `https://m.shuyinfm.com/ecmsapi/index.php?act=wapseries&...&t=…&token=…`（每次 detail 变化），解析出的媒体是 `https://api.aikeu.com/api.php?kw=…&t=…&sign=…` → **302** → `https://car-lv.kuwo.cn/...`（`audio/mpeg`，整章 9,949,810B）。

| 章 | prefetch(manual) | 文件 | `/api/audio` | 首播（`/api/proxy`） | status / 云朵 |
|---|---|---|---|---|---|
| 001 | 202 → **error `UPSTREAM_403`**，0B | 无目录 | 404 | 9.04s、readyState 4、decoded 150,047B、buffered 202.7s/621.8s、`playing` | `cached:[]` 无云朵 |
| 002 | 202 → error `UPSTREAM_403` | 无 | 404 | 9.03s、decoded 149,629B | 同上 |
| 003 | 202 → error `UPSTREAM_403` | 无 | 404 | （未播） | 同上 |

**取证（不是「源坏了」）**：同一 aikeu URL 的请求头矩阵 —— 不带 Referer / 带 mobile UA / 带 desktop UA → **200** 9,949,810B；带 `Referer: https://m.shuyinfm.com` → **403**（两种 UA 都一样）。`/api/proxy` 走 `refererChain`，日志实测「上游 403，换 Referer 重试：`https://m.shuyinfm.com/` → `https://api.aikeu.com/`（档 1/2）」后成功；预取路径（`index.ts:8172-8176`）只写源站 Referer、不重试 ⇒ 落盘 403。**结论：能播、不能离线，卡在预取 Referer。** 且其 `chapterUrl` 同样带 `t/token`，即使修好 Referer 也会遇到跨会话 miss。

#### 6.2.3 可稳定离线的两个真实源（对照）

| 源 | 章节 payload | 解析媒体 | prefetch | 文件 | 二次 detail URL 相同 | 旧/新 URL 命中 | status |
|---|---|---|---|---|---|---|---|
| 荔枝 | `https://m.lizhi.fm/vodapi/voice/info/5131859927283916806`（无签名） | `http://cdn5.lizhi.fm/...mp3` | done 29,038,014B | `.../dcd3f513289929ac.mp3` | 是 | 206 / 206 | cached ✔ |
| 潇社音乐 | 直接 CDN mp3 | 同 payload | done 4,104,655B | `.../93e28de1477d7ca6.mp3` | 是 | 206 / 206 | cached ✔ |

⇒ 非签名 `chapterUrl` 的源，P1 的缓存语义完全成立（落盘、直出、云朵、跨会话命中都正常）。

#### 6.2.4 m3u8：真实源上的行为验证

用户音频库没有 m3u8，改用**真实视频源里的真实 m3u8**（U酷资源，`庆余年 第二季` 第 01/02 集）验证同一段代码：

- 章节 `payload.chapterUrl` 本身就是 `https://ukzy.ukubf4.com/20240516/CxeWo1s4/index.m3u8`（真实播放列表地址；该 CDN 当前直连 **502 Bad Gateway**，取证见 6.2.5）。
- `POST /api/audio/prefetch {mode:'manual'}` → **200 `{ok:true, unsupported:'hls'}`**；`audio-cache/<bookKey>` **目录未创建**（不落假缓存）；`jobs` 为空（主线程立即给结论，不入队）。
- `POST /api/audio/status` → `{cached:[], unsupported:[两条 m3u8 URL]}`；`stats.unsupported=2`。
- 云朵口径：`ReaderOverlay.vue:2358-2360` 未命中且 `unsupported` → 云朵保留、悬停文案「流式源不支持离线」（与 §6.1 表格一致）。

⇒ 「只记 unsupported、不落假缓存、云朵提示不支持离线」在真实 m3u8 上**成立**。

#### 6.2.5 17 个音频源的可用性与失效取证

| 源 | 结果 | 取证 |
|---|---|---|
| 喜马拉雅 | 可播、可落盘（跨会话失效） | 见 6.2.1 |
| 书音M | 可播、落盘 403 | 见 6.2.2 |
| 荔枝 / 潇社音乐 | 可播、可落盘、可跨会话命中 | 见 6.2.3 |
| MP3流媒体电台合集 | 可解析出 mp3，但是**直播流**（如 `lhttp.qingting.fm/live/4804/64k.mp3`） | 「整章离线」不适用（无终点） |
| 天天评书 | 部分可用：第 1 章 mp3 7.8s 解析成功；第 2 章 **70s 超时** | 播放页还触发渲染挑战，`chrome-headless-shell` 30.2s 未开调试端口 ⇒ 不稳定 |
| 恋听网吧 | 拿不到媒体 | content 返回网页 `https://m.ting55.com/book/14917-1`（24s），`/api/proxy` `content-type: text/html` |
| 猫耳听书 | 拿不到媒体 | media.url = `https://static.missevan.com/`（空路径） |
| Hi歌曲音乐网 | 拿不到媒体 | media.url 是播放器页 `https://higequ.com/player/668725209/...`，format unknown |
| 华语中文 | 拿不到媒体 | detail `NETWORK@request` |
| 听友M | 拿不到媒体 | category `RULE_PARSE@parse`（页面 925,622B，NUXT 规则未命中） |
| 有声骚麦 | 拿不到媒体 | category `NETWORK@request` |
| asmr | 拿不到媒体 | home 33.4s 后 `Unexpected end of JSON input`；上游 `api.asmr-200.com/api/tags/` 10s 建连超时 |
| 懒人听书 | 拿不到媒体 | home 脚本 `Cannot read properties of undefined (reading 'map')` |
| 枫叶音乐盒 | 拿不到媒体 | search `RULE_PARSE@parse`；explore 脚本把 HTML 当 JSON 解析 |
| 听蛙音乐 | 拿不到媒体 | category 返回 `404 Not Found` 页 |
| 哔哩哔哩听书 | 拿不到媒体 | home 有 filters，category 0 条 |

**统计**：17 个音频源 → 6 个能解析出真实音频地址（35%），11 个取不到（65%）；真正实测跑通「落盘 → 本地直出 → 跨会话命中」的 3 个（喜马拉雅仅会话内、潇社、荔枝），书音M 卡 Referer，天天评书不稳定，MP3 电台是直播流。

#### 6.2.6 P3 结论

**不值得做（现阶段）。**

- **需求侧**：音频源 m3u8 = 0/17；全库 m3u8 全在视频/动漫/RSS。P3 做出来没有任何真实音频章节可离线，收益为 0。
- **风险侧**：P1 已把 m3u8 处理成「诚实拒绝」（只记 unsupported、不落假缓存、云朵提示），真实 m3u8 上已验证；不做 P3 不会产生坏数据，也不会误导用户。
- **成本侧**：HLS 离线 = 播放列表解析/改写 + 分片并发/重试 + 分片级进度 + **目录级**配额与清理 + `manual` 目录保护 + 变体播放列表/`#EXT-X-KEY`/`#EXT-X-MAP` + 播放器切本地 HLS；`hls.ts` 的 `rewriteHlsPlaylist` 只能复用一小段。且分片字节比单文件更容易受签名/防盗链/分片 404 影响，失败面更大。
- **更该先修的（成本低、收益直接）** —— **均已修完并实测，见 §10**：
  1. **缓存键身份**：把签名 `chapterUrl` 归一化（去掉 `sign/timestamp/token/t/expires` 等易变参数）或改用「源 + 标题」稳定键并保留一次映射。修好后喜马拉雅这类最大的可用源才能跨会话真正秒开；不修则落盘文件重开书即变「看不见的占盘」。
  2. **预取 Referer**：`prefetchAudioChapter()` 复用 `refererChain()`（`proxy-referer.ts`），与 `/api/proxy` 同一条阶梯；书音M 即可落盘。
- **重开条件**：真实音频源库出现 ≥3 个可用 m3u8 源，且用户明确要求这些章节离线，再评估 P3。

---

## 7. 与正文缓存 / 云朵的关系

- **存储互不影响**：正文/目录缓存走 `cache-store`（`data/cache/`）与浏览器 IndexedDB；音频走独立目录，配额、淘汰、清理彼此独立。
- **云朵互不影响**：正文书用 `cachedChapterKeys(sid)`（IndexedDB 记账）；音频书用 `/api/audio/status`（真实文件）。`ReaderOverlay` 里是同一个函数的两个分支，没有共享集合。
- **清理互不影响**：设置页「清空音频缓存」只删 `audio-cache/`；六类缓存的清理入口不触碰音频目录。
- **联动只有一个方向**：播放器手动离线完成后发 `yuedu:audio-cache-changed`，阅读浮层在同一本书时重扫音频状态（云朵消失）。

---

## 8. P3（m3u8 / HLS）预研边界与结论

**结论（2026-11-16）：不做。** 真实源库 17 个音频源中 m3u8 = 0，收益为 0；P1 的「诚实拒绝」已在真实 m3u8 上验证，没有坏数据风险。完整证据见 §6.2，重开条件见 §6.2.6。

如果将来重开，边界如下（仅作备忘）：

- 目标：一个章节的 HLS 离线 = 一个目录（播放列表 + 分片 + 可选密钥），`/api/audio` 以 `application/vnd.apple.mpegurl` 直出本地播放列表并重写相对地址。
- 需要新增：HLS 解析/改写（已有 `hls.ts` 的 `rewriteHlsPlaylist` 可复用）、分片并发下载与失败重试、分片级进度、目录级清理与配额、`mode:'manual'` 的目录级保护。
- 不在首批做：转封装为单文件（ffmpeg 依赖重）、DRM。
- 前置条件：先修 §6.2.6 的两个 P1 问题（签名键、预取 Referer），否则 HLS 也会遇到同样的身份与防盗链失败。

---

## 9. 本轮涉及的代码

- 服务端：`apps/server/src/audio-cache.ts`、`apps/server/src/index.ts`（`/api/audio*`）
- Web：`apps/web/src/utils/audio-cache.ts`、`apps/web/src/stores/audio.ts`、`apps/web/src/components/AudioPlayer.vue`、`apps/web/src/components/ReaderOverlay.vue`（仅云朵/音频判定）、`apps/web/src/components/CacheGovernancePanel.vue`

---

## 10. 两项 P1 修复（2026-11-16，已实测）

验证环境：隔离实例 `PORT=3398`，`YUEDU_DATA_DIR=<用户 data 的只读复制>`；3000 实例（PID 22420，旧 bundle）全程未触碰。真实源：喜马拉雅（签名 `sign/timestamp/token` 每次详情都变）、书音M（章页 `t/token`，媒体在 `api.aikeu.com`）。

### 10.1 缓存键：签名地址 → 稳定地址

真实源里见过的签名形态（据此定规则）：

| 源 | 形态 | 稳定/易变 |
|---|---|---|
| 喜马拉雅 | `…m4a?buy_key=…&sign=…&timestamp=<微秒>&token=…&duration=…` | `sign/timestamp/token` 易变；`buy_key/duration` 稳定 |
| 书音M 章页 | `…index.php?act=wapseries&…&t=<epoch秒>&token=…` | `t/token` 易变；`act/mod/movie/id/movieId` 稳定 |
| aikeu 媒体直链 | `…api.php?kw=…&t=<epoch秒>&sign=…` | `t/sign` 易变；`kw` 稳定 |

规则（`apps/server/src/audio-cache.ts`）：

- `audioStableChapterUrl()`：仅对 `http(s)` URL 生效；删 `sign/signature/sig/timestamp/ts/token/access_token/accesstoken/auth/expires/expire/t/nonce`（大小写不敏感），剩余查询参数**按名排序**；**无可删参数时原样返回**（老源键不变）。
- 章键 `audioChapterKey()` = `md5_16(稳定地址)`；旧口径保留为 `legacyAudioChapterKey()`（原始地址 md5），仅供兼容查找。
- 「原始地址 → 稳定键」映射不新增持久化字段：`stableKeyIndex(bookKey)` 从 `index.json` 已有的 `entry.chapterUrl` 按稳定地址归并出旧键，`locate`/`status`/`markUnsupported` 都把旧键并入查找集合；新写入一律稳定键。

**前后对照（真实喜马拉雅，同一本书）**

| 事实 | 升级前（基线） | 升级后 |
|---|---|---|
| ch1 落盘键 | `eb1bea956598f251`（原始签名 md5） | 新签名重跑不重复下载，老文件 `10da557df2604548` 继续命中（其稳定键概念值为 `7c074036444283b7`）；ch3 新下载写稳定键 `5835fae108ed0535` |
| 详情刷新后目录云朵 | 签名一变即不见 | 老文件场景 `status.cached` 批量 2/2（ch1/ch2 老文件），二次刷新后 3/3 |
| `/api/audio` | 新签名 404 | 老文件/新签名均 `206 audio/mp4`（Range 0-15 返回 16B） |
| 新签名重跑 prefetch | 新键、重复下载整章 | `{cached:true}` 直接命中老文件，目录仍为 2 个文件、无重复落盘 |
| 配额淘汰 | 老键文件永不参与（隐形占盘） | 配额收紧后**旧键 stream 被淘汰**、manual 保留、稳定键 stream 保留；`quota=1000` 时只剩 manual 且 `overQuota:true` |
| 清理 | — | `clear(bookUrl)` 连 manual 一起清空 |

**老文件兼容实测方法**：先用与升级前完全同口径的键（临时空易变参数集，等价于 `md5_16(原始地址)`）真实下载两章（ch1 `stream` 1,330,942B、ch2 `manual` 2,145,838B），恢复正式代码重启后，再用**已变化的新签名**查状态/读文件/重新预取/收紧配额，全部命中并成功淘汰。结论：升级后老文件既能命中、也能被清理。

### 10.2 预取 Referer 阶梯

`apps/server/src/index.ts` 的音频预取改为与 `/api/proxy` 共用同一份策略（`refererChain` / `REFERER_RETRY_STATUS` / `isRateLimited`，未复制第二份）：

- 候选顺序：源 header 声明或调用方显式 Referer（权威，单发）→ 源站点 origin → 资源自身 origin；只对 401/403/404 换档，限流/5xx/超时不重试，每档沿用同一组请求头、超时、TLS 与取消信号。
- 日志：`[audio-cache] 上游 403，换 Referer 重试：<上一档> → <下一档>（sid=… · 档 1/2）`。

**前后对照（真实书音M《花颜策》第 1 章 `manual`）**

| 事实 | 升级前（基线） | 升级后 |
|---|---|---|
| prefetch 结果 | `{"ok":false,"cached":false,"reason":"UPSTREAM_403"}` | `{"ok":true,"cached":true,"bytes":9949810}` |
| 落盘 | 无文件 | `185c90e5688a865e.mp3`（稳定键；旧键 `8cbec8739fcc6b71`） |
| 本地读取 | — | `/api/audio` Range → `206 audio/mpeg` |
| 云朵 | 无 | `status.cached` 命中；二次详情 `t/token` 变化后仍命中、仍 206 |
| 服务端日志 | 无重试 | `上游 403，换 Referer 重试：https://m.shuyinfm.com/ → https://api.aikeu.com/（sid=https___m.shuyinfm.com · 档 1/2）` |

### 10.3 回归与边界

- `pnpm --filter @yuedu/server typecheck`、`pnpm --filter @yuedu/web typecheck` 均 exit 0（根仓库 typecheck 仍有既有的 `packages/facade/src/importer.ts` 未使用变量报错，与本轮无关）。
- P3 维持 §6.2.6/§8 结论（不做），本轮未动。
- 未改 `apps/desktop/**`、`docs/rounds/**`、`stash@{0}`、用户源库；未重建 bundle、未重启 3000。

---

## 11. 状态回填（2026-11-19）

**已落地并入库**：`e62f412`（`feat(audio-cache): 签名地址按稳定键复用 + 预取复用 Referer 阶梯 + P2 治理`）。
本文件 §2/§3/§6 判为「已完成」的 P1（12/12）、P1.5、P2 第一批 8 项，以及 §10 的两项 P1 修复，
此前只停留在工作区；自此有 commit 与回归面可对照。

**口径未变（不再逐轮复议）**：

- `index.json` 丢失 / 条目无法归属 → 重建一律 `mode:'manual'`，不参与自动淘汰；
- 无主缓存连 `manual` 一起删，但只作为显式动作（先出清单 → 用户确认 → 服务端二次校验），不做启动扫删；
- 任务历史落盘：**不做**（内存任务表；磁盘文件/云朵/直出不受影响，只是看不到历史失败原因）。

**搁置项与重开条件**：

- P3（m3u8 / HLS 离线）：**不做**。重开条件 = 真实音频源库出现 **≥3 个可用 m3u8 源**且用户明确要求离线；
  重开前须先确认 §10 的稳定键与 Referer 阶梯在分片场景仍成立。

**仍未验证**：17 源抽测之后，除喜马拉雅 / 书音M 外的真实源未逐源复跑跨会话命中；
`content-length` 缺失时只显示「下载中」，不伪造进度。

