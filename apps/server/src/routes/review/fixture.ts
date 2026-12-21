/**
 * **段评 fixture 三条路由**（R46 从 `app.ts` 原样搬移）。
 *
 * 用户 2026-12-08：源库 944 条里 `reviewRule` 为 0，先用内置 fixture 把
 * 「统计 → 气泡 → 详情」链路跑通；真实源到位后走 `/api/sources/:id/review/*`。
 *
 * 注册位置不变（渲染桥远端簇之后、源级段评路由之前）——顺序即 `printRoutes` 契约。
 */
import type { FastifyInstance } from 'fastify';
import { FIXTURE_HTML, FIXTURE_RULE, runFixture } from '../../review';

export function registerReviewFixtureRoutes(app: FastifyInstance): void {
  app.get('/api/review/fixture/chapter', async (_req, reply) => {
    return reply.header('content-type', 'text/html; charset=utf-8').send(FIXTURE_HTML);
  });

  app.post('/api/review/fixture/run', async () => ({ ok: true, ...(await runFixture()) }));

  app.get('/api/review/fixture/rule', async () => ({ ok: true, rule: FIXTURE_RULE }));
}
