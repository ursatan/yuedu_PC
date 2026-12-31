/**
 * 浏览器共享开关 + 六类缓存治理路由（Task5 二次拆分：
 * `routes/system.ts` → `routes/system/{assets,diag,shelf,ops}.ts` + 本文件）。
 *
 * 覆盖（`printRoutes()` 顺序，5 段）：`GET/PUT /api/browser/context`（`#515`）、
 * `GET /api/cache/stats`、`PUT /api/cache/config`、`POST /api/cache/clear`（`#816` B5）。
 *
 * ⚠️ 这两簇**不在** `/api/assets|diag|shelf|system` 那一段里：原本注册在音频簇之后、
 * 站点定制之前，所以单独一个注册函数，调用点留在原位置 —— `printRoutes()` 顺序是契约。
 */
import type { FastifyInstance } from 'fastify';
import { browserContextEnabled, setBrowserContextMode } from '../../browser-session';
import { SERVER_CACHE_CATEGORIES } from '../../cache-store';
import type { ServerCacheCategory, createCacheStore } from '../../cache-store';

export interface BrowserCacheRoutesDeps {
  cacheStore: ReturnType<typeof createCacheStore>;
  readBrowserCfg(): { context?: boolean };
  writeBrowserCfg(patch: { context?: boolean }): void;
}

export function registerBrowserCacheRoutes(app: FastifyInstance, deps: BrowserCacheRoutesDeps): void {
  const { cacheStore, readBrowserCfg, writeBrowserCfg } = deps;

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
