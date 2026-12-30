/**
 * **段评（真实源）四条路由 + 「源是否声明某函数」判据**（R46 从 `app.ts` 原样搬移）。
 *
 * 注册位置不变：`/api/review/fixture/*` 之后、`remoteBrowserStatus` 之前 —— 顺序即
 * `printRoutes` 契约（`scripts/inject-endpoints.json` 的 211 条路径）。
 *
 * 搬移纪律：逐字搬移，判据、文案、错误码都不改。
 */
import type { FastifyInstance } from 'fastify';
import type { EngineHub } from '@yuedu/facade';
// `#1080` 段评补丁判定（与引擎同一份实现，避免路由/引擎两套判据漂移）
import { hasReviewPatch } from '@yuedu/engine-legado';
import { reviewDetailOf, reviewDetailUrlOf, reviewSummaryOf } from '../../review';

export interface SourceReviewRoutesDeps {
  hub: EngineHub;
}

/**
 * `#1079` 源是否声明了某个可选能力函数（`mainJs` 或 `jsLib` 任一）。
 *
 * 段评历史上只认 JS 源（`mainJs`）；但七猫这类**规则源**把公共脚本放 `jsLib`，
 * 规则引擎本来就把 jsLib 注入同一求值作用域（`<js>` 规则可直接调用）。
 * 判据与引擎 `jsSource.sourceHasFunction` 一致，这里为路由做同一份判定。
 *
 * `#1080` 再加一条：**引擎内置补丁**也算（函数收在 `review-patches.ts`，源包升级覆盖 jsLib 也不丢）。
 */
function sourceDeclaresFn(
  raw: { mainJs?: unknown; jsLib?: unknown; bookSourceUrl?: unknown; bookSourceName?: unknown } | undefined,
  fn: string,
): boolean {
  const re = new RegExp(`function\\s+${fn}\\s*\\(`);
  if (re.test(String(raw?.mainJs ?? '')) || re.test(String(raw?.jsLib ?? ''))) return true;
  return hasReviewPatch(
    { bookSourceUrl: String(raw?.bookSourceUrl ?? ''), bookSourceName: String(raw?.bookSourceName ?? '') },
    fn,
  );
}

