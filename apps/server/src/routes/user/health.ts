/**
 * `/api/user/_health`（Task5 二次拆分：从 `user-data.ts` 原样搬移）。
 *
 * 为什么单独一个文件：它是在 `#210` 运维块**之前**注册的（`app.ts` 里两段注册），
 * 与后面那批用户数据路由不在同一位置 —— 合成一个文件会让 `printRoutes()` 顺序变。
 */
import type { FastifyInstance } from 'fastify';
import type { UserDataRoutesDeps } from './shared';

export function registerUserHealthRoutes(app: FastifyInstance, deps: UserDataRoutesDeps): void {
  const { dataDir: DATA_DIR, blobStore, userStoreReady } = deps;

/**
 * 用户数据存储自检（Phase 1.2）。
 *
 * 为什么要有这个端点：存储层是「静默失效」高发区 —— 一旦 `node:sqlite` 不可用而回落到 JSON 实现，
 * 功能看着正常但性能差一个数量级（书架列表 2ms vs 4228ms）。把实现种类与降级原因暴露出来，
 * 排查时一眼定位，不用去猜。
 */
app.get('/api/user/_health', async (_req, reply) => {
  try {
    const { store, degraded, reason } = await userStoreReady;
    return {
      kind: store.kind,
      degraded,
      ...(reason === undefined ? {} : { reason }),
      dir: DATA_DIR,
      counts: {
        books: await store.countBooks(),
        readRecords: (await store.listReadRecords()).length,
        replaceRules: (await store.listReplaceRules()).length,
        bookGroups: (await store.listBookGroups()).length,
        cacheEntries: (await store.cacheList()).length,
      },
      blobs: { count: Object.keys(blobStore.list()).length, bytes: blobStore.totalSize() },
    };
  } catch (e) {
    // 打不开存储时如实上报，而不是让端点 500 掉
    return reply.code(503).send({ error: 'USER_STORE_UNAVAILABLE', detail: String(e instanceof Error ? e.message : e) });
  }
});
}
