/**
 * R64（B4 数据与日志治理）**数据管理**：一件「这台机器上 `data/` 到底占了什么」的只读盘点
 * + 一个「立刻跑一轮保留期清扫」的手动入口。
 *
 * ## 为什么现在才做这一块
 * R61 已经把「过期自动清」做完了（`retention.ts`，日志 7 天 / 缓存 90 天 + 审计行），
 * 但用户在界面上**看不到**：① 这些目录各占多少；② 上次清理到底删了多少。
 * 设置页原有的 `CacheGovernancePanel` 只管**服务端缓存配额**（四类 + 条数/字节上限），
 * 日志 / 正文块 / 音频 / 数据库这四块它一个都不报 —— 那正是「磁盘莫名其妙小了」的主体。
 *
 * ## 两条口径
 *  · **只读**：`GET /api/maintenance/data` 只 `stat` 与 `readdir`，不写、不删、不影响保留期；
 *  · **手动清扫**：`POST /api/maintenance/sweep` 直接调 `sweepRetention`（与定时那轮同一实现），
 *    返回 `deleted/bytes/scanned/auditFile`，让「清了多少」当场可核对；不做 dryRun 预览
 *    （理由：dryRun 需要用户点两次，而清扫只删过期文件，误删面为零 —— 判据是 mtime）。
 *
 * ## 为什么不复用 `/api/cache/stats`
 * 那个端点回答的是「配额用不用得完」（含每类上限与淘汰配置）；这里回答的是「磁盘上是什么」。
 * 两者的数**允许不相等**（缓存目录里可能有已判过期、尚未被扫掉的文件），所以不合并。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { createAudioCache } from '../../audio-cache';
import type { createCacheStore } from '../../cache-store';
import { dirUsage, retentionConfigFromEnv, sweepRetention } from '../../retention';
import type { SourceDbLayer } from '../../source-db';

export interface MaintenanceRoutesDeps {
  /** `DATA_DIR`（装配时算好的；与保留期清扫同一个） */
  dataDir: string;
  cacheStore: ReturnType<typeof createCacheStore>;
  audioCache: ReturnType<typeof createAudioCache>;
  /** 源库层：压缩数据库要经它（口径只一份，见 `source-db.ts`） */
  sourceLayer: SourceDbLayer;
}

/** 数据库三件套（WAL 模式下 `-wal`/`-shm` 可能各占不少） */
const DB_FILES = ['yuedu.db', 'yuedu.db-wal', 'yuedu.db-shm'];

export function registerMaintenanceRoutes(app: FastifyInstance, deps: MaintenanceRoutesDeps): void {
  const { dataDir, cacheStore, audioCache, sourceLayer } = deps;

  /**
   * 数据盘点（只读）。
   *
   * 返回固定的五组，**不随环境变化增减**（少一个目录就报 0）—— 前端据此画固定行，
   * 免得「这台机器没有 audio-cache ⇒ 少一行」这种逐机器不同的界面。
   */
  app.get('/api/maintenance/data', async () => {
    const rc = retentionConfigFromEnv();
    const stats = await cacheStore.stats();
    const serverRows = stats.categories.filter((c) => c.items !== null);
    const cache = serverRows.reduce(
      (acc, c) => ({ items: acc.items + (c.items ?? 0), bytes: acc.bytes + (c.bytes ?? 0) }),
      { items: 0, bytes: 0 },
    );
    const audioStats = await audioCache.stats();
    const logs = dirUsage(path.join(dataDir, 'logs'));
    const blobs = dirUsage(path.join(dataDir, 'blobs'));
    let dbBytes = 0;
    for (const name of DB_FILES) {
      try {
        dbBytes += fs.statSync(path.join(dataDir, name)).size;
      } catch {
        /* 文件不存在（尚未建库/已 checkpoint）：不报错 */
      }
    }
    const groups = [
      { key: 'cache', label: '图片 / 封面 / 漫画缓存', units: '条', items: cache.items, bytes: cache.bytes, cleanup: 'POST /api/cache/clear' },
      { key: 'audio', label: '朗读音频缓存', units: '章', items: audioStats.items, bytes: audioStats.bytes, cleanup: 'POST /api/audio/clear' },
      { key: 'logs', label: '日志（到期自动清）', units: '个', items: logs.files, bytes: logs.bytes, retentionDays: rc.logDays },
      { key: 'blobs', label: '正文块', units: '个', items: blobs.files, bytes: blobs.bytes, retentionDays: rc.cacheDays },
      { key: 'db', label: '数据库（源库 / 用户库）', units: '文件', items: dbBytes > 0 ? DB_FILES.filter((n) => fs.existsSync(path.join(dataDir, n))).length : 0, bytes: dbBytes },
    ];
    return {
      ok: true,
      dataDir,
      retention: { enabled: rc.enabled, logDays: rc.logDays, cacheDays: rc.cacheDays },
      groups,
      totalBytes: groups.reduce((n, g) => n + g.bytes, 0),
    };
  });

  /**
   * 手动跑一轮保留期清扫（与启动后 90s / 每 24h 那轮**同一实现**）。
   *
   * 返回值就是 `sweepRetention` 的结果 —— 审计行同时会落到 `logs/audit-YYYY-MM.jsonl`，
   * 所以「手动清了一次」和「定时清了一次」在审计里长得一样（都带 `action:'retention'`）。
   */
  app.post('/api/maintenance/sweep', async () => {
    const rc = retentionConfigFromEnv();
    const r = await sweepRetention({ dataDir, logDays: rc.logDays, cacheDays: rc.cacheDays });
    return r;
  });

  /**
   * R65（B4 收口）**压缩数据库**（`VACUUM`）。
   *
   * 与「清空回收站后自动压缩」是**同一份实现**（`SourceDbLayer.vacuum` → `SourceDb.vacuum`）；
   * 这里的价值是：用户即使不删源，也能手动把历史膨胀（删书 / 删记录 / 删源留下的空闲页）压掉。
   *
   * 判据看 `freelistAfter === 0`（压缩后不该再有空闲页），不是只看文件变小 ——
   * 库本来就紧凑时 `savedBytes` 可以为 0，那是正常结果，不是失败。
   */
  app.post('/api/maintenance/vacuum', async () => {
    const r = sourceLayer.vacuum();
    return { ok: true, ...r };
  });
}
