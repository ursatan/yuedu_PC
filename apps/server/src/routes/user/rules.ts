/**
 * 用户数据「搜索历史 / 净化规则 / 高亮规则 / 字典规则」（Task5 二次拆分：从 `user-data.ts` 原样搬移）。
 *
 * 导入预览（`replace-rules/import-preview`）走注入的 `resolveImportInput`（`app.ts` 唯一实现，
 * 含 TVBox 多仓展开）。逐字搬移，判据与错误码不改。
 */
import type { FastifyInstance } from 'fastify';
import {
  emptyHighlightRule, emptyReplaceRule, newHighlightRuleUuid, highlightRuleIsValid,
  parseReplaceRuleImport, type HighlightRule, type DictRule, type ReplaceRule,
  type SearchHistoryEntry,
} from '@yuedu/core';
import type { ReplaceRuleImportPreview } from '@yuedu/core/contract';
import { qNum, stripUndefined } from './shared';
import type { UserDataRoutesDeps } from './shared';

export function registerRulesRoutes(app: FastifyInstance, deps: UserDataRoutesDeps): void {
  const { userStoreOr503, resolveImportInput } = deps;

/* ---------------- 搜索历史（服务端，跨端可用） ---------------- */

app.get<{ Querystring: { limit?: string } }>('/api/user/search-history', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const limit = qNum(req.query.limit);
  const list = await store.listSearchHistory(limit);
  return { total: list.length, history: list } satisfies { total: number; history: SearchHistoryEntry[] };
});

app.post<{ Body: { word?: string } }>('/api/user/search-history', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const word = String(req.body?.word ?? '').trim();
  if (!word) return reply.code(400).send({ error: 'WORD_REQUIRED' });
  const row = await store.recordSearch(word);
  return { ok: !!row, entry: row };
});

app.delete<{ Querystring: { word?: string; all?: string } }>('/api/user/search-history', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const word = String(req.query.word ?? '').trim();
  if (word && !req.query.all) return { ok: await store.deleteSearchHistory(word), word };
  return { ok: true, cleared: await store.clearSearchHistory() };
});

/* ---------------- 净化规则 ---------------- */

app.get('/api/user/replace-rules', async (_req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const list = await store.listReplaceRules();
  return { total: list.length, rules: list };
});

app.put<{ Body: Partial<ReplaceRule> }>('/api/user/replace-rules', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const b = stripUndefined((req.body ?? {}) as Record<string, unknown>);
  const id = typeof b['id'] === 'number' ? (b['id'] as number) : Date.now();
  const rule: ReplaceRule = { ...emptyReplaceRule(id), ...(b as Partial<ReplaceRule>), id };
  await store.upsertReplaceRule(rule);
  return { ok: true, id: rule.id };
});

app.delete<{ Querystring: { id?: string } }>('/api/user/replace-rules', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const id = qNum(req.query.id);
  if (id === undefined) return reply.code(400).send({ error: 'ID_REQUIRED' });
  return { ok: await store.deleteReplaceRule(id), id };
});

// `#266` 导入预览（**不写任何状态**）：text 直传；URL 由服务端抓取（绕开浏览器 CORS）。
// 解析与规范化在 @yuedu/core 的 parseReplaceRuleImport（与前端预览、提交共用同一份实现）。
// ★ 判重不在这里做：规则的写权威在前端 store（upsert → reconcile），
//   「新增/重复」分类由前端对照现有库 + 批内去重完成，提交也由前端走既有 upsert 路径。
app.post<{ Body: { text?: string; url?: string } }>('/api/user/replace-rules/import-preview', async (req, reply) => {
  const got = await resolveImportInput(req.body);
  if (!got.ok) return reply.code(400).send({ error: got.error });
  return { ...parseReplaceRuleImport(got.text), bytes: Buffer.byteLength(got.text, 'utf-8') } satisfies ReplaceRuleImportPreview;
});

/* ---------------- 高亮规则（`#262`：上游 HighlightRule 全链路） ---------------- */

app.get('/api/user/highlight-rules', async (_req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const list = await store.listHighlightRules();
  return { total: list.length, rules: list };
});

app.put<{ Body: Partial<HighlightRule> }>('/api/user/highlight-rules', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const b = stripUndefined((req.body ?? {}) as Record<string, unknown>);
  const base = emptyHighlightRule(typeof b['id'] === 'number' && b['id'] > 0 ? b['id'] : Date.now());
  const rule: HighlightRule = { ...base, ...(b as Partial<HighlightRule>) };
  // ★ uuid 是导入合并的判据（上游按 uuid.lowercase() 对齐）—— 缺失/非法就地补一个
  rule.uuid = /^[0-9a-fA-F-]{36}$/.test(String(rule.uuid ?? '')) ? String(rule.uuid) : newHighlightRuleUuid();
  if (!highlightRuleIsValid(rule)) {
    return reply.code(400).send({ error: 'INVALID_RULE', detail: 'pattern 为空，或正则无法编译' });
  }
  await store.upsertHighlightRule(rule);
  // ★ 响应必须回**实际入库**的 id，不能回请求里的：body id<=0 时走存储层 AUTOINCREMENT、
  //   uuid 冲突更新时本地 id 沿用（请求里的 id 会被忽略）—— 探针 #262 A1/A3 抓的正是这两处回显错。
  const saved = (await store.listHighlightRules())
    .find((x) => x.uuid.toLowerCase() === rule.uuid.toLowerCase());
  return { ok: true, id: saved ? saved.id : rule.id, uuid: rule.uuid };
});

app.delete<{ Querystring: { id?: string } }>('/api/user/highlight-rules', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const id = qNum(req.query.id);
  if (id === undefined) return reply.code(400).send({ error: 'ID_REQUIRED' });
  return { ok: await store.deleteHighlightRule(id), id };
});

/* ---------------- 字典规则（`#189`：此前只存前端 localStorage ⇒ 5173/3000 两个 origin 互不相通） ---------------- */

app.get('/api/user/dict-rules', async (_req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const list = await store.listDictRules();
  return { total: list.length, rules: list };
});

app.put<{ Body: Partial<DictRule> }>('/api/user/dict-rules', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const b = stripUndefined((req.body ?? {}) as Record<string, unknown>);
  const name = String(b['name'] ?? '').trim();
  if (!name) return reply.code(400).send({ error: 'NAME_REQUIRED', detail: '字典名是主键' });
  const rule: DictRule = {
    name,
    urlRule: String(b['urlRule'] ?? ''),
    showRule: String(b['showRule'] ?? ''),
    enabled: b['enabled'] !== false,
    sortNumber: typeof b['sortNumber'] === 'number' ? (b['sortNumber'] as number) : 0,
  };
  await store.upsertDictRule(rule);
  return { ok: true, name: rule.name };
});

app.delete<{ Querystring: { name?: string } }>('/api/user/dict-rules', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const name = String(req.query?.name ?? '').trim();
  if (!name) return reply.code(400).send({ error: 'NAME_REQUIRED' });
  return { ok: await store.deleteDictRule(name), name };
});
}
