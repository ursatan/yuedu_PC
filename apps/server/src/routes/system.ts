/**
 * 运维 / 诊断 / 资源缓存 / 浏览器开关路由簇（批4 C4-7：从 `app.ts` **原样搬移**）。
 *
 * 覆盖：
 *  · `/api/assets/*`（`#965` 资源缓存的 GET stats / clean / TTL config）
 *  · `/api/diag`（网络护栏 / 阻塞 / 内存 / L1 / DOM 解析 / KV 写队列 / 冻结探针的**只读**现场）
 *  · `/api/shelf/resolve-url` `#625`（粘贴 URL ⇒ 源识别，纯本地判定）
 *  · `/api/shelf-update*`（`#210` 更新书架调度器状态 / 配置 / 立即跑一轮）
 *  · `/api/system/*`（errors / identity / shutdown / flush / restart）
 *  · `/api/browser/context`（`#515`）
 *  · `/api/cache/*`（`#816` B5 六类缓存治理）
 *
 * 搬移纪律（与 C4-1/C4-2 同）：
 *  · **逐字搬移**，判据、状态码、文案、注释全部保留；
 *  · 重启 / 停止两个端点的**进程语义不动**：`spawn(process.execPath, process.execArgv + argv[1]…)`
 *    + `detached` + 日志重定向、`YUEDU_MANAGED_BY_SHELL` / `YUEDU_RESTART_BY_SHELL` / 退出码 42
 *    三档分支、`waitForSelf` 探活失败后**恢复监听**的兜底，一行不改；
 *  · PID 文件：`clearPidFile()` 仍由 `app.ts` 持有并注入（删 PID 与 `app.close()` 的顺序是探针实证），
 *    本文件只调用；
 *  · 本簇的路由**不是连续一段**：`/api/browser/context` 与 `/api/cache/*` 原本在音频簇之后，
 *    所以这里给两个注册函数，调用点各自留在原来的位置 —— `printRoutes()` 的顺序必须逐字不变。
 */
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { getHeapStatistics } from 'node:v8';
import type { FastifyInstance } from 'fastify';
import type { EngineHub } from '@yuedu/facade';
import {
  ASSET_TTL_DAYS, resetCoverLanePeak, resetL1Stats, resetNetStats,
  netGuardConfig, netEnvFacts, listJsMirrorHints, trafficSnapshot, blockCounters, formatBlocks,
  l1StatsSnapshot, domBackendStatus, parseHtmlStats, concurrentRateSnapshot, freezeProbeReport,
  resolveSourceByUrls, coverLaneSnapshot, netStats,
  type UrlSourceCandidate,
} from '@yuedu/core';
import type { AssetCleanResponse, AssetStats } from '@yuedu/core/contract';
import type { AssetStore, SourceDb, createFileKeyValueStore } from '@yuedu/core';
import { coverLane } from '../cover-lane';
import { browserContextEnabled, setBrowserContextMode } from '../browser-session';
import { recentCrashes, listCrashLogs } from '../crash-log';
import { SERVER_CACHE_CATEGORIES } from '../cache-store';
import type { ServerCacheCategory, createCacheStore } from '../cache-store';
import type { SourceDbLayer } from '../source-db';
import type { ShelfUpdater } from '../shelf-updater';
import type { BatchRunner } from '../batch-runner';
import type { createForegroundGate } from '../foreground-gate';

export interface SystemRoutesDeps {
  dataDir: string;
  port: number;
  hub: EngineHub;
  kvStore: ReturnType<typeof createFileKeyValueStore>;
  assetStore: AssetStore;
  assetConfigFile(): string;
  readAssetTtlDays(): number;
  sourceDbFile: string;
  sourceDbOpen: ReturnType<typeof SourceDb.open>;
  sourceLayer: SourceDbLayer;
  batchRunner: BatchRunner;
  crashLogDir: string;
  shelfUpdater: ShelfUpdater;
  foregroundGate: ReturnType<typeof createForegroundGate>;
  clearPidFile(): void;
  cacheStore: ReturnType<typeof createCacheStore>;
  readBrowserCfg(): { context?: boolean };
  writeBrowserCfg(patch: { context?: boolean }): void;
}

export interface SystemRoutesHandle {
  /** `/api/assets/* · /api/diag · /api/shelf* · /api/system/*`（原注册位置） */
  registerSystem(): void;
  /** `/api/browser/context` · `/api/cache/*`（原注册位置：音频簇之后、站点定制之前） */
  registerBrowserCache(): void;
}

