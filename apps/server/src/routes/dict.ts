/**
 * 字典查词（R47 从 `app.ts` **原样搬移**）。
 *
 * 规则由**前端持有**（`yuedu-dict-rules`，见 `apps/web/src/stores/dict.ts`）：
 * 字典是纯客户端配置，且要支持「导入/新建/启停」即时生效 —— 先不落服务端库，
 * 与书架分组同一策略（Phase 1.4 用户数据迁移时再统一搬到 server 存储）。
 * 服务端只负责**执行**：`urlRule`（`{{key}}` 取词）→ `showRule` 在响应体上求值。
 *
 * 注册位置不变（`/api/sources/:id/validate` 之后、`runRoutes` 之前）。
 */
import type { FastifyInstance } from 'fastify';
import type { EngineHub } from '@yuedu/facade';

export interface DictRoutesDeps {
  hub: EngineHub;
}

export function registerDictRoute(app: FastifyInstance, deps: DictRoutesDeps): void {
  const { hub } = deps;

  app.post<{ Body: { word?: string; urlRule?: string; showRule?: string; header?: string; baseUrl?: string } }>(
    '/api/dict/query',
    async (req, reply) => {
      const { word, urlRule, showRule, header, baseUrl } = req.body ?? {};
      if (!String(word ?? '').trim() || !String(urlRule ?? '').trim()) {
        return reply.code(400).send({ error: 'BAD_BODY' });
      }
      try {
        return await hub.dictLookup({
          word: String(word),
          urlRule: String(urlRule),
          ...(showRule ? { showRule: String(showRule) } : {}),
          ...(header ? { header: String(header) } : {}),
          ...(baseUrl ? { baseUrl: String(baseUrl) } : {}),
        });
      } catch (e) {
        const err = e as { code?: string; message?: string; detail?: unknown };
        return reply.code(200).send({ error: err.code ?? 'DICT_FAILED', message: err.message ?? String(e), detail: err.detail });
      }
    },
  );
}
