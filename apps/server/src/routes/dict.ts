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

/**
 * R91 `P1-3`：**唯一一处 `200 + {error}` 收口**（ADR-0005 决策 2 的最后一条尾巴）。
 *
 * 原来失败走 `reply.code(200).send({ error: '<CODE>', message })` —— 违反「HTTP 路由失败用 4xx/5xx +
 * `{error:{code,message}}`」，而且 `200` 让「查词失败」在浏览器 DevTools / 代理日志里看起来像成功。
 * 现在：缺参 ⇒ **400**，上游取词失败 ⇒ **502**，两者都是 `{ error: { code, message, detail? } }`。
 * 前端对应改 `apps/web/src/stores/dict.ts` 的解析（走 `apiErrorText`，R67 的唯一出口）。
 */
export function registerDictRoute(app: FastifyInstance, deps: DictRoutesDeps): void {
  const { hub } = deps;

  app.post<{ Body: { word?: string; urlRule?: string; showRule?: string; header?: string; baseUrl?: string } }>(
    '/api/dict/query',
    async (req, reply) => {
      const { word, urlRule, showRule, header, baseUrl } = req.body ?? {};
      if (!String(word ?? '').trim() || !String(urlRule ?? '').trim()) {
        return reply.code(400).send({ error: { code: 'BAD_BODY', message: '缺少 word 或 urlRule' } });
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
        return reply.code(502).send({
          error: {
            code: err.code ?? 'DICT_FAILED',
            message: err.message ?? String(e),
            ...(err.detail !== undefined ? { detail: err.detail } : {}),
          },
        });
      }
    },
  );
}
