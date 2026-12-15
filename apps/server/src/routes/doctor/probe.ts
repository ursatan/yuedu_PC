/**
 * 源医生「单字段试跑 / 选择器探针」（Task5 二次拆分：从 `doctor.ts` 原样搬移）。
 *
 * 判据全在 core（`diag/probe.ts`），本文件只做 IO 与错误归因；逐字搬移，文案不改。
 */
import type { FastifyInstance } from 'fastify';
import {
  SELF_FETCH_PLACEHOLDER, isSelfFetchingRule, probeField, probeSelector,
} from '@yuedu/core';
import type { DoctorRoutesDeps, DoctorSharedHelpers } from './shared';

export interface DoctorProbeRoutesDeps extends DoctorRoutesDeps, DoctorSharedHelpers {}

export function registerProbeRoutes(app: FastifyInstance, deps: DoctorProbeRoutesDeps): void {
  const { hub, fetchProbePage } = deps;

/**
 * **`#551` B：单字段试跑** —— 一条字段规则 + 一份内容 ⇒ 解出的值 / 命中数 / 耗时 / 失败码。
 *
 * 内容两条来路：`content`（前端粘贴，或「站点探查」取到的页面）优先；没有则 `url`（服务端代取，带源头）。
 * 判据全部在 core（`diag/probe.ts`），**与引擎同一个 `AnalyzeRule`** ⇒ 试跑结果 = 真跑结果。
 *
 * ⚠️ 诚实边界（别吹成「等于真跑」）：
 *   · `source` 绑定是**真桩**（`#553`：与引擎同一份 `makeSourceStub`），但两处**有意隔离**：
 *     `putConcurrent` 不改本进程限频表 · `getHeaderMap()` 给 `{}`（探针没有源 header/登录头上下文）。
 *     依赖 `this.getHeaderMap()` 里签名字段的脚本，试跑结果可能与真跑不同。
 *   · 脚本里的 `java.ajax` 走 L1 缺省同步 HTTP（探针不注入 ctx.http）⇒ 慢且会阻塞。
 */

app.post<{
  Body: {
    sourceId?: string;
    field?: string;
    rule?: string;
    content?: string;
    url?: string;
    cs?: string;
    baseUrl?: string;
    mode?: 'string' | 'list' | 'elements';
    isUrl?: boolean;
    /** `#555` 列表项作用域（行内字段：先取列表项，再逐项求值） */
    scopeRule?: string;
    scopeLimit?: number;
    /**
     * `#565` **预处理 init 规则**（`ruleBookInfo.init`）：详情字段的求值内容**先被 init 的
     * 结果替换**（引擎 `BookInfo.kt:58` 语义）。前端草稿态显式传；已存源可由服务端从
     * raw 自动补（见下方 field 前缀判定），老前端不传也不坏。
     */
    initRule?: string;
  };
}>('/api/doctor/probe', async (req, reply) => {
  const b = req.body ?? {};
  const rule = typeof b.rule === 'string' ? b.rule : '';
  if (!rule.trim()) return reply.code(400).send({ error: 'RULE_REQUIRED' });
  let content: string | undefined = typeof b.content === 'string' && b.content ? b.content : undefined;
  let baseUrl = typeof b.baseUrl === 'string' ? b.baseUrl : undefined;
  let fetched: { status?: number; error?: string } = {};
  if (!content && typeof b.url === 'string' && b.url.trim()) {
    const got = await fetchProbePage(b.url.trim(), b.sourceId, b.cs);
    if (got.error) return reply.code(502).send({ error: `FETCH_FAILED: ${got.error}` });
    content = got.content;
    baseUrl = got.baseUrl ?? b.url.trim();
    fetched = { status: got.status };
  }
  /**
   * `#561` **自取数规则不需要页面物料** —— 服务端是这条判据的唯一裁判。
   *
   * 七猫官方这类 API 源：`bookList` 是 `<js>` + `java.ajax`（自己请求接口），分类页本身 404。
   * 前端没有物料时过去直接被「先给试跑物料」挡死 ⇒ 用户看到「点击没有响应」，
   * 且**后续所有行内字段**（name/author…作用域 = bookList）全部连锁没法试跑。
   * 现在：没有物料且（规则或作用域）是自取数 JS ⇒ 服务端放行，用统一占位内容真跑
   * （那条 JS 不读页面内容，占位只为了让探针放行）；否则维持原判（NO_CONTENT）。
   */
  let selfFetch = false;
  if (!content) {
    const scopeRule = typeof b.scopeRule === 'string' ? b.scopeRule : '';
    if (isSelfFetchingRule(rule) || (scopeRule.trim() && isSelfFetchingRule(scopeRule))) {
      content = SELF_FETCH_PLACEHOLDER;
      selfFetch = true;
    }
  }
  const raw = b.sourceId ? (hub.sources.get(b.sourceId)?.raw as Record<string, unknown> | undefined) : undefined;
  /**
   * `#565` **init 预处理链自动接线**：`ruleBookInfo.*`（非 init 自己）的求值内容先被
   * `ruleBookInfo.init` 的结果替换（引擎同口径）。优先级：
   *   ① 前端显式传的 `initRule`（草稿态 —— 源还没存，服务端没有 raw）；
   *   ② 已存源从 `raw.ruleBookInfo.init` 补（老前端不传也能对上）。
   * init 自身不需要（它就是第一棒），空 init 等于没有。
   */
  const fieldPath = typeof b.field === 'string' ? b.field : '';
  let initRule = typeof b.initRule === 'string' ? b.initRule.trim() : '';
  if (!initRule && fieldPath.startsWith('ruleBookInfo.') && fieldPath !== 'ruleBookInfo.init') {
    const rawInit = raw?.['ruleBookInfo'] as { init?: unknown } | undefined;
    if (typeof rawInit?.init === 'string') initRule = rawInit.init.trim();
  }
  const r = await probeField({
    rule,
    content,
    ...(baseUrl ? { baseUrl } : {}),
    ...(b.mode ? { mode: b.mode } : {}),
    ...(b.isUrl ? { isUrl: true } : {}),
    ...(typeof b.scopeRule === 'string' && b.scopeRule.trim() ? { scopeRule: b.scopeRule } : {}),
    ...(typeof b.scopeLimit === 'number' ? { scopeLimit: b.scopeLimit } : {}),
    ...(initRule ? { initRule } : {}),
    ...(typeof raw?.['jsLib'] === 'string' ? { lib: raw['jsLib'] as string } : {}),
    // `#553`：交**原始 JSON** 即可，桩由 core 的 makeSourceStub 建（与引擎同一份）
    ...(raw ? { source: raw } : {}),
    ...(b.field ? { field: b.field } : {}),
  });
  // ⚠️ 不要再套一层 `ok:true` —— `r.ok` 就是试跑结论（「规则跑通了吗」），覆盖它等于撒谎
  return {
    ...r,
    ...(fetched.status !== undefined ? { fetchedStatus: fetched.status } : {}),
    ...(selfFetch ? { selfFetch: true } : {}),
  };
});

/**
 * **`#551` C：选择器探针** —— 命中数 + 元素样本 + **0 命中时的启发式候选**（纯规则，无 LLM）。
 *
 * 候选怎么来的（都写在返回值的 `why` 里，可复核）：
 *  ① 语法变体（去掉 `@attr` / 去 `##正则` / `class.x`⇄`.x` / 去索引）逐个真跑，报各自命中数；
 *  ② 仍 0 命中 ⇒ 页面统计：HTML 给 class 频次 top N，JSON 给键路径 `$.k` / `$.k[*]`。
 */
app.post<{
  Body: {
    sourceId?: string; selector?: string; content?: string; url?: string; cs?: string; baseUrl?: string;
    maxCandidates?: number;
    /** `#677` 样本条数 / 每条字符上限 / 值模式（见 core `SelectorProbeRequest`） */
    sampleLimit?: number; sampleMax?: number; valueMode?: boolean;
  };
}>('/api/doctor/selector-probe', async (req, reply) => {
  const b = req.body ?? {};
  const selector = typeof b.selector === 'string' ? b.selector : '';
  if (!selector.trim()) return reply.code(400).send({ error: 'SELECTOR_REQUIRED' });
  let content: string | undefined = typeof b.content === 'string' && b.content ? b.content : undefined;
  let baseUrl = typeof b.baseUrl === 'string' ? b.baseUrl : undefined;
  if (!content && typeof b.url === 'string' && b.url.trim()) {
    const got = await fetchProbePage(b.url.trim(), b.sourceId, b.cs);
    if (got.error) return reply.code(502).send({ error: `FETCH_FAILED: ${got.error}` });
    content = got.content;
    baseUrl = got.baseUrl ?? b.url.trim();
  }
  const raw = b.sourceId ? (hub.sources.get(b.sourceId)?.raw as Record<string, unknown> | undefined) : undefined;
  const r = await probeSelector({
    selector,
    content: content ?? '',
    ...(baseUrl ? { baseUrl } : {}),
    ...(typeof raw?.['jsLib'] === 'string' ? { lib: raw['jsLib'] as string } : {}),
    ...(typeof b.maxCandidates === 'number' ? { maxCandidates: b.maxCandidates } : {}),
    /**
     * `#677` 物料源码查看器：命中多少就回多少（旧默认只回 3 条 220 字，用户实测
     * 「命中 10 项，下面只显示 3 项」），并且开**值模式**（`img@src` / `a@text` 回取到的值，
     * 元素 HTML 另放 `htmlSamples` 供定位与二次匹配）。
     */
    ...(typeof b.sampleLimit === 'number' ? { sampleLimit: b.sampleLimit } : {}),
    ...(typeof b.sampleMax === 'number' ? { sampleMax: b.sampleMax } : {}),
    ...(b.valueMode === true ? { valueMode: true } : {}),
  });
  return { ...r };
});
}
