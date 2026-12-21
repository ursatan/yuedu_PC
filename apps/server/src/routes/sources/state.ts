/**
 * 单源开关 + 静态校验（R47 从 `app.ts` **原样搬移**）。
 *
 * 注册位置不变：`loginRoutes.registerSourceLogin()` 之后、`/api/dict/query` 之前 ——
 * 顺序即 `printRoutes` 契约（`scripts/inject-endpoints.json` 的 211 条路径）。
 */
import type { FastifyInstance } from 'fastify';
import type { EngineHub } from '@yuedu/facade';

export interface SourceStateRoutesDeps {
  hub: EngineHub;
  /** 开关也是源状态，重启要保留（落盘实现归 `app.ts`） */
  persistSource(id: string): void;
  /** 源变更失效钩子（缓存/体检结论） */
  markSourcesChanged(reason: string): void;
}

export function registerSourceStateRoutes(app: FastifyInstance, deps: SourceStateRoutesDeps): void {
  const { hub, persistSource, markSourcesChanged } = deps;

  // 修改单个源的开关（启用/禁用 · 搜索 · 发现）
  app.post<{
    Params: { id: string };
    // `#428`：`allowInsecureTls`（D12=A）与另三个开关同路 —— 关校验是**每源**的显式决定
    Body: { enabled?: boolean; searchEnabled?: boolean; exploreEnabled?: boolean; allowInsecureTls?: boolean };
  }>(
    '/api/sources/:id/state',
    async (req, reply) => {
      const s = hub.setSourceState(req.params.id, req.body);
      if (!s) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
      persistSource(req.params.id); // 开关也是源状态，重启要保留
      markSourcesChanged('源开关');
      return { id: s.id, state: s.state };
    },
  );

  // 单源静态校验
  app.post<{ Params: { id: string } }>('/api/sources/:id/validate', async (req, reply) => {
    const s = hub.sources.get(req.params.id);
    if (!s) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
    const engine = hub.registry.get(s.kind);
    if (!engine) return reply.code(404).send({ error: 'ENGINE_MISSING' });
    const issues = engine.validate?.(s.rule) ?? [];
    return { id: s.id, kind: s.kind, ok: issues.every((i) => i.level !== 'error'), issues };
  });
}
