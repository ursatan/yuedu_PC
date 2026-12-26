/**
 * 源分享路由簇（`#208` 直链上传 + 分享口令配置；批4 C4-10：从 `app.ts` **原样搬移**）。
 *
 * 覆盖（`printRoutes()` 顺序，1 段）：`GET/PUT/DELETE /api/share/direct-link`、
 * `POST /api/share/direct-link/test`。
 *
 * `shareDlConfig`（`<DATA_DIR>/direct-link-upload.json` 的实例）仍由 `app.ts` 构造并注入：
 * 源分享端点（`/api/sources/:id/share-passphrase`）用的是**同一个实例**，两处不能各建一份。
 */
import type { FastifyInstance } from 'fastify';
import type { DirectLinkState, DirectLinkTestOutcome } from '@yuedu/core/contract';
import { parseDirectLinkUploadRules, validateDirectLinkUploadRule } from '@yuedu/core';
import { testDirectLinkRule } from '../../share-direct-link';
import type { DirectLinkUploadConfig } from '../../share-direct-link';

export interface ShareRoutesDeps {
  shareDlConfig: DirectLinkUploadConfig;
}

export function createShareRoutes(app: FastifyInstance, deps: ShareRoutesDeps) {
const { shareDlConfig } = deps;

function registerShare(): void {
/** 当前生效规则 + 是否自定义 + 内置 3 条 */
app.get('/api/share/direct-link', async (): Promise<DirectLinkState> => shareDlConfig.getState());

/**
 * 保存自定义规则。body 三选一（都指向「一条规则」）：
 *  - 规则本体 `{ uploadUrl, downloadUrlRule, summary, compress, expiryDate }`
 *  - `{ rule: {...} }`
 *  - `{ paste: "<json 文本>" }`（界面「粘贴规则」入口；容忍 `//` 注释与尾逗号）
 */
app.put<{ Body: unknown }>('/api/share/direct-link', async (req, reply) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  let candidate: unknown = body;
  if (typeof body['paste'] === 'string') {
    const parsed = parseDirectLinkUploadRules(body['paste']);
    if (!parsed.ok) return reply.code(400).send({ error: 'RULE_INVALID', message: parsed.error });
    if (parsed.rules.length !== 1) {
      return reply.code(400).send({ error: 'RULE_INVALID', message: `粘贴内容里有 ${parsed.rules.length} 条规则，请只留一条` });
    }
    candidate = parsed.rules[0];
  } else if (body['rule'] !== undefined) {
    candidate = body['rule'];
  }
  const v = validateDirectLinkUploadRule(candidate);
  if (!v.ok) return reply.code(400).send({ error: 'RULE_INVALID', message: v.error });
  shareDlConfig.putConfig(v.rule);
  return shareDlConfig.getState() satisfies DirectLinkState;
});

/** 删除自定义规则 ⇒ 回落内置第 1 条 */
app.delete('/api/share/direct-link', async (): Promise<DirectLinkState> => {
  shareDlConfig.delConfig();
  return shareDlConfig.getState();
});

/**
 * 「测试」上传（对齐上游配置对话框左下角）：用 `test.json` + `{}` 发一次。
 * body 可带 `rule` 试一条尚未保存的规则；不带则试当前生效规则。
 * ⚠️ 与上游一致：**失败也回 200**（`{ok:false,error}`）——「测试」的语义是「报告结果」，
 * 不是「提交失败」；回 4xx/5xx 会让前端把它当网络错误。
 */
app.post<{ Body: { rule?: unknown } }>('/api/share/direct-link/test', async (req, reply) => {
  const body = (req.body ?? {}) as { rule?: unknown };
  let rule = shareDlConfig.getRule();
  if (body.rule !== undefined) {
    const v = validateDirectLinkUploadRule(body.rule);
    if (!v.ok) return reply.code(400).send({ error: 'RULE_INVALID', message: v.error });
    rule = v.rule;
  }
  try {
    return { ok: true, result: await testDirectLinkRule(rule) } satisfies DirectLinkTestOutcome;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) } satisfies DirectLinkTestOutcome;
  }
});
}

return { registerShare };
}