export function createSystemRoutes(app: FastifyInstance, deps: SystemRoutesDeps): SystemRoutesHandle {
const {
  dataDir: DATA_DIR, port: PORT, hub, kvStore, assetStore, assetConfigFile, readAssetTtlDays,
  sourceDbFile: SOURCE_DB_FILE, sourceDbOpen, sourceLayer, batchRunner, crashLogDir: CRASH_LOG_DIR,
  shelfUpdater, foregroundGate, clearPidFile, cacheStore, readBrowserCfg, writeBrowserCfg,
} = deps;

function registerSystem(): void {
/**
 * 网络护栏 / 阻塞点 诊断（2026-09-21，缺陷类T）。
 *
 * 为什么要它：用户报告「跑基线时占满带宽 → 同局域网其它设备断网」，而**真正的请求发生在服务端进程**，
 * 从外面看不到「同时在飞多少、跑了多少字节、有没有被截断、事件循环被谁阻塞」。
 * 这个端点把四个量直接暴露出来：
 *   · `guard`   —— 当前生效的并发/带宽/体积上限（对照 env 是否生效）
 *   · `net`     —— 累计请求数、**峰值在飞**、累计字节、被截断次数、限速累计等待时间
 *   · `blocks`  —— 事件循环阻塞计数器（`java.ajax` L1 同步 curl / Chromium spawnSync / Thread.sleep…）
 *   · `blocksText` —— 同一份数据的人读格式
 * 用法：`curl -s localhost:3000/api/diag | python -m json.tool`；
 * `?reset=1` 清零计数器（配合「跑前清零 → 跑后读」得到单次基线窗口的真实占用）。
 */
/**
 * 进程堆**峰值**（每 500ms 采一次；`/api/diag?reset=1` 清零）。
 *
 * 为什么需要：跑批时只读「当前 heapUsed」会漏掉瞬时峰值 —— 而 OOM 恰恰是**峰值**触顶。
 * 2026-09-23 跑全量基线时服务端两次 OOM（堆 4050MB/上限 4144MB），
 * 有了这个读数就能回答「这批源跑下来堆最多顶到多少」。
 */
let memPeakHeapMB = 0;
setInterval(() => {
  const u = Math.round(process.memoryUsage().heapUsed / 1048576);
  if (u > memPeakHeapMB) memPeakHeapMB = u;
}, 500).unref();

/**
 * `#965` **资源缓存**（`#964` 的对外面板）：
 *  · `GET  /api/assets/stats`  条数/占用/stale/broken/按类型 + 远程 js 镜像占用 + TTL
 *  · `POST /api/assets/clean`  `{scope:'all'|'stale'|'kind', kind?}`（guard/payload 永不自动删）
 *  · `GET  /api/assets/config` / `POST {ttlDays:3|7|30|0}`
 */
app.get('/api/assets/stats', async () => {
  const base = assetStore.stats();
  // 远程 js 镜像不走 manifest（core 侧写入），这里按目录统计给个总览
  let jsCount = 0;
  let jsBytes = 0;
  try {
    const dir = path.join(DATA_DIR, 'jslib-mirror');
    const walk = (d: string): void => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p2 = path.join(d, e.name);
        if (e.isDirectory()) walk(p2);
        else {
          jsCount += 1;
          jsBytes += fs.statSync(p2).size;
        }
      }
    };
    walk(dir);
  } catch {
    /* 目录不存在 ⇒ 视为 0 */
  }
  return { ...base, jslibMirror: { count: jsCount, bytes: jsBytes }, manifest: assetStore.manifestPath() } satisfies AssetStats;
});

app.post<{ Body: { scope?: 'all' | 'stale' | 'kind'; kind?: string } }>('/api/assets/clean', async (req) => {
  const scope = req.body?.scope === 'all' ? 'all' : req.body?.scope === 'kind' ? 'kind' : 'stale';
  const kind = req.body?.kind as Parameters<typeof assetStore.clean>[1];
  const r = assetStore.clean(scope, kind);
  console.log(`[assets] 清理 scope=${scope}${kind ? ` kind=${kind}` : ''} ⇒ 删除 ${r.removed} 项 / ${(r.bytes / 1048576).toFixed(1)}MB`);
  return { ok: true, ...r } satisfies AssetCleanResponse;
});

app.get('/api/assets/config', async () => ({ ttlDays: readAssetTtlDays(), options: ASSET_TTL_DAYS }));

app.post<{ Body: { ttlDays?: number } }>('/api/assets/config', async (req, reply) => {
  const n = Number(req.body?.ttlDays);
  if (!(ASSET_TTL_DAYS as readonly number[]).includes(n)) {
    return reply.code(400).send({ error: 'ttlDays 只接受 3 / 7 / 30 / 0（0=永久）' });
  }
  try {
    fs.mkdirSync(path.dirname(assetConfigFile()), { recursive: true });
    fs.writeFileSync(assetConfigFile(), JSON.stringify({ ttlDays: n }, null, 1));
    assetStore.setTtlDays(n);
    console.log(`[assets] TTL 改为 ${n === 0 ? '永久' : `${n} 天`}`);
    return { ok: true, ttlDays: n };
  } catch (e) {
    return reply.code(500).send({ error: `写入失败：${e instanceof Error ? e.message : String(e)}` });
  }
});

