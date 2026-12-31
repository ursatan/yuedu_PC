/**
 * 书架运维路由（`#625` URL→源识别 · `#210` 更新书架；Task5 二次拆分：
 * `routes/system.ts` → `routes/system/{assets,diag,shelf,ops}.ts`）。
 *
 * 覆盖（`printRoutes()` 顺序，4 段）：`POST /api/shelf/resolve-url`、`GET /api/shelf-update`、
 * `POST /api/shelf-update/config`、`POST /api/shelf-update/run`。
 */
import type { FastifyInstance } from 'fastify';
import type { EngineHub } from '@yuedu/facade';
import { resolveSourceByUrls, type UrlSourceCandidate } from '@yuedu/core';
import type { ShelfUpdater } from '../../shelf-updater';

export interface ShelfRoutesDeps {
  hub: EngineHub;
  shelfUpdater: ShelfUpdater;
}

export function registerShelfRoutes(app: FastifyInstance, deps: ShelfRoutesDeps): void {
  const { hub, shelfUpdater } = deps;

/* ============================================================================
 * `#625` URL → 书源识别（粘贴一只书籍链接 ⇒ 自动选出该用哪个源）
 * ========================================================================== */

/**
 * 把 registry 里的源投影成识别候选集（上游 `hasBookUrlPattern` 查询的等价物：
 * 只取「启用」的源，带 `bookUrlPattern` / `customOrder`，其它字段不参与判定）。
 *
 * ⚠️ 只走 `hub.listSources()` + `raw`，**不进任何单源引擎**（识别必须是纯本地判定，
 * 不发请求、不求值规则）——上游同样是纯 DAO 查询 + 正则。
 */
function urlMatchCandidates(kind?: string): UrlSourceCandidate[] {
  // `kind` 只用来限定「书源」（`bookUrlPattern` 是 bookSource 字段，RSS/影视源没有）。
  // 上游书架只认书源；这里默认也只看书源，只有显式传 kind 才放开。
  const list = hub.listSources({ enabled: true, ...(kind ? { kind } : {}) });
  return list.map((s) => {
    const raw = (s.raw ?? {}) as Record<string, unknown>;
    const pat = raw['bookUrlPattern'];
    const order = raw['customOrder'];
    return {
      id: s.id,
      url: typeof raw['bookSourceUrl'] === 'string' ? (raw['bookSourceUrl'] as string) : '',
      name: s.name,
      // `#625` 语料里还有源把 pattern 写成 `ruleBookUrlPattern` 旧键（legacy 迁移前）；
      // 这里两键都读，避免「老源识别不到、新源能识别」的诡异二分。
      bookUrlPattern:
        typeof pat === 'string' ? pat : typeof raw['ruleBookUrlPattern'] === 'string' ? (raw['ruleBookUrlPattern'] as string) : undefined,
      order: typeof order === 'number' ? order : undefined,
      enabled: s.state?.enabled !== false,
    } satisfies UrlSourceCandidate;
  });
}

/**
 * `POST /api/shelf/resolve-url` —— 粘贴 URL ⇒ 返回命中源 + 归一化 bookUrl。
 *
 * Body: `{ url: string }`（多行 / 数组都吃；上游 `bookUrls.split("\n")`）
 * 返回: `{ ok, items: [{ url, match?: { sourceId, sourceName, sourceUrl, kind, by, bookUrl, steps } }] }`
 *
 * 语义完全由 core 的 `resolveSourceByUrls` 决定（三级链，见 `source-match.ts` 头注）；
 * 端点不加任何额外判定 —— 这样「界面说命中谁」与「引擎实际用谁」不可能不一致。
 */
app.post<{ Body: { url?: string | string[]; kind?: string } }>('/api/shelf/resolve-url', async (req, reply) => {
  const raw = req.body?.url;
  const input = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw : '';
  const lines = (Array.isArray(input) ? input : String(input).split('\n'))
    .map((s) => String(s ?? '').trim())
    .filter(Boolean);
  if (!lines.length) return reply.code(400).send({ error: 'URL_REQUIRED' });
  const candidates = urlMatchCandidates(req.body?.kind);
  const items = resolveSourceByUrls(lines, candidates).map((r) => ({
    url: r.url,
    match: r.match
      ? {
          sourceId: r.match.source.id,
          sourceName: r.match.source.name ?? '',
          sourceUrl: r.match.source.url,
          kind: hub.sources.get(r.match.source.id)?.kind ?? 'legado',
          by: r.match.by,
          bookUrl: r.match.bookUrl,
          steps: r.match.steps,
        }
      : undefined,
  }));
  return { ok: true, total: items.length, hit: items.filter((i) => i.match).length, candidates: candidates.length, items };
});

/* ============================================================================
 * `#210` 运维端点：更新书架（调度器在上面） + 崩溃日志
 * ========================================================================== */

/** 书架更新状态（界面「运维」分区 5s 轮询这个） */
app.get('/api/shelf-update', async () => shelfUpdater.status());

app.post<{ Body: { enabled?: boolean; intervalMin?: number } }>('/api/shelf-update/config', async (req, reply) => {
  const { enabled, intervalMin } = req.body ?? {};
  if (enabled !== undefined && typeof enabled !== 'boolean') {
    return reply.code(400).send({ error: 'BAD_BODY', detail: 'enabled 需要 boolean' });
  }
  if (intervalMin !== undefined && (!Number.isFinite(Number(intervalMin)) || Number(intervalMin) <= 0)) {
    return reply.code(400).send({ error: 'BAD_BODY', detail: 'intervalMin 需要 >0 的数字' });
  }
  const r = shelfUpdater.setConfig({
    ...(enabled === undefined ? {} : { enabled }),
    ...(intervalMin === undefined ? {} : { intervalMin: Number(intervalMin) }),
  });
  return { ok: true, ...r, status: shelfUpdater.status() };
});

/** 手动「立即更新书架」。已有一轮在跑时返回 409（前端提示「正在跑」而不是静默丢请求）。 */
app.post('/api/shelf-update/run', async (_req, reply) => {
  const started = await shelfUpdater.runPass('manual');
  if (!started) return reply.code(409).send({ error: 'ALREADY_RUNNING', status: shelfUpdater.status() });
  return { ok: true, status: shelfUpdater.status() };
});
}
