---

## 第十一批（`#372`~`#374`，2026-10-09 晚）：TLS AIA 补全 · hub 超时闸 · 嗅探播放融合

### 缘起（用户 Add 三项）

1. 「NETWORK@request · TLS 证书已过期（站点证书问题）（站点证书链不完整…属站点侧问题）」⇒ **加缺失证书自动补全**（`#372`）；
2. 「RSS 源点击长时间不加载后，原本正常的源也显示服务离线，只能手动重启」⇒ 慢源卡死 `/api/run`（`#373`）；
3. 「茶杯狐狸点目录未打开播放器；多链接 RSS 嗅探还是单播放器无选集；嗅探统一用影视源播放器界面（选集/上一集/下一集/刷新）」⇒ `#374`。

### 改动明细

- **`#372` core/src/net/tls-aia.ts（新）**：`CHAIN_INCOMPLETE_TLS_CODES` 五码族（排除过期/ALTNAME）；`tls.connect({rejectUnauthorized:false, servername})` 取全链（fingerprint 去重）；AIA `CA Issuers - URI` 下载 DER → PEM；per-host undici `Agent({connect:{ca}})` 缓存（过期重建/64 上限/inflight 去重）。`net/index.ts`：`fetchOnce` 拆 `fetchOnceInner(url,opts,signal,aiaAgent?)`，catch 链不完整码 ⇒ `aiaAgentFor` ⇒ 重试一次；`netStats.aiaRetries`。依赖 +`undici@^6.28.1`（core 首个运行时依赖）。
- **`#373` facade/src/hub.ts**：`run()` `Promise.race` 120s 总超时（`HubOptions.runTimeoutMs`）；超时 `EngineError('NETWORK','request',{runTimeout:true,...})`，底层任务不取消。
- **`#374①` engine/src/engine.ts `followPlayPage`**：候选即直链（MEDIA_EXT_RE / m3u8）⇒ `toMedia(u,u)` 直取，不抓 HTML。测试 +3。
- **`#374②` apps/web ReaderOverlay.vue `openSniffPlayer`**：`canSession = !webDoc && 目录有非卷章` ⇒ `openPlayerAt`（content 会话：选集/上下集/刷新）；否则 openDirect。
- **`#374③` core 拆叶子 + 前端 NAV 嗅探**：`net/url-resolve.ts`（新，零依赖）← `net/index.ts` re-export；`media-extract` import 改叶子；core exports 加 `"./media-extract"`；前端 `import { mediaFromRaw } from '@yuedu/core/media-extract'`；新 `navSniffMedia`（`navIdx>0`）+ `sniffUrl = navSniffMedia ?? chapter.media`；openSniffPlayer NAV 命中 ⇒ openDirect。
- **附带 1 空 URL 守卫**：`selector/js.ts renderOrFetch` 入口 + `sandbox/worker-pool.ts` WORKER_SRC（webView/startBrowserAwait）——空 `url_next` 不再白等渲染（茶杯狐狸 content 36s→**1.1s**）。⚠️ WORKER_SRC 模板串注释禁反引号（#308 铁律，本轮再犯一次：esbuild "3" 整套崩）。
- **附带 2 TDZ 回归修**：探针发现点卡片后阅读浮层**静默消失**（`.se-mask` 不在 DOM、store open=true）⇒ console `ReferenceError: Cannot access 'Rt' before initialization` ⇒ bundle 解剖定位 getter 链 `sniffUrl→navSniffMedia→navIdx`；`watch(sniffUrl)` 建立即求值（**非 immediate 也拿 oldValue**），声明序 `sniffUrl(630) < navSniffMedia(643) < navIdx(1025)` ⇒ TDZ。修：嗅探区块整体移到 NAV 区块（947~）之后 + 块内 navSniffMedia 提前 + 位置纪律注释。**SSR 小实验测不出此坑（SSR 跳过 watch）**——记 memory。

### 验证

- 单测：core **577**（tls-aia +4）· engine-legado **230**（follow-play 10/10）· facade **74** · engine-rss 84 · web **367**（TDZ 修后回归）—— **0 fail**。
- typecheck：core / engine-legado / facade / web **0**（#264 口径：写明包名）。
- 产物：`server-bundle.mjs` 18.1MB（grep `aiaAgentFor`/`runTimeoutMs`/`CA Issuers - URI` 命中）；web dist 重打 ×2（TDZ 修后 `index-C_yv3coB.js`，旧 dist 移 `/f/.tmp-dist-old-374`、`/f/.tmp-dist-old-374b`）。
- 3414 冒烟：首页 200 新 hash · engines 200 · 茶杯狐狸 search 0.94s/detail 1.05s/content **1.1s** · 麻豆传媒AI search 60 条/detail 1 章（chapterUrl=m3u8 代理直链）/content 下发 m3u8 media · `/api/diag` 见 `aiaRetries`。
- **UI 探针 probe-374.cjs ALL PASS**：A0 pinia 对位（`.buckets.legado`，第 0 张恒 `kind:'book'`，video 卡片走 vod 浮层无 `.rd-head`）· A5 嗅探条展开 · **A7 mode=content · A8 选集(40) · A9 上一集/下一集** · A10 关播放器回阅读 · C2/C3 webDoc 回归。踩坑：hover 浮出「▶阅读」cover-btn 不挡中心点击（elementFromPoint=IMG）。

### 待验（不阻塞交付）

- `#372` 真实链不完整站点（51acgs 站点状态未知）；`#373` 120s 真触发；`#374③` 苹果MCS（用户数据区源）多选集真源场景。

### 环境

- undici 安装踩 pnpm symlink：清 4 个状态文件（`.pnpm-workspace-state-v1.json`/`.modules.yaml`/`.package-map.json`/`.pnpm/lock.yaml`）→ `pnpm install --offline --ignore-scripts` EXIT=0（499 包）。沉淀进 pnpm-symlink-doctor 技能口径。

**回主线：`#212`。**
