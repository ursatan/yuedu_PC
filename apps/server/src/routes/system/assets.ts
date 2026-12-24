/**
 * 资源缓存路由（`#965`；Task5 二次拆分：`routes/system.ts` → `routes/system/{assets,diag,shelf,ops}.ts`）。
 *
 * 覆盖（`printRoutes()` 顺序，4 段）：`GET /api/assets/stats`、`POST /api/assets/clean`、
 * `GET /api/assets/config`、`POST /api/assets/config`。
 *
 * `ASSET_TTL_DAYS` 是 core 的白名单（3 / 7 / 30 / 0），这里只做判据与落盘，不做二次解释。
 */
import path from 'node:path';
import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { ASSET_TTL_DAYS } from '@yuedu/core';
import type { AssetCleanResponse, AssetStats } from '@yuedu/core/contract';
import type { AssetStore } from '@yuedu/core';

export interface AssetRoutesDeps {
  dataDir: string;
  assetStore: AssetStore;
  assetConfigFile(): string;
  readAssetTtlDays(): number;
}

export function registerAssetRoutes(app: FastifyInstance, deps: AssetRoutesDeps): void {
  const { dataDir: DATA_DIR, assetStore, assetConfigFile, readAssetTtlDays } = deps;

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
}