app.get('/api/diag', async (req) => {
  const reset = (req.query as { reset?: string } | undefined)?.reset;
  if (reset === '1') {
    resetNetStats();
    resetL1Stats();
    resetCoverLanePeak();
    coverLane().resetStats();
    memPeakHeapMB = 0;
    foregroundGate.resetCounters();
  }
  const m = process.memoryUsage();
  const mb = (n: number) => Math.round(n / 1048576);
  return {
    guard: netGuardConfig(),
    /**
     * `#651` **这个进程到底在读什么** —— 源库文件 + 条数 + 回收站。
     *
     * 旧版这里报「书源目录 / 是否落在测试夹具（501 个数字 id）」，那是「1 源 1 文件」时代的判据。
     * 现在唯一存储是 SQLite、目录已删，再报目录只会误导 —— 用户实测仍在源管理页看到
     * 「当前服务加载的是⚠️测试夹具源」的红字告警，而实际 746 个源就是从库里读的。
     */
    paths: {
      sourceDb: SOURCE_DB_FILE,
      // 注意：SourceStore#size 是**方法**（`size(): number`），不是 Map 的 size 属性。
      // 写成 `hub.sources.size` 会序列化出一个函数（JSON 里被丢掉）⇒ 前端拿到 undefined。
      sourceCount: hub.sources.size(),
      trashCount: sourceLayer.removedIds().length,
      dataDir: DATA_DIR,
      /**
       * `#757` E 源库连接级 PRAGMA：`journal_mode` 应为 `wal`、`synchronous` 应为 `1`(NORMAL)。
       * 若 `synchronous` 显示 `2`(FULL) ⇒ 单行源开关/编辑又会回到每次提交 fsync（实测 p50 17ms）。
       */
      sourceDbPragma: {
        journalMode: sourceDbOpen.db.pragma('journal_mode'),
        synchronous: sourceDbOpen.db.pragma('synchronous'),
      },
      ...(sourceDbOpen.warnings.length ? { warning: sourceDbOpen.warnings.join('；') } : {}),
    },
    // 进程内存（2026-09-23 加）：定位「跑全量基线到一半 OOM」这类问题。
    // heapUsedMB 贴近 heapLimitMB = 堆触顶前兆；externalMB 是 Buffer / jsdom 之类堆外持有；
    // rssMB 含 worker 线程之外的一切。用法：跑批期间每 30s 采一次，看它随源数是否线性增长。
    mem: {
      heapUsedMB: mb(m.heapUsed),
      heapTotalMB: mb(m.heapTotal),
      heapLimitMB: mb(getHeapStatistics().heap_size_limit),
      externalMB: mb(m.external),
      rssMB: mb(m.rss),
      peakHeapUsedMB: memPeakHeapMB,
      uptimeSec: Math.round(process.uptime()),
    },
    // 本机网络环境事实：**有代理 env 但 Node 的 fetch 不读它**（`proxyMismatch`）——
    // post8 归因时正是这里最容易误判（curl 通 ≠ 引擎通），所以显式暴露。
    env: netEnvFacts(),
    /**
     * `#732` 外链脚本（jsLib / loginUrl / sortUrl）**连续失败到阈值** ⇒ 一条「请手动下载」提示。
     * 每个 URL 只提示一次（core 用 `.hints.json` 跨进程记标记）；设置页「外链脚本」条目原样渲染。
     * **不是** `java.toast` 那条通道（那条给源脚本用）。
     */
    jslibHints: listJsMirrorHints(),
    net: { ...netStats },
    /**
     * `#200` 流量护栏快照（域名/任务/全局三层 + 熔断）：
     * 看 `global.inFlight`（全局在飞）、`domains[]`（各域名在飞与上限）、`breakers`（熔断数）、
     * `warnings`（**占用 ≥80% 的告警**，参考设置要求）。
     */
    traffic: trafficSnapshot(),
    /**
     * `#1009` **封面通道现场**：`inFlight/limit`（全局封面槽位）、`perHostLimit`、
     * `queued/fastFails`（排队超时快速失败数）、`hosts`（各图床占用）。
     * 判据：封面洪峰时这里应有数，而 `traffic.global.inFlight` 不应被封面推高。
     */
    coverLane: { ...coverLaneSnapshot(), scheduler: coverLane().stats() },
    /**
     * `#756` C **交互优先级现场**：前台请求在飞数（`busy/peak`）与图片解密让路情况
     * （`decode.queue/peakQueue`、`runs`、`deferred`、`deferredMs`）。
     * `deferred > 0` = 有解密因交互请求在飞被推迟；空闲时这些值全为 0。
     */
    priority: foregroundGate.snapshot(),
    blocks: blockCounters(),
    blocksText: formatBlocks(),
    /**
     * `#749` D2：L1 求值路由数据。
     *   · `routed`   —— worker / L1 各多少段（默认关时 worker 只含本来就下放的段）
     *   · `eligible` —— 命中「纯 HTTP + 文本」判据的段数（与 routed.worker 的差 = 判据漏放）
     *   · `drops`    —— `l1w-drop` 具体丢了哪些绑定、各多少次
     *   · `reasons`  —— 回落 L1 的**原因分布**（开关没开 / java 桥 / document / DOM 绑定 / 不可克隆）
     *   · `timeout`  —— 单段硬超时 `L1_TIMEOUT` 的次数与最大值
     *   · `curl`     —— `curl` 兜底实际启用 / 被默认策略拦下的次数与原因
     * 用法：跑批前 `?reset=1`，跑完对比 `l1.reasons` 与 `blocks.l1-timeout`。
     */
    l1: l1StatsSnapshot(),
    // `#754` DOM 后端（常驻 worker）状态：预热个数 / 已预热 / 已回收 / 活跃槽位
    dom: domBackendStatus(),
    // `#773` jsdom 解析累计量：`maxMs / maxLen` 直接给「最慢那次解析的是多大的 HTML」，
    // 配合 `[stall]` 的 `freeze open=dom:parse` 就能判断「解析本身慢」还是「主线程没被调度」。
    parse: { ...parseHtmlStats },
    // `#321` 源级限频：键 = 源 id，值 = {窗口内已放行 frequency, 窗口起点距今 ageMs, 规格 spec}。
    // 空对象 = 还没有任何设了 concurrentRate 的源发过请求（限频器不主动产生记录）。
    concurrentRate: concurrentRateSnapshot(),
    /**
     * `#757` E **KV 写队列现场**：`kv.json`（源变量 / 源缓存 / 登录信息）落盘是否还压在主线程。
     * `queued/flushed/coalesced/errors` 是累计计数（`?reset=1` 不清，便于跨窗口观察）；
     * `inFlight/pending` = 此刻是否有快照在飞 / 有未落盘数据。
     * 判据：`writer:on` + `inFlight:0 + pending:0` ⇒ 空闲；`errors` 持续增长说明写线程在回落。
     */
    kv: kvStore.stats(),
    /**
     * `#771` **冻结探针现场**（默认关，`YUEDU_FREEZE_PROBE=1` 才开）。
     * `enabled=false` 时 `marks` 为空 —— 排查停摆时先确认它开着，再对照 `[stall]` 行的
     * `freeze=` 段（哪个同步段开着没退出）与 `main/proc` 的 CPU 差值（到底有没有在跑）。
     */
    freeze: freezeProbeReport(),
  };
});

