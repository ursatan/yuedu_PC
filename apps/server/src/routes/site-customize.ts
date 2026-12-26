/**
 * `#568` **P3 站点定制配置 API**（R47 从 `app.ts` **原样搬移**）。
 *
 * 语义要点：
 *  · `GET` 不带 `url` = 设置页列表；带 `url` = 阅读器打开某页时**一次拿到命中规则**
 *    （前端不必自己拉全表再匹配 —— 匹配口径只在 core 一份）。
 *  · `PUT` 空内容 = **删除**（UI「清空并保存」与「恢复默认」同义，见 store 注释）。
 *  · 写入成功后**无需重启**：阅读壳每次打开页面都读这份表。
 *
 * 注册位置不变（音频簇之后、TTS 之前）——`printRoutes` 顺序契约。
 */
import type { FastifyInstance } from 'fastify';
import type { SiteCustomize } from '@yuedu/core';
import type { SiteCustomizeStore } from '../site-customize-store';

export interface SiteCustomizeRoutesDeps {
  store: SiteCustomizeStore;
}

export function registerSiteCustomizeRoutes(app: FastifyInstance, deps: SiteCustomizeRoutesDeps): void {
  const { store } = deps;

  app.get<{ Querystring: { url?: string } }>('/api/site-customize', async (req) => {
    const url = String(req.query?.url ?? '').trim();
    return {
      items: store.list(),
      ...(url ? { match: store.match(url) } : {}),
    };
  });
  app.put<{ Body: Partial<SiteCustomize> }>('/api/site-customize', async (req, reply) => {
    const r = store.upsert(req.body ?? {});
    if (!r.ok) return reply.code(400).send({ error: r.error });
    console.log(`[yuedu] 站点定制已保存：${String(req.body?.host ?? '')}${r.item ? '' : '（空 ⇒ 已删除）'}`);
    return { ok: true, item: r.item };
  });
  app.delete<{ Querystring: { host?: string } }>('/api/site-customize', async (req) => {
    const ok = store.remove(req.query?.host);
    return { ok };
  });
}
