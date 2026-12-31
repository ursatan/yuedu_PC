/**
 * 轻量探针簇（R42 从 `app.ts` **原样搬移**）：`/api/engines` 与 `/api/health`。
 *
 * 注册位置不变（渲染桥 `/api/internal/renderer` 之后、用户数据簇之前）——`printRoutes` 的顺序契约
 * 与 `scripts/inject-endpoints.json` 的 211 条路径都不许变。
 */
import type { FastifyInstance } from 'fastify';
import type { EngineHub } from '@yuedu/facade';

export function registerProbeRoutes(app: FastifyInstance, deps: { hub: EngineHub }): void {
  const { hub } = deps;

  app.get('/api/engines', async () => hub.registry.list());

  /**
   * `#1009` **轻量健康探针**（前端心跳唯一入口）。
   *
   * 为什么不用 `/api/engines`：它会读整份源注册表（485~1000+ 条）并序列化，
   * 属于**业务数据**；服务端被慢代理拖住时前端不应该靠它来判「服务是否活着」。
   * 这里只回进程事实（不碰源库、不进 hub），毫秒级返回，且明确禁止缓存 ——
   * 心跳必须看到**当下**的进程状态。
   */
  app.get('/api/health', async (_req, reply) => {
    reply.header('cache-control', 'no-store');
    return {
      ok: true,
      pid: process.pid,
      uptimeSec: Math.round(process.uptime()),
      serverTime: Date.now(),
    };
  });
}