/* ============================================================================
 * `#625` URL → 书源识别（粘贴一只书籍链接 ⇒ 自动选出该用哪个源）
 * ========================================================================== */

/**
 * 把 registry 里的源投影成识别候选集（上游 `hasBookUrlPattern` 查询的等价物：
 * 只取「启用」的源，带 `bookUrlPattern` / `customOrder`，其它字段不参与判定）。
 *
 * ⚠️ 只走 `hub.listSources()` + `raw`，**不进任何单源引擎**（识别必须是纯本地判定，
 * 不发请求、不求值规则）——上游同样是纯 DAO 查询 + 正则。
 */
function urlMatchCandidates(kind?: string): UrlSourceCandidate[] {
  // `kind` 只用来限定「书源」（`bookUrlPattern` 是 bookSource 字段，RSS/影视源没有）。
  // 上游书架只认书源；这里默认也只看书源，只有显式传 kind 才放开。
  const list = hub.listSources({ enabled: true, ...(kind ? { kind } : {}) });
  return list.map((s) => {
    const raw = (s.raw ?? {}) as Record<string, unknown>;
    const pat = raw['bookUrlPattern'];
    const order = raw['customOrder'];
    return {
      id: s.id,
      url: typeof raw['bookSourceUrl'] === 'string' ? (raw['bookSourceUrl'] as string) : '',
      name: s.name,
      // `#625` 语料里还有源把 pattern 写成 `ruleBookUrlPattern` 旧键（legacy 迁移前）；
      // 这里两键都读，避免「老源识别不到、新源能识别」的诡异二分。
      bookUrlPattern:
        typeof pat === 'string' ? pat : typeof raw['ruleBookUrlPattern'] === 'string' ? (raw['ruleBookUrlPattern'] as string) : undefined,
      order: typeof order === 'number' ? order : undefined,
      enabled: s.state?.enabled !== false,
    } satisfies UrlSourceCandidate;
  });
}

/**
 * `POST /api/shelf/resolve-url` —— 粘贴 URL ⇒ 返回命中源 + 归一化 bookUrl。
 *
 * Body: `{ url: string }`（多行 / 数组都吃；上游 `bookUrls.split("\n")`）
 * 返回: `{ ok, items: [{ url, match?: { sourceId, sourceName, sourceUrl, kind, by, bookUrl, steps } }] }`
 *
 * 语义完全由 core 的 `resolveSourceByUrls` 决定（三级链，见 `source-match.ts` 头注）；
 * 端点不加任何额外判定 —— 这样「界面说命中谁」与「引擎实际用谁」不可能不一致。
 */