export function registerSourceReviewRoutes(app: FastifyInstance, deps: SourceReviewRoutesDeps): void {
  const { hub } = deps;

  app.post<{ Params: { id: string }; Body: { url?: string; chapterUrl?: string; title?: string } }>(
    '/api/sources/:id/review/summary',
    async (req, reply) => {
      const sid = String(req.params.id ?? '');
      const url = String(req.body?.chapterUrl ?? req.body?.url ?? '');
      if (!/^https?:\/\//i.test(url)) return reply.code(400).send({ error: 'BAD_URL' });
      // R117（F-25）：书评链路要读 jsLib/mainJs/ruleReview ⇒ 用完整 raw（lite 版没有这些）
      const src = hub.fullSource(sid) as { raw?: unknown } | undefined;
      const raw = (src?.raw ?? {}) as {
        ruleReview?: unknown; mainJs?: string; jsLib?: string;
        bookSourceUrl?: string; bookSourceName?: string;
      };
      /**
       * **JS 源优先**（`#979`）：单文件 JS 源用 `getReviewSummary(chapter, book)`，
       * 结果形状由引擎统一成 `{counts,keys}`；没有该函数的 JS 源再退回规则路（`ruleReview`）。
       * `#1079`：`jsLib` 里声明同名函数也算（七猫=规则源+jsLib）。
       */
      const isJs = sourceDeclaresFn(raw, 'getReviewSummary');
      if (isJs) {
        try {
          const out = await hub.run(
            'reviewSummary',
            sid,
            { action: 'reviewSummary', id: JSON.stringify({ chapterUrl: url, bookUrl: req.body?.url ?? url }) },
          );
          return { ok: true, summary: out };
        } catch (e) {
          return reply.code(500).send({ error: e instanceof Error ? e.message : String(e) });
        }
      }
      const rules = raw.ruleReview;
      if (!rules) return reply.code(400).send({ error: '该源没有段评规则（ruleReview / getReviewSummary）' });
      try {
        const port = process.env.PORT || '3100';
        /**
         * `#1078` 统计页的取法按上游 `ReadBookActivity`（L2661）：有 `reviewSummaryUrl` 就抓它
         * （相对章节地址解析）；**没有**则退回「引擎正文的原始产物」——
         * 有的聚合站把段评注释塞在渲染后的正文里（`<!--comment ident="…" count="N"-->`），
         * 抓章节 URL 拿不到，只有 `content` 动作按 `wantRaw` 吐的 `rawHtml` 才有。
         */
        const sumRule = String((rules as { reviewSummaryUrl?: string | null }).reviewSummaryUrl ?? '').trim();
        let sumUrl = '';
        if (sumRule) {
          try {
            sumUrl = new URL(sumRule, url).toString();
          } catch {
            sumUrl = '';
          }
        }
        let html = '';
        let base = url;
        if (sumUrl) {
          const r = await fetch(`http://127.0.0.1:${port}/api/proxy?u=${encodeURIComponent(sumUrl)}&sid=${encodeURIComponent(sid)}`);
          if (!r.ok) throw new Error(`取页失败 HTTP ${r.status}`);
          html = await r.text();
          base = sumUrl;
        } else {
          const out = (await hub.run('content', sid, {
            action: 'content',
            id: JSON.stringify({
              chapterUrl: url,
              title: String(req.body?.title ?? ''),
              wantRaw: true,
            }),
          })) as { rawHtml?: string };
          html = String(out?.rawHtml ?? '');
          if (!html) throw new Error('取不到含段评的正文（该源未返回 rawHtml，且没有 reviewSummaryUrl）');
        }
        return { ok: true, ...(await reviewSummaryOf(html, rules as never, base)) };
      } catch (e) {
        return reply.code(500).send({ error: e instanceof Error ? e.message : String(e) });
      }
    },
  );

  /**
   * **批量正文**（`#979` 收尾）：仅单文件 JS 源（`getContentBatch`）支持；
   * 其它引擎返回 501，调用方据此退回「逐章 content」。
   */
  app.post<{
    Params: { id: string };
    Body: { bookUrl?: string; name?: string; chapters?: Array<{ url: string; title?: string; index?: number }> };
  }>('/api/sources/:id/content-batch', async (req, reply) => {
    const sid = String(req.params.id ?? '');
    // R117（F-25）：书评链路要读 jsLib/mainJs/ruleReview ⇒ 用完整 raw（lite 版没有这些）
    const src = hub.fullSource(sid) as { raw?: unknown } | undefined;
    const raw = (src?.raw ?? {}) as { mainJs?: string };
    if (typeof raw.mainJs !== 'string' || !/function\s+getContentBatch\s*\(/.test(raw.mainJs)) {
      return reply.code(501).send({ error: '该源不支持批量正文（getContentBatch）' });
    }
    try {
      const out = await hub.run('contentBatch', sid, {
        action: 'contentBatch',
        id: JSON.stringify({
          bookUrl: String(req.body?.bookUrl ?? ''),
          name: String(req.body?.name ?? ''),
          chapters: Array.isArray(req.body?.chapters) ? req.body!.chapters : [],
        }),
      });
      return { ok: true, ...(out as unknown as Record<string, unknown>) };
    } catch (e) {
      return reply.code(500).send({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  app.post<{
    Params: { id: string };
    Body: { chapterUrl?: string; paraIndex?: number; paraData?: string; reviewId?: string; page?: number };
  }>('/api/sources/:id/review/replies', async (req, reply) => {
    const sid = String(req.params.id ?? '');
    // R117（F-25）：书评链路要读 jsLib/mainJs/ruleReview ⇒ 用完整 raw（lite 版没有这些）
    const src = hub.fullSource(sid) as { raw?: unknown } | undefined;
    const raw = (src?.raw ?? {}) as {
      mainJs?: string; jsLib?: string; bookSourceUrl?: string; bookSourceName?: string;
    };
    if (!sourceDeclaresFn(raw, 'getReviewReplies')) {
      return { ok: true, replies: { items: [] } }; // 可选能力：没有就空，不报错
    }
    try {
      const out = await hub.run('reviewReplies', sid, {
        action: 'reviewReplies',
        id: JSON.stringify({
          chapterUrl: String(req.body?.chapterUrl ?? ''),
          paraIndex: Number(req.body?.paraIndex ?? 1) || 1,
          paraData: String(req.body?.paraData ?? ''),
          reviewId: String(req.body?.reviewId ?? ''),
          page: Number(req.body?.page ?? 1) || 1,
        }),
      });
      return { ok: true, replies: out };
    } catch (e) {
      return reply.code(500).send({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  app.post<{
    Params: { id: string };
    Body: { url?: string; chapterUrl?: string; paraIndex?: number; paraData?: string; page?: number };
  }>(
    '/api/sources/:id/review/detail',
    async (req, reply) => {
      const sid = String(req.params.id ?? '');
      const url = String(req.body?.chapterUrl ?? req.body?.url ?? '');
      if (!/^https?:\/\//i.test(url)) return reply.code(400).send({ error: 'BAD_URL' });
      // R117（F-25）：书评链路要读 jsLib/mainJs/ruleReview ⇒ 用完整 raw（lite 版没有这些）
      const src = hub.fullSource(sid) as { raw?: unknown } | undefined;
      const raw = (src?.raw ?? {}) as {
        ruleReview?: unknown; mainJs?: string; jsLib?: string;
        bookSourceUrl?: string; bookSourceName?: string;
      };
      const isJs = sourceDeclaresFn(raw, 'getReviewDetail');
      if (isJs) {
        try {
          const out = await hub.run(
            'reviewDetail',
            sid,
            {
              action: 'reviewDetail',
              id: JSON.stringify({
                chapterUrl: url,
                paraIndex: Number(req.body?.paraIndex ?? 1) || 1,
                paraData: req.body?.paraData ?? '',
                page: Number(req.body?.page ?? 1) || 1,
              }),
            },
          );
          return { ok: true, detail: out };
        } catch (e) {
          return reply.code(500).send({ error: e instanceof Error ? e.message : String(e) });
        }
      }
      const rules = raw.ruleReview;
      if (!rules) return reply.code(400).send({ error: '该源没有段评规则（ruleReview / getReviewDetail）' });
      try {
        const paraIndex = Number(req.body?.paraIndex ?? 1) || 1;
        const page = Number(req.body?.page ?? 1) || 1;
        /**
         * `#1077` 详情地址按段落键拼（`{{paraData}}` / `{{paraIndex}}` / `{{page}}`，见 core
         * `reviewDetailUrlOf`）。配了 `reviewDetailUrl` 的源，详情**不在章节页**——此前固定抓
         * 章节 URL，这类源永远拿不到详情；没配则回落章节 URL（老行为不变）。
         */
        const target =
          reviewDetailUrlOf(rules as never, {
            chapterUrl: url,
            key: String(req.body?.paraData ?? ''),
            paraIndex,
            page,
          }) || url;
        const port = process.env.PORT || '3100';
        const r = await fetch(`http://127.0.0.1:${port}/api/proxy?u=${encodeURIComponent(target)}&sid=${encodeURIComponent(sid)}`);
        if (!r.ok) throw new Error(`取页失败 HTTP ${r.status}`);
        const html = await r.text();
        return { ok: true, ...(await reviewDetailOf(html, rules as never, target)) };
      } catch (e) {
        return reply.code(500).send({ error: e instanceof Error ? e.message : String(e) });
      }
    },
  );
}
