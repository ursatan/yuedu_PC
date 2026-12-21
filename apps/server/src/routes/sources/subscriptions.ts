/**
 * `B21` 源订阅地址簿：GET 列表 / PUT 整体替换（R46 从 `app.ts` **原样搬移**）。
 *
 * ★ 「更新」**不在服务端做静默拉取/写入**：前端拿这里的 url 打开「导入源」，
 * 走同一套抓取 → 预览 → 勾选 → 确认。这样可更新和可新增条目都会出现在预览里，
 * 用户不确认就什么都不写。
 *
 * 注册位置不变（`sourceClusters.import()` 之后、TVBox 簇之前）——`printRoutes` 的顺序契约
 * 与 `scripts/inject-endpoints.json` 的 211 条路径都不许变。
 */
import type { FastifyInstance } from 'fastify';
import type { SourceSubscriptionsPayload } from '@yuedu/core/contract';
import type { SourceSubsStore } from '../../source-subscriptions';

export interface SourceSubscriptionRoutesDeps {
  store: SourceSubsStore;
}

export function registerSourceSubscriptionRoutes(app: FastifyInstance, deps: SourceSubscriptionRoutesDeps): void {
  const { store } = deps;

  app.get('/api/source-subscriptions', async (): Promise<SourceSubscriptionsPayload> => ({ items: store.list() }));

  app.put<{ Body: { items?: unknown } }>('/api/source-subscriptions', async (req, reply) => {
    try {
      return { items: store.replace(req.body?.items ?? []) } satisfies SourceSubscriptionsPayload;
    } catch (e) {
      return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) });
    }
  });
}