app.post<{ Body: { url?: string | string[]; kind?: string } }>('/api/shelf/resolve-url', async (req, reply) => {
  const raw = req.body?.url;
  const input = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw : '';
  const lines = (Array.isArray(input) ? input : String(input).split('\n'))
    .map((s) => String(s ?? '').trim())
    .filter(Boolean);
  if (!lines.length) return reply.code(400).send({ error: 'URL_REQUIRED' });
  const candidates = urlMatchCandidates(req.body?.kind);
  const items = resolveSourceByUrls(lines, candidates).map((r) => ({
    url: r.url,
    match: r.match
      ? {
          sourceId: r.match.source.id,
          sourceName: r.match.source.name ?? '',
          sourceUrl: r.match.source.url,
          kind: hub.sources.get(r.match.source.id)?.kind ?? 'legado',
          by: r.match.by,
          bookUrl: r.match.bookUrl,
          steps: r.match.steps,
        }
      : undefined,
  }));
  return { ok: true, total: items.length, hit: items.filter((i) => i.match).length, candidates: candidates.length, items };
});

/* ============================================================================
 * `#210` 运维端点：更新书架（调度器在上面） + 崩溃日志
 * ========================================================================== */

/** 书架更新状态（界面「运维」分区 5s 轮询这个） */
app.get('/api/shelf-update', async () => shelfUpdater.status());

app.post<{ Body: { enabled?: boolean; intervalMin?: number } }>('/api/shelf-update/config', async (req, reply) => {
  const { enabled, intervalMin } = req.body ?? {};
  if (enabled !== undefined && typeof enabled !== 'boolean') {
    return reply.code(400).send({ error: 'BAD_BODY', detail: 'enabled 需要 boolean' });
  }
  if (intervalMin !== undefined && (!Number.isFinite(Number(intervalMin)) || Number(intervalMin) <= 0)) {
    return reply.code(400).send({ error: 'BAD_BODY', detail: 'intervalMin 需要 >0 的数字' });
  }
  const r = shelfUpdater.setConfig({
    ...(enabled === undefined ? {} : { enabled }),
    ...(intervalMin === undefined ? {} : { intervalMin: Number(intervalMin) }),
  });
  return { ok: true, ...r, status: shelfUpdater.status() };
});

/** 手动「立即更新书架」。已有一轮在跑时返回 409（前端提示「正在跑」而不是静默丢请求）。 */
app.post('/api/shelf-update/run', async (_req, reply) => {
  const started = await shelfUpdater.runPass('manual');
  if (!started) return reply.code(409).send({ error: 'ALREADY_RUNNING', status: shelfUpdater.status() });
  return { ok: true, status: shelfUpdater.status() };
});

/** 最近崩溃/大错（内存 ring，跨重启要看 data/logs/crash-*.log） */
app.get('/api/system/errors', async () => ({
  recent: recentCrashes(20),
  logDir: CRASH_LOG_DIR,
  files: listCrashLogs(CRASH_LOG_DIR),
}));

/**
 * **运行形态与实例身份**（只读）。
 *
 * 端口只能证明「有东西在听」，不能证明「这是同一套悦读、同一份数据」。
 * 桌面端与 `start-server.bat` 都拿它做复用/互斥判定：
 *   · `mode=desktop`：由 Electron 外壳托管（`YUEDU_MANAGED_BY_SHELL=1`）；
 *   · `mode=standalone`：裸 node（`start-server.bat` / 手动启动）。
 * `instanceId` 取数据目录的短哈希 —— 两端界面同时显示它，用户可直接比对是否同一套。
 */
const SERVER_MODE = process.env.YUEDU_MANAGED_BY_SHELL === '1' ? 'desktop' : 'standalone';
const SERVER_INSTANCE_ID = createHash('sha1').update(path.resolve(DATA_DIR)).digest('hex').slice(0, 8);
const SERVER_STARTED_AT = new Date().toISOString();

/**
 * 探测「另一套默认端口」上的身份（只读、best-effort）。
 *
 * 只用于界面上的「两端是否共用同一数据目录」提示；握手/互斥判定**不依赖**它
 * （那两条路径必须只看本进程自己的身份）。结果缓存 10s，避免每次开页面都扫端口。
 */
let peerIdentityCacheAt = 0;
let peerIdentityCache: unknown = null;
const PEER_IDENTITY_TTL_MS = 10_000;
async function probePeerIdentity(): Promise<unknown> {
  const peerPort = PORT === 3000 ? 3100 : (PORT === 3100 ? 3000 : null);
  if (!peerPort) return null;
  const now = Date.now();
  if (now - peerIdentityCacheAt < PEER_IDENTITY_TTL_MS) return peerIdentityCache;
  peerIdentityCacheAt = now;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 600);
  try {
    const r = await fetch(`http://127.0.0.1:${peerPort}/api/system/identity`, { signal: ac.signal });
    peerIdentityCache = r.ok ? await r.json() : null;
  } catch {
    peerIdentityCache = null;
  } finally {
    clearTimeout(timer);
  }
  return peerIdentityCache;
}

