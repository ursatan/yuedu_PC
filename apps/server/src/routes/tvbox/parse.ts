/**
 * TVBox 解析模板路由（`#891`；Task5 二次拆分：
 * `routes/tvbox.ts` → `routes/tvbox/{subscriptions,cookies,parse,jar-proxy,assets}.ts`）。
 *
 * 覆盖（`printRoutes()` 顺序，1 段）：`GET/PUT /api/tvbox/parse`。
 * 只存用户自填模板，**不内置任何解析服务**（`normalizeParseUrl` 在 `tvbox-parse.ts`，唯一判据）。
 */
import type { FastifyInstance } from 'fastify';
import { loadTvboxParse, normalizeParseUrl, saveTvboxParse } from '../../tvbox-parse';

export interface TvboxParseRoutesDeps {
  /** `<DATA_DIR>`（`tvbox-parse.json` 在它下面） */
  dataDir: string;
}

export function registerTvboxParseRoutes(app: FastifyInstance, deps: TvboxParseRoutesDeps): void {
  const { dataDir: DATA_DIR } = deps;

app.get('/api/tvbox/parse', async () => loadTvboxParse(DATA_DIR));

app.put<{ Body: { parseUrl?: string } }>('/api/tvbox/parse', async (req, reply) => {
  const v = normalizeParseUrl(String(req.body?.parseUrl ?? ''));
  if (!v.ok) return reply.code(400).send({ error: 'BAD_PARSE_URL', detail: v.error });
  saveTvboxParse(DATA_DIR, { parseUrl: v.value });
  return { ok: true, parseUrl: v.value };
});
}
