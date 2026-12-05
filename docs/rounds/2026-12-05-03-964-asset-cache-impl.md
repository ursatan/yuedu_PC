# 2026-12-05-03 · `#964`~`#968` 资源资产缓存落地（P1→P2→P3 全量）

> 用户：做 `#964`，按 P1 → P2 → P3 推进。

## P1 `#964` 资产缓存（核心）

**新模块** `packages/core/src/assets/store.ts`（`AssetStore`）：

| 能力 | 实现 |
|---|---|
| manifest | `data/assets/manifest.json`，原子写（tmp + rename），坏文件视为空索引（不误删） |
| 条目 | `kind/path/url/sha256/size/fetchedAt/lastUsedAt/etag/state/failCount/lastError` |
| TTL | 默认 7 天；`0` = 永久；`needsRefresh()` 只判「超期或 broken」 |
| SWR | `refresh(key, fetcher)`：成功 `updated`；失败但旧值可解析 ⇒ `kept`（标 `stale`）；旧值没了 ⇒ `broken` |
| 并发 | 同 key 单飞去重（`inflight` Promise map） |
| 容量 | `evict()` 按 `lastUsedAt` LRU；`guard`/`payload` 永不自动淘汰 |
| 清理 | `clean(scope)`：`all` / `stale` / `kind`，返回删除数与释放字节 |

**jar-store 接入**：
- 命中缓存且未过期 ⇒ 直接返回（**不再每次打网络**）；
- 超过 TTL ⇒ 先返回旧 jar（`stale:true`）并在后台重拉；成功原子替换、失败留旧、旧坏下一个强制重拉；
- 首次下载成功即登记 manifest；老缓存（`#964` 之前）首次命中时补登记，避免上线即全量重拉。

**guard 产物**：命中 `packs.json` 时登记为 `guard` 资产（面板可见、清理受保护）。

**TTL 落盘**：`data/assets/config.json`，服务端与 jar 运行时共用**同一个 `AssetStore` 实例**（避免并发写坏 manifest）。

## P2 `#965` 设置页「资源缓存」

- API：`GET /api/assets/stats`（条数/字节/stale/broken/按类型/远程 js 镜像占用）、
  `POST /api/assets/clean`、`GET|POST /api/assets/config`（只接受 3/7/30/0）；
- 设置新增分区「资源缓存」：占用摘要、过期与损坏计数、TTL 四档下拉、清理过期 / 全部清理 / 刷新统计。
- 3405 实测：`stats → {count:0, bytes:0, ttlDays:7, jslibMirror:{count:293, bytes:1.6MB}}`；
  `POST config {ttlDays:3}` 生效；`ttlDays:5` 被 400 拒绝。

## P3 `#966` 日志降噪

- `[cookie] 未注入：ext 不是 JSON…` ⇒ 同源只提示一次（原来每次调用都刷）；
- `[guard-dex] ARM 包命中已脱壳产物` ⇒ 同 jar 只提示一次；
- JVM `-Xverify:none/-noverify were deprecated` ⇒ 过滤（**保留 `-noverify`**，脱壳 jar 需要它）。

## P3 `#967` 代理韧性（**不改**用户 2026-11-05 定的 10s 图片预算）

| 机制 | 参数 |
|---|---|
| URL 负缓存 | 同 URL 失败后 15 分钟内直接失败 |
| 主机短断路 | 同 host 60s 内失败 ≥3 次 ⇒ 短路 5 分钟 |
| 解除 | 上游任一成功即清该 host 计数与该 URL 记录 |

效果：`ffzy888 / txs12 / cos.hxx2023` 这类整站图床不可用时，不再「每张图各等 10s」。

## P3 `#968` URL 守卫

`guardProxyUrl()` 在请求前拦截：空/非 http/多段 `://`/主机名不像域名。
实测：`https://www.sudugu.orghttp://…` ⇒ **400**「URL 非法：URL 里出现 2 处 "://"（源规则把两段地址拼在一起了）」，
并且只打一条中文告警，不再发一次必然失败的请求。

## 门禁

| 项 | 结果 |
|---|---|
| `pnpm -r typecheck` | 0 错误 |
| `core` 用例 | **1406/1406**（新增 `assets/store.test.ts` 8 条） |
| `server` 用例 | **474/474**（新增 `proxy-guard.test.ts` 6 条） |
| `sidecar-jvm` 用例 | 16/16 |
| 3405 实测 | stats / config / 非法 TTL / 坏链拦截 全部符合预期 |

## 遗留 / 已知边界

- **远程 js 镜像**暂不写入 manifest（`core` 侧写文件时没有 store 实例），面板只做目录统计；
  下一步可选：由服务端在启动/定时任务里扫 `jslib-mirror` 补登记，或把 store 注入 core 的 js 层。
- **`-noverify`** 保留 ⇒ 那条 deprecated 警告用日志过滤解决；若将来 JDK 移除该选项，再评估去掉。
- LRU 上限默认 512MB，尚未在真实大库上跑过淘汰（当前资产量级远小于上限）。