app.get<{ Querystring: { peer?: string } }>('/api/system/identity', async (req) => {
  const payload = {
    app: 'yuedu',
    mode: SERVER_MODE,
    instanceId: SERVER_INSTANCE_ID,
    pid: process.pid,
    port: PORT,
    dataDir: path.resolve(DATA_DIR),
    sourceDb: SOURCE_DB_FILE,
    startedAt: SERVER_STARTED_AT,
  };
  // `?peer=1` 才扫另一套默认端口；握手路径保持零副作用、低延迟
  return String(req.query?.peer ?? '') === '1'
    ? { ...payload, peer: await probePeerIdentity() }
    : payload;
});

/**
 * `#246` **「请重启我」的退出码**。
 *
 * `start-server.bat` 在循环里跑 node，并用 `if errorlevel 42` 判断「这次退出是用户点了重启」
 * ⇒ 于是重启在**同一个控制台窗口**里发生（而不是服务端 detached 拉一个无窗口的孤儿）。
 * 选 42 而不是 0/1：0 是正常退出、1 是启动失败，都不该触发重启。
 */
const RESTART_EXIT_CODE = 42;

/**
 * **`#242` 停止服务**（侧栏底部「停止」按钮，与「重启」成对）。
 *
 * ## 为什么必须有这个端点
 * `#225` 的重启端点用 `detached: true` 拉起新进程（否则它会随父进程一起没）。
 * 代价是**新进程没有控制台** ⇒ 用户「关掉 cmd 窗口」这个动作**杀不掉它**
 * （2026-10-03 实测：占用 3000 的 PID 23304 其 PPID 12816 已 GONE，典型的孤儿）。
 * 于是用户重开 bat 被挡，而页面上又还显示在线 —— 只能去任务管理器手工找。
 * 这个端点让「停掉它」变成界面上一个按钮。
 *
 * ## 兜底：`managed`（Electron 外壳托管）时**不停**
 * 外壳有看门狗（server 退出 3s 后自动拉起）⇒ 单纯 exit 只会原地复活。
 * 这种情况下返回 `mode: 'shell'` 并明确告诉用户「桌面外壳会自动拉起，请退出桌面程序」。
 */
app.post('/api/system/shutdown', async (_req, reply) => {
  const managed = process.env.YUEDU_MANAGED_BY_SHELL === '1';
  if (managed) {
    reply.send({
      ok: false,
      mode: 'shell',
      message: '服务由桌面外壳托管，退出后会被自动拉起 —— 请直接退出桌面程序（它会一并带走服务）',
    });
    return;
  }
  // 先回响应再退出，否则浏览器只看到「连接被重置」，分不清是停成功还是崩了
  reply.send({ ok: true, mode: 'exit', pid: process.pid });
  setTimeout(() => {
    // ★ 顺序要紧：**先清 PID 文件，再 `app.close()`**（探针实测踩出来的）。
    //   `app.close()` 要等所有连接关掉，而**本端点自己那条 keep-alive 连接还没断**
    //   ⇒ 它可能长时间挂着，于是排在后面的 `clearPidFile()` 永远等不到执行，
    //   留下一个指向已死进程的 PID 文件（下次 `start-server.bat` 会拿它当「占用者」判断依据）。
    clearPidFile();
    void (async () => {
      // `#746` 批处理子进程随服务一起停（子进程侧也有 `disconnect` 兜底，这里是显式路径）
      try {
        await batchRunner.stop();
      } catch {
        /* 关停失败不影响退出 */
      }
      try {
        await app.close();
      } catch (e) {
        console.warn('[shutdown] 关闭监听出错（不影响退出）：', e instanceof Error ? e.message : String(e));
      }
      process.exit(0);
    })();
  }, 150);
});

/**
 * `#757` E **显式落盘端点**（桌面外壳关闭前调用）。
 *
 * ## 为什么需要
 * Windows 下 `child.kill()` 等价于 `TerminateProcess` ⇒ 服务端的 `process.on('exit'/'SIGTERM')`
 * **不会执行**，`kv.json` 里 300ms 防抖窗口内/写线程在飞的最后一次源变量、登录信息、章节缓存
 * 只能靠这条 RPC 先 flush。桌面端在 `before-quit` 里等它响应之后再杀服务进程。
 */
app.post('/api/system/flush', async (_req, reply) => {
  try {
    await kvStore.flush();
    reply.send({ ok: true, kv: kvStore.stats() });
  } catch (e) {
    reply.code(500).send({ ok: false, message: e instanceof Error ? e.message : String(e), kv: kvStore.stats() });
  }
});

