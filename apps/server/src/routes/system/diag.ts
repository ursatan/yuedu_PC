/**
 * 诊断端点（`/api/diag`；Task5 二次拆分：`routes/system.ts` → `routes/system/{assets,diag,shelf,ops}.ts`）。
 *
 * 覆盖（`printRoutes()` 顺序，1 段）：`GET /api/diag`（网络护栏 / 阻塞 / 内存 / L1 / DOM 解析 /
 * KV 写队列 / 冻结探针的**只读**现场）。
 *
 * 现场量全部来自 core 的采集器，这里只做汇总与 `?reset=1` 清零；进程堆峰值采样器
 * （500ms 一次、`.unref()`）随本簇一起搬 —— 它只被 `/api/diag` 读写。
 */
import { getHeapStatistics } from 'node:v8';
import type { FastifyInstance } from 'fastify';
import type { EngineHub } from '@yuedu/facade';
import {
  resetCoverLanePeak, resetL1Stats, resetNetStats,
  netGuardConfig, netEnvFacts, listJsMirrorHints, trafficSnapshot, blockCounters, formatBlocks,
  l1StatsSnapshot, domBackendStatus, parseHtmlStats, concurrentRateSnapshot, freezeProbeReport,
  coverLaneSnapshot, netStats,
} from '@yuedu/core';
import type { SourceDb, createFileKeyValueStore } from '@yuedu/core';
import { coverLane } from '../../cover-lane';
// R61（B4）：慢路由 top-10（按路由归一；`?reset=1` 一起清零）
import { resetRouteTimings, topSlowRoutes } from '../../route-timings';
// R89（P2-3）：进程级请求计数（模块级单例，无新增依赖注入）
import { countersSnapshot, resetCounters } from '../../counters';
import type { SourceDbLayer } from '../../source-db';
import type { createForegroundGate } from '../../foreground-gate';

export interface DiagRoutesDeps {
  dataDir: string;
  hub: EngineHub;
  kvStore: ReturnType<typeof createFileKeyValueStore>;
  sourceDbFile: string;
  sourceDbOpen: ReturnType<typeof SourceDb.open>;
  sourceLayer: SourceDbLayer;
  foregroundGate: ReturnType<typeof createForegroundGate>;
}

export function registerDiagRoutes(app: FastifyInstance, deps: DiagRoutesDeps): void {
  const {
    dataDir: DATA_DIR, hub, kvStore, sourceDbFile: SOURCE_DB_FILE, sourceDbOpen, sourceLayer, foregroundGate,
  } = deps;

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
 * R89 `P2-3` **吞吐计数**（最小一组）：总请求 / 各方法 / 各状态类 / 入站闸拒绝数。
 *
 * 为什么单独一个端点而不是塞进 `/api/diag`：`/api/diag` 那份要读库 PRAGMA、堆峰值、队列等
 * 重现场（每次都有开销），排查「页面偶尔转圈」时只想要几个数字 ⇒ 这里零 IO、随时可打。
 * `?reset=1` 与 `/api/diag` 同口径（清零并把窗口起点挪到现在）。
 */
app.get('/api/diag.counters', async (req) => {
  const reset = (req.query as { reset?: string } | undefined)?.reset;
  if (reset === '1') {
    resetCounters();
    return { ok: true };
  }
  return countersSnapshot();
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
    resetRouteTimings();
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
     * R61（B4）：**慢路由 top-10** —— 按路由归一的 p95 降序（query 丢掉、路径里的 id 段归一）。
     * 「设置页保存要等几秒」这类问题原来只能猜；`blocks` 只抓同步停摆，异步慢这里才看得见。
     */
    slowRoutes: topSlowRoutes(10),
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
}
