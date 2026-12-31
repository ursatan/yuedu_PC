/**
 * 源导出 / 源分享路由（Task5 二次拆分：
 * `routes/sources.ts` → `routes/sources/{crud,import,health,export}.ts`）。
 *
 * 覆盖（`printRoutes()` 顺序，2 段，且**不连续** —— 导出挂在体检段末尾、分享单独一段，
 * 所以给两个注册函数，调用点各自留在 `app.ts` 原位置）：
 *  · `GET /api/sources/export`（Legado 导入格式 JSON 数组，`filter=all|ok|failed`）
 *  · `POST /api/sources/:id/share-passphrase`（`#208` 直链上传 + 分享口令）
 */
import type { FastifyInstance } from 'fastify';
import type { EngineHub } from '@yuedu/facade';
import type { SharePassphraseErrorPayload, SharePassphraseResult } from '@yuedu/core/contract';
import { shareSource } from '../../share-direct-link';

export interface SourceExportRoutesDeps {
  hub: EngineHub;
  /** `#208` 源分享的直链上传配置（声明在 app.ts 更靠后） */
  getShareDlConfig(): Parameters<typeof shareSource>[1];
}

// 导出源合集（Legado 导入格式 JSON 数组）：filter=all|ok|failed（以 //error 标记判定）
export function registerSourceExportRoute(app: FastifyInstance, deps: SourceExportRoutesDeps): void {
  const { hub } = deps;

app.get<{ Querystring: { filter?: string; kind?: string } }>('/api/sources/export', async (req, reply) => {
  const { filter = 'all', kind } = req.query as { filter?: string; kind?: string };
  const list = hub.listSources({ kind }).filter((s) => {
    const raw = s.raw as Record<string, unknown>;
    const comment = typeof raw['bookSourceComment'] === 'string' ? (raw['bookSourceComment'] as string) : '';
    const marked = comment.includes('//error');
    if (filter === 'ok') return !marked;
    if (filter === 'failed') return marked;
    return true;
  });
  reply.header('content-type', 'application/json; charset=utf-8');
  reply.header('content-disposition', `attachment; filename="yuedu-sources-${filter}-${list.length}.json"`);
  /**
   * R117（F-25）：导出必须是**完整** raw（lite 版缺 `jsLib`/`ruleContent`，导出去就丢内容）。
   * 逐条补水：1135 条 × 单行读库 ≈ 百毫秒级，导出是显式动作，可接受。
   */
  return list.map((s) => hub.fullSource(s.id)?.raw ?? s.raw);
});
}

export function registerSourceShareRoutes(app: FastifyInstance, deps: SourceExportRoutesDeps): void {
  const { hub, getShareDlConfig } = deps;

/**
 * 把一个**已存在的源**分享出去：源 json → 直链上传 → 分享口令。
 *
 * 状态码分工（界面据此给不同文案）：
 *  - 404 源不存在 · 400 源内容为空 · 409 网盘地址编不成口令（**响应里带 downloadUrl**，
 *    「白上传了也要把链接交给用户」）· 502 上传本身失败（错误详情在 message 里）。
 */
app.post<{ Params: { id: string } }>('/api/sources/:id/share-passphrase', async (req, reply) => {
  // R117（F-25）：分享出去的源也必须是完整 raw（lite 版会少 jsLib/ruleContent）
  const s = hub.fullSource(req.params.id);
  if (!s) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
  const out = await shareSource({ raw: s.raw, name: s.name ?? '' }, getShareDlConfig());
  if (!out.ok) {
    const e = out.error;
    const code = e.kind === 'empty' ? 400 : e.kind === 'unshareable' ? 409 : 502;
    const payload = { error: e.kind.toUpperCase(), ...e } satisfies SharePassphraseErrorPayload;
    return reply.code(code).send(payload);
  }
  return out.value satisfies SharePassphraseResult;
});
}