/**
 * **`#225` 重启服务**（侧栏底部「重启」按钮）。
 *
 * ⚠️ 两种运行形态必须分开处理，否则会**起两份服务抢同一个端口**：
 *  ① **Electron 外壳托管**（`YUEDU_MANAGED_BY_SHELL=1`，由 `apps/desktop/main.js` 注入）：
 *     外壳有看门狗（server 退出 3s 后自动拉起）⇒ 这里**只退出**，让外壳去拉；
 *  ② **裸 node**（`start-server.bat` 直跑 bundle）：没有看门狗 ⇒ 自己拉一个新进程再退出。
 *
 * 为什么前端要这个：改完前端要 rebuild + 重启才生效（本仓无热更新），
 * 让用户回到桌面去关 cmd 窗口再双击 bat，是纯体力活。
 */
app.post('/api/system/restart', async (_req, reply) => {
  const managed = process.env.YUEDU_MANAGED_BY_SHELL === '1';
  /**
   * `#246` **`start-server.bat` 托管**（`YUEDU_RESTART_BY_SHELL=1`，由 bat 注入）。
   *
   * ## 为什么要有第三档（用户 2026-10-03 19:22 实测报的现象）
   * 原来只有两档：Electron 托管 / 「裸 node 自己 detached 拉一份」。走 detached 那档时：
   *   旧进程退出 → bat 的 `pause` 打印「请按任意键继续」→ 用户一按回车**窗口就关了**
   *   → 而新进程是 `detached + windowsHide` 的**无窗口进程** ⇒ 用户从此**没有任何控制台**。
   * 更糟的是 bat 顶部那行注释「closing this window stops the server」在重启后**已不成立**
   *   （关窗口杀的是 bat，server 照样跑），文档与实际相反 ⇒ 下次还会踩。
   *
   * ## 这一档的做法：**不自己拉进程，只退出并给一个约定的退出码**
   * 服务端 `app.close()` 后 `process.exit(42)`；bat 用 `if errorlevel 42` 接住，
   * 在**同一个窗口里**重新跑一遍 node ⇒
   *   · 控制台一直在，日志直接看得见（不必去 `data/server-restart.log` 里翻）；
   *   · 不产生孤儿进程，关窗口**真的**能停服务（与 bat 顶部那句一致了）；
   *   · 也不需要「detached 拉起 + 探活 + 失败回滚」那一整套（探活仍保留给 detached 档兜底）。
   */
  const byBat = process.env.YUEDU_RESTART_BY_SHELL === '1';
  if (!managed && !byBat) {
    // 把「自己是怎么被启动的」原样复制一份给新进程：
    // execArgv = node 自己的参数（如 --max-old-space-size=4096，丢了会 OOM），
    // argv[1] = 脚本，argv.slice(2) = 脚本后面的参数。
    const script = process.argv[1] ? path.resolve(process.argv[1]) : '';
    if (!script || !fs.existsSync(script)) {
      reply.code(500);
      return { ok: false, mode: 'respawn', message: `找不到启动脚本（argv[1]=${process.argv[1] ?? '空'}）—— 请手动重启服务` };
    }
    // 日志落文件：★ detached 进程**没有控制台**（窗口里看不到输出），不落盘的话
    // 新服务一旦出问题就无从查起 —— 这正是「点了重启，服务没了」最难查的原因。
    const logFile = path.join(DATA_DIR, 'server-restart.log');
    let out: number | 'ignore' = 'ignore';
    try {
      out = fs.openSync(logFile, 'a');
      fs.writeSync(out, `\n[restart] ${new Date().toISOString()} 由重启端点拉起新进程（原 pid=${process.pid}）\n`);
    } catch {
      out = 'ignore'; // 打不开日志文件也不能让重启失败
    }
    try {
      const child = spawn(process.execPath, [...process.execArgv, script, ...process.argv.slice(2)], {
        cwd: process.cwd(),
        env: process.env,
        // ★★ 必须 detached：**非 detached 的子进程会随父进程一起没**
        //    （实测：旧进程 exit 后新进程随即消失，服务就此没了 —— 比不重启还糟）。
        //    detached 的代价是没有控制台 ⇒ 所以上面把 stdio 重定向到日志文件。
        detached: true,
        stdio: ['ignore', out, out],
        windowsHide: true,
      });
      // 失败必须留痕：否则「点了重启，服务没了」会变成最难查的一类问题
      child.on('error', (e) => console.warn('[restart] 拉起新进程失败：', String(e)));
      // ★ 新进程**立刻退出**也是失败（拉起成功但启动崩了）：只看 error 事件会漏掉这一类
      child.on('exit', (code, sig) =>
        console.warn(`[restart] 新进程退出：code=${code ?? '-'} signal=${sig ?? '-'}`),
      );
      console.log(`[restart] 已拉起新进程 pid=${child.pid}（${script}）`);
      console.log(`[restart] 新进程日志：${logFile}`);
      child.unref();
    } catch (e) {
      reply.code(500);
      return { ok: false, mode: 'respawn', message: `拉起新进程失败：${e instanceof Error ? e.message : String(e)}` };
    }
  }
  // ★ 先回响应再退出 —— 否则前端只收到「连接被重置」，分不清是重启成功还是服务崩了
  reply.send({ ok: true, mode: managed ? 'shell' : byBat ? 'bat' : 'respawn' });
  setTimeout(() => {
    void (async () => {
      // 关监听 ⇒ 端口立刻释放（不关的话新进程会 EADDRINUSE，表现为「重启后打不开」）
      await app.close();
      if (managed) {
        // 外壳有看门狗（server 退出 3s 后自动拉起）⇒ 退出即可，别自己再拉一份
        process.exit(0);
      }
      // ★★ `#246` bat 托管：只退出，**由 bat 在同一窗口重新拉起**（见上面的说明）
      if (byBat) {
        console.log('[restart] 退出码 42 ⇒ 由 start-server.bat 在本窗口重新拉起（控制台保留）');
        process.exit(RESTART_EXIT_CODE);
      }
      // ★★ 探活后再退：新进程真起来了才 exit。**不能**「spawn 完就 exit」——
      //    那样一旦拉起失败，用户面对的就是「点了重启，服务没了」，且无从查起。
      const up = await waitForSelf(20000);
      if (up) { process.exit(0); return; }
      // 失败兜底：**把服务恢复回来**，别让「点了一下按钮」变成一次事故
      console.warn('[restart] 新进程 20s 内没有起来 ⇒ 恢复原进程监听（自动重启失败）');
      try {
        await app.listen({ port: PORT, host: '127.0.0.1' });
      } catch (e) {
        console.error('[restart] 恢复监听也失败：', String(e));
      }
    })();
  }, 200);
});

