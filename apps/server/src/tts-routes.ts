/**
 * `#818` **TTS HTTP 路由**（B2 第一批；UI 留给后续会话）。
 *
 * 接口面（6 条，全部服务端）：
 * ```
 * GET    /api/tts/config      全局开关 + 默认引擎 + 引擎表（带 jsRule 标记，供 UI 默认折叠）
 * PUT    /api/tts/config      改全局开关 / 默认引擎
 * PUT    /api/tts/engines     新增或覆盖一条引擎（校验在 store → core，路由不重复判）
 * DELETE /api/tts/engines     删一条（默认引擎一并清空）
 * POST   /api/tts/segment     正文 → 朗读分段（纯逻辑，不出站）
 * POST   /api/tts/speak       一段文字 → 音频字节（失败带稳定 code）
 * ```
 * 「默认关」在这里的落点：`GET /api/tts/config` 首次就是 `{enabled:false, engines:[]}`；
 * `speak` 在全局关/引擎关/没选引擎时分别回 `TTS_DISABLED` / `TTS_ENGINE_DISABLED` / `TTS_ENGINE_NOT_FOUND`。
 */
import type { FastifyInstance, FastifyReply } from 'fastify';

import { isTtsJsRule, segmentTtsText } from '@yuedu/core';

import type { TtsService } from './tts-service';
import type { TtsStore } from './tts-store';

export interface TtsRouteDeps {
  store: TtsStore;
  service: TtsService;
}

/** 失败包（与 `/api/run` 的 `{error:{code,message,detail}}` 同形） */
function sendError(
  reply: FastifyReply,
  status: number,
  code: string,
  message: string,
  detail?: string,
): FastifyReply {
  return reply.code(status).send({ error: { code, message, ...(detail ? { detail } : {}) } });
}

export function registerTtsRoutes(app: FastifyInstance, deps: TtsRouteDeps): void {
  app.get('/api/tts/config', async () => {
    const cfg = deps.store.read();
    return {
      enabled: cfg.enabled,
      defaultEngineId: cfg.defaultEngineId,
      engines: cfg.engines.map((e) => ({ ...e, jsRule: isTtsJsRule(e.url) })),
    };
  });

  app.put<{ Body: { enabled?: unknown; defaultEngineId?: unknown } }>(
    '/api/tts/config',
    async (req, reply) => {
      const r = deps.store.setSettings(req.body ?? {});
      if (!r.ok) {
        const message = r.error === 'DEFAULT_ENGINE_NOT_FOUND'
          ? '默认引擎不存在（先保存引擎再选）'
          : '配置不合法';
        return sendError(reply, 400, r.error, message);
      }
      return { ok: true, config: r.config };
    },
  );

  app.put<{ Body: Record<string, unknown> }>('/api/tts/engines', async (req, reply) => {
    const r = deps.store.upsertEngine(req.body ?? {});
    if (!r.ok) {
      // 校验码（NAME_REQUIRED / URL_INVALID / HEADER_INVALID…）原样回给界面
      return sendError(reply, 400, r.error, r.message);
    }
    console.log(`[yuedu] TTS 引擎已保存：${r.engine.name}（enabled=${r.engine.enabled}）`);
    return { ok: true, engine: r.engine, jsRule: isTtsJsRule(r.engine.url) };
  });

  app.delete<{ Querystring: { id?: string } }>('/api/tts/engines', async (req, reply) => {
    const id = String(req.query?.id ?? '').trim();
    if (!id) return sendError(reply, 400, 'TTS_ENGINE_NOT_FOUND', '缺少 id');
    const ok = deps.store.removeEngine(id);
    if (!ok) return sendError(reply, 404, 'TTS_ENGINE_NOT_FOUND', `引擎不存在：${id}`);
    return { ok: true };
  });

  app.post<{ Body: { text?: unknown; maxChars?: unknown } }>('/api/tts/segment', async (req, reply) => {
    const r = segmentTtsText(String(req.body?.text ?? ''), { maxChars: Number(req.body?.maxChars) });
    if (!r.ok) {
      return sendError(reply, r.code === 'TTS_TEXT_TOO_LONG' ? 413 : 400, r.code, r.message);
    }
    return { ok: true, count: r.segments.length, segments: r.segments };
  });

  app.post<{
    Body: { engineId?: unknown; text?: unknown; speed?: unknown };
  }>('/api/tts/speak', async (req, reply) => {
    const out = await deps.service.speak({
      engineId: req.body?.engineId,
      text: req.body?.text,
      speed: req.body?.speed,
    });
    if (!out.ok) return sendError(reply, out.status, out.code, out.message, out.detail);
    return reply
      .header('content-type', out.contentType)
      // 合成结果不缓存（同一段文字每次音色/签名都可能不同）
      .header('cache-control', 'no-store')
      .send(out.audio);
  });
}