/** 探活「自己这个端口上是不是有新进程在听」：旧进程已 `app.close()`，能响应的只可能是新进程 */
async function waitForSelf(timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/api/diag`, { signal: AbortSignal.timeout(1500) });
      if (r.ok) return true;
    } catch {
      // 还没起来，继续等
    }
    await new Promise((res) => setTimeout(res, 400));
  }
  return false;
}
}

function registerBrowserCache(): void {
/**
 * `#515` 渲染是否共享宿主浏览器（设置页开关；`#525` 10-23 起默认开）。
 * 返回 `enabled`（当前生效值）、`persisted`（落盘值，null = 未设置）、`env`（环境变量是否为 1）。
 */
app.get('/api/browser/context', async () => ({
  enabled: browserContextEnabled(),
  persisted: readBrowserCfg().context ?? null,
  env: process.env['YUEDU_BROWSER_CONTEXT'] === '1',
}));
app.put<{ Body: { enabled?: boolean } }>('/api/browser/context', async (req, reply) => {
  const v = req.body?.enabled;
  if (typeof v !== 'boolean') return reply.code(400).send({ error: 'ENABLED_BOOLEAN_REQUIRED' });
  writeBrowserCfg({ context: v });
  setBrowserContextMode(v);
  // 只对新会话生效（已在跑的会话不受影响，下次 TTL 回收后自然切换）
  console.log(`[yuedu] 渲染共享宿主：${v ? '开' : '关'}（设置已落盘，对新渲染会话生效）`);
  return { enabled: v };
});

/**
 * `#816` B5 **六类缓存治理 API**（设置页「缓存治理」入口）。
 *
 * - `GET /api/cache/stats`：六类分类账。服务端四类（封面/漫画/图片/本地书）带真实
 *   `items/bytes`；浏览器两类（目录/正文）返回 `items/bytes = null`，由设置页用
 *   IndexedDB 本地补齐（服务端读不到浏览器存储）。
 * - `PUT /api/cache/config`：改配额（补丁式，字段级 clamp），立即按新上限淘汰一次。
 * - `POST /api/cache/clear`：清一类或全部。
 *
 * 清理口径（用户要求「不要让用户误删阅读进度之类的数据」）：只删 `cache-store` 记账的
 * 缓存字节；**不碰** cookies、书架/收藏、阅读进度、本地书文件。浏览器两类由前端清
 * IndexedDB —— 本接口明确拒绝服务端清理，避免「以为清了其实没清」。
 */
app.get('/api/cache/stats', async () => cacheStore.stats());

app.put<{ Body: unknown }>('/api/cache/config', async (req) => {
  await cacheStore.updateConfig(req.body ?? {});
  return { ok: true, stats: await cacheStore.stats() };
});

app.post<{ Body: { category?: string } }>('/api/cache/clear', async (req, reply) => {
  const category = String(req.body?.category ?? '').trim();
  if (category === 'all') {
    const cleared = await cacheStore.clear('all');
    return { ok: true, category, cleared, stats: await cacheStore.stats() };
  }
  if (!(SERVER_CACHE_CATEGORIES as readonly string[]).includes(category)) {
    return reply.code(400).send({
      error: 'CACHE_CATEGORY_INVALID',
      detail: '服务端只能清 cover/manga/image/localbook；toc/content 存在浏览器 IndexedDB，请由设置页本地清理',
    });
  }
  const cleared = await cacheStore.clear(category as ServerCacheCategory);
  return { ok: true, category, cleared, stats: await cacheStore.stats() };
});
}

return { registerSystem, registerBrowserCache };
}
