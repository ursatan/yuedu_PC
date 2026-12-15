/**
 * 源医生「单字段试跑 / 选择器探针 / 物料」路由簇（批4 C4-2：从 `app.ts` **原样搬移**）。
 *
 * 这一簇是「发现页/详情页规则能不能跑」的唯一入口，链路是
 * `fetchProbePage`（同 `/api/proxy` 的网络通路）→ 撞盾则 `passChallengeViaBrowser` →
 * 规则求值全在 core（本文件只做 IO 与错误归因）。搬移纪律：逐字搬移，判据与文案不改。
 *
 * 依赖：`hub`（取源 raw）、`webRenderer`（渲染层）、`antibotPassPage`（过盾）、
 * `sourceProxyHeaders` / `sourceAllowsInsecureTls` / `proxyHttp`（与 `/api/proxy` 同一条通路）、
 * `PROXY_UA_MOBILE`（默认 UA）。
 */
import type { FastifyInstance } from 'fastify';
import type { EngineHub } from '@yuedu/facade';
import {
  SELF_FETCH_PLACEHOLDER, autoCorrectExploreRule, checkLoginUi, decodeBytes, defaultSearchKeyword,
  detectMaterialKind, detectResponseCharset, evalUrlTemplate, extractInlineJs, formatMaterial,
  isChallengePage, isSelfFetchingRule, makeProbeEnv, probeExplore, probeField, probeSelector,
  resolveMaterial, type createHttpClient,
} from '@yuedu/core';
import { MAX_ARTICLE_TRIES, RSS_MATERIAL_KEYWORD, resolveRssMaterial } from '../rss-material';
import type { createLayeredRenderer } from '../renderer';
import { detectRssSource, parseRssSortUrls } from '@yuedu/engine-rss';

export interface DoctorRoutesDeps {
  hub: EngineHub;
  webRenderer: ReturnType<typeof createLayeredRenderer>;
  /** 有头浏览器过盾（唯一实现，见 app.ts 头注） */
  antibotPassPage(url: string, sourceId: string, opts?: { openVerification?: boolean; background?: boolean }): Promise<{ html: string; via?: string; cleared?: boolean }>;
  sourceProxyHeaders(sid?: string): Promise<Record<string, string>>;
  sourceAllowsInsecureTls(sid?: string): boolean;
  proxyHttp: ReturnType<typeof createHttpClient>;
  PROXY_UA_MOBILE: string;
}

export function registerDoctorRoutes(app: FastifyInstance, deps: DoctorRoutesDeps): void {
  const { hub, webRenderer, antibotPassPage, sourceProxyHeaders, sourceAllowsInsecureTls, proxyHttp, PROXY_UA_MOBILE } = deps;

/* `#551` 源医生 v2-B/C：单字段试跑 + 选择器探针                         */
/* ------------------------------------------------------------------ */

/**
 * 试跑物料：**给 URL 就取页面**，走 `proxyHttp` + `sourceProxyHeaders`
 * —— 与 `/api/proxy` **同一条网络通路**（护栏/源头/Cookie/字符集解码全一致）。
 *
 * 为什么不另开一条裸 fetch：裸 fetch 正是「一页 60 张封面打满 NAT」这类自伤的来源，
 * 而且不带头 ⇒ 拿到的很可能是过闸页，试跑结果会指向完全错误的结论。
 *
 * ⚠️ **不渲染 JS**（`/api/sessions/render` 那档）：试跑是秒级交互，渲染是秒级~十秒级且要开浏览器。
 *    需要渲染后 DOM 的页面，请用户在「站点探查」里取到页面后**粘贴内容**进来。
 */
async function fetchProbePage(
  url: string,
  sid?: string,
  cs?: string,
  /**
   * `#1028` 列表页可能是 **POST**（Lofter 这类：`sortUrl` 尾巴带 `,{"method":"post","body":…}`）。
   * 只用于「自动取物料」这条链，默认仍是 GET —— 不传就等于旧的取页行为。
   */
  init?: { method?: 'GET' | 'POST'; body?: string; headers?: Record<string, string> },
): Promise<{ content?: string; baseUrl?: string; status?: number; error?: string }> {
  if (!/^https?:\/\//i.test(url)) return { error: 'BAD_URL（只支持 http/https）' };
  try {
    const srcHeaders = await sourceProxyHeaders(sid);
    const res = await proxyHttp.request(url, {
      ...(init?.method === 'POST' ? { method: 'POST' as const } : {}),
      ...(init?.body ? { body: init.body } : {}),
      headers: { 'User-Agent': PROXY_UA_MOBILE, Accept: '*/*', ...srcHeaders, ...(init?.headers ?? {}) },
      // `#428`：与主请求同一判据（源显式开了忽略 TLS ⇒ 探针同样放行）
      ...(sourceAllowsInsecureTls(sid) ? { allowInsecureTls: true } : {}),
      timeout: 20_000,
      // `#470`：一次性 arraybuffer（试跑要把整页喂给选择器，流式没有意义）
      responseType: 'arraybuffer',
      priority: 'low',
    });
    const buf = Buffer.from(res.body as ArrayBuffer);
    const type = String(res.headers?.['content-type'] ?? '');
    // `#439`：字符集判定/解码走 core 唯一实现（否则 GBK 页会整页變成 U+FFFD，试跑结论全错）
    const text = decodeBytes(buf, detectResponseCharset(buf, type, cs ?? ''));
    return { content: text, baseUrl: res.url || url, status: res.status };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * `#565` **撞盾后的浏览器过盾链**（无头 ⇒ 有头）—— 搜索试跑 / 动态取页共用一份。
 *
 * 为什么提出来：发现试跑（`#562`/`#564`）里已内联过同一套链，而**搜索试跑与取页没有**
 * ⇒ 用户实测 138阅读网「搜索试跑不过盾、发现试跑能过」——同一台机器两条路，说不通。
 * 提出来后发现试跑那两处也改调它（口径只有一份，不复制）。
 *
 * 口径与发现试跑逐条对齐：
 *  · 判据只看内容特征（`isChallengePage`），不看状态码（挑战页可能回 200/403/503）；
 *  · 先无头 `webRenderer`（便宜、看不见），无头仍挑战页/太短 ⇒ 有头 `antibotPassPage`
 *    （窗口在屏幕外，用户看不见；成功会把 cookie 回收进源 CookieJar ⇒ 后续静态直连）；
 *  · 成功判据用 `onlyVia` **收窄复查**（过盾后正文残留盾方脚本不算失败，`self-fetch.ts` 头注）；
 *  · 「太短」（<500 字）也算没渲出来（`#564`：清关会话 1.2s 快路径会给 39 字节半截 DOM）。
 *
 * @param via 最初静态页命中的盾特征（收窄复查用，见 `isChallengePage` 第二参）
 * @returns 过盾后的正文 + 途径；没过盾回 `{ html: '' }`（调用方按挑战页口径自己报）
 */
async function passChallengeViaBrowser(
  url: string,
  via: string,
  sid?: string,
): Promise<{ html: string; passVia: string }> {
  const tooSmall = (h: string): boolean => !h || h.length < 500;
  let html = await webRenderer(url, { ...(sid ? { sourceId: sid } : {}) }).catch(() => '');
  let passVia = '';
  if ((!html || isChallengePage(html, via).challenge || tooSmall(html)) && sid) {
    const pass = await antibotPassPage(url, sid, { openVerification: true }).catch(() => ({ html: '', via: '' }));
    if (pass.html && !isChallengePage(pass.html, via).challenge && !tooSmall(pass.html)) {
      html = pass.html;
      passVia = pass.via ?? '有头 Chromium 过盾';
    }
  }
  if (html && !isChallengePage(html, via).challenge && !tooSmall(html)) {
    // `#565` 标签别写死「无头」：webRenderer 命中 L3 常驻（**有头**会话，带着已回收的
    // 过盾 cookie）时也是这条路出来的 —— 138阅读网搜索试跑实测正是 L3 出的 115KB 正文。
    // 诊断文字要对得上真实来路，否则用户按提示去排查一个不存在的「无头」问题。
    return { html, passVia: passVia || '浏览器渲染层' };
  }
  return { html: '', passVia: '' };
}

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
/**
 * `#1061` diag 路径统一的「源变量」预置。
 *
 * 为什么必须有：地址/规则模板里 `{{String(source.variable) || "美女"}}` 是最常见的防空写法。
 * 上游 `BaseSource.getVariable()` 未设置时返回**空串**；而 diag 把源原始 JSON 当 `source`
 * 传进去时 `variable` 字段不存在 ⇒ `String(undefined)` = `"undefined"`（truthy）⇒ 兜底失效
 * （用户实测「国产黑料（优）」：取页地址成了 `…/vodsearch/…?wd=undefined`）。
 *
 * core `makeProbeEnv` 已经把「没有 variable」兜成空串；这里再把**落库值**灌进去，
 * 让配置过变量的源在试跑/取物料时与真跑一致。草稿源（未保存）没有可落库的值 ⇒ 空串。
 */
const diagVars = (sourceId?: string): Record<string, unknown> =>
  sourceId ? { sourceVariable: hub.getSourceVariable(sourceId) } : {};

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

/* ------------------------------------------------------------------ */
/* `#555` 试跑前置：连通测试 / 搜索试跑 / 登录界面静态解析               */
/* ------------------------------------------------------------------ */

/** 从 HTML 头 8KB 里取 `<title>`（探活回显用，取不到就空串） */
function titleOfHtml(html: string): string {
  const m = html.slice(0, 8192).match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? String(m[1]).replace(/\s+/g, ' ').trim().slice(0, 120) : '';
}

/**
 * 「这个页面像不像**被挡在门外**」的静态判据（只判形态，不下结论）。
 * 用户要的是「站点能通」，而通 ≠ 能用：反爬页/登录墙也是 200。
 */
function reachHints(html: string, status: number, finalUrl: string): string[] {
  const hints: string[] = [];
  if (status >= 400) hints.push(`HTTP ${status}：站点拒绝或页面不存在`);
  if (status >= 300 && status < 400) hints.push(`HTTP ${status}：被重定向（最终到 ${finalUrl}）`);
  const head = html.slice(0, 4096).toLowerCase();
  if (/just a moment|cf-challenge|__cf_chl|attention required/.test(head)) {
    hints.push('疑似 Cloudflare 挑战页（浏览器能过、服务端直取过不去）');
  }
  if (/请先登录|请登录后|登录后查看|需要登录/.test(html.slice(0, 20000))) {
    hints.push('页面含「请登录」字样：可能是登录墙，匿名访问取不到内容');
  }
  if (/验证码|captcha|人机验证/.test(html.slice(0, 20000))) {
    hints.push('页面含验证码/人机验证：直取会被拦');
  }
  if (/访问过于频繁|请求过于频繁|rate limit/i.test(html.slice(0, 20000))) {
    hints.push('页面提示访问频繁：限流中');
  }
  return hints;
}

/**
 * **连通测试**（用户 2026-10-21：`bookSourceUrl` 只是网址，只需要「站点能通」）。
 *
 * 与「试跑」的区别：这里**不做任何规则匹配**，只回答：状态码 / 最终 URL / 耗时 / 大小 /
 * 页面标题 / 是否疑似被挡（反爬页、登录墙、限流也可能是 200）。
 * 走与取页同一条通路（源 header + Cookie + 忽略 TLS 开关）⇒ 通不通的结论与真跑一致。
 */
app.post<{ Body: { url?: string; sourceId?: string; cs?: string } }>('/api/doctor/reach', async (req, reply) => {
  const url = String(req.body?.url ?? '').trim();
  if (!/^https?:\/\//i.test(url)) return reply.code(400).send({ error: 'BAD_URL（只支持 http/https）' });
  const sid = req.body?.sourceId;
  const t0 = Date.now();
  const srcHeaders = await sourceProxyHeaders(sid);
  try {
    const res = await proxyHttp.request(url, {
      headers: { 'User-Agent': PROXY_UA_MOBILE, Accept: 'text/html,application/xhtml+xml,*/*', ...srcHeaders },
      ...(sourceAllowsInsecureTls(sid) ? { allowInsecureTls: true } : {}),
      timeout: 20_000,
      responseType: 'arraybuffer',
      priority: 'low',
    });
    const buf = Buffer.from(res.body as ArrayBuffer);
    const type = String(res.headers?.['content-type'] ?? '');
    const text = decodeBytes(buf, detectResponseCharset(buf, type, req.body?.cs ?? ''));
    const finalUrl = res.url || url;
    return {
      ok: res.status < 400,
      status: res.status,
      finalUrl,
      ms: Date.now() - t0,
      bytes: buf.length,
      contentType: type,
      title: titleOfHtml(text),
      hints: reachHints(text, res.status, finalUrl),
    };
  } catch (e) {
    return {
      ok: false,
      status: 0,
      finalUrl: url,
      ms: Date.now() - t0,
      bytes: 0,
      contentType: '',
      title: '',
      error: e instanceof Error ? e.message : String(e),
      hints: ['请求本身失败（DNS / 连接 / TLS / 超时）—— 这不是规则问题'],
    };
  }
});

/** 搜索试跑返回的单页 */
interface SearchProbePage {
  page: number;
  status: number;
  /** 最终地址（跟过重定向之后） */
  url: string;
  /** 实际请求的地址（`#557`：求值后的 URL，和 `url` 区分开才看得出跳转） */
  requestUrl: string;
  method: string;
  bytes: number;
  title: string;
  /** 列表规则命中数（没给 bookList 则为 null） */
  listCount: number | null;
  /** 第一个列表项解出的书名（判断翻页是否真的换了内容） */
  firstItem: string;
  /** 是否作为「试跑物料」返回正文（`#557`：只有第 1 页给） */
  material: boolean;
  /** 页面文本（第 2 页起为空 —— 只验翻页，不作物料） */
  html: string;
  /** `#565` 这份内容是怎么取得的：`静态` / `无头浏览器渲染` / `有头 Chromium 过盾`（撞盾时区分） */
  via?: string;
}

/**
 * **搜索试跑**（用户 2026-10-21：默认关键词「我的」/ 有 checkKeyWord 用它；有 `{{page}}` 要能验翻页）。
 *
 * `#557` 起 URL **不再靠探针自己拼**：走 `evalUrlTemplate`（引擎同一套求值器，见该函数头注），
 * 所以这四种源写法都能真跑：`,{charset/method/body}` 尾巴、`<js>…</js>` 段、
 * `{{page}}` 表达式、相对路径。求不出来才回 `NEED_REAL_RUN`（**不猜 URL**）。
 *
 *  · 第 1 页：取页 + 在页面上跑 `bookList` 数命中、取第一项书名 ⇒ **正文作为后续试跑物料**；
 *  · 第 2 页：只验「能不能正常返回」（状态/字节/列表命中/首项是否与第 1 页不同）⇒ **不回正文**
 *    （用户 2026-10-21：「page=2 的页面只检测是否正确返回，不返回页面作为物料」）。
 */
app.post<{
  Body: {
    sourceId?: string;
    searchUrl?: string;
    keyword?: string;
    pages?: number;
    cs?: string;
    bookList?: string;
    /** 未保存草稿的源 URL（`sourceId` 缺省时用它做相对路径基准与 `{{baseUrl}}`） */
    bookSourceUrl?: string;
    /**
     * `#565` 未保存草稿的**源原始 JSON**（与 `material` 端点同款）：草稿没有 `sourceId` ⇒
     * 服务端拿不到 `jsLib` ⇒ 规则里的 `HJ_B` 之类直接 ReferenceError（黄金屋实测）。
     * 已存源仍走 `sourceId`（raw 以库里为准，防篡改）。
     */
    source?: Record<string, unknown>;
  };
}>('/api/doctor/search-probe', async (req, reply) => {
  const b = req.body ?? {};
  const raw = (b.sourceId
    ? (hub.sources.get(b.sourceId)?.raw as Record<string, unknown> | undefined)
    : undefined) ?? (b.source as Record<string, unknown> | undefined);
  const searchUrl = (typeof b.searchUrl === 'string' && b.searchUrl.trim()) || String(raw?.['searchUrl'] ?? '');
  if (!searchUrl.trim()) return reply.code(400).send({ error: 'NO_SEARCH_URL', message: '这个源没有搜索地址' });
  const ruleSearch = (raw?.['ruleSearch'] ?? {}) as Record<string, unknown>;
  const keyword = (typeof b.keyword === 'string' && b.keyword.trim()) || defaultSearchKeyword(ruleSearch['checkKeyWord']);
  const bookList = (typeof b.bookList === 'string' && b.bookList.trim()) || String(ruleSearch['bookList'] ?? '');
  const maxPages = Math.min(Math.max(Math.trunc(b.pages ?? 2), 1), 3);

  /**
   * `#557` 求值器：**引擎同一套**（`makeProbeEnv().env.jsEval` + `applyUrlRuleJs`）。
   * 用户 2026-10-21 报的四种 URL 之前都跑不了，根因是探针只做「静态三写法替换」：
   *  · `,{"charset":"gbk","method":"post","body":"…"}` —— 现在切尾巴 + body 也插值；
   *  · `<js>result = getServerHost() + "…"</js>` —— 现在真跑 JS 段（jsLib 的 `getServerHost` 可见）；
   *  · `{{page}}` —— 现在按 JS 表达式求值（`{{page == 1 ? "" : page + ".html"}}` 也算得出来）；
   *  · `page/{{page}}?s={{key}}` —— 现在按源 URL 绝对化。
   */
  const envBundle = makeProbeEnv({
    ...(String(raw?.['bookSourceUrl'] ?? b.bookSourceUrl ?? '').trim()
      ? { baseUrl: String(raw?.['bookSourceUrl'] ?? b.bookSourceUrl) }
      : {}),
    ...(typeof raw?.['jsLib'] === 'string' && raw['jsLib'] ? { lib: raw['jsLib'] as string } : {}),
    ...(raw ? { source: raw } : {}),
    vars: diagVars(b.sourceId),
  });
  const env = envBundle.env;
  const srcUrl = String(raw?.['bookSourceUrl'] ?? b.bookSourceUrl ?? '').trim();
  const bindOf = (p: number) => ({ $: '', result: '', key: keyword, page: p, baseUrl: srcUrl, ...(raw ? { source: raw } : {}) });
  const evalExpr = async (expr: string, b: { page: number; key: string }): Promise<unknown> =>
    env.jsEval(expr, { ...bindOf(b.page), key: b.key });
  const evalJsSegment = async (code: string, current: string): Promise<string | null> => {
    const v = await env.jsEval(code, { ...bindOf(1), result: current });
    return v == null ? null : String(v);
  };

  const hasPageTpl = /\{\{[^}]*\bpage\b[^}]*\}\}/i.test(searchUrl) || /<[^<>]*,[^<>]*>/.test(searchUrl);
  const optCharsetOf = (o: Record<string, unknown>): string | undefined =>
    typeof o['charset'] === 'string' ? (o['charset'] as string) : undefined;

  const pages: SearchProbePage[] = [];
  const problems: string[] = [];
  const resolved: { page: number; url: string; method: string; body?: string; charset?: string }[] = [];
  /**
   * `#565` 列表规则是否「自取数」—— 决定撞盾时**失败口径**：
   * 自取数源（黄金屋：规则里自己种 `__sc_clearance` 重抓）即使静态页是挑战页也能跑出列表，
   * 浏览器没过盾也不该判「源坏」；非自取数源（138阅读网）则必须过盾才有物料。
   */
  const selfFetchingBookList = isSelfFetchingRule(bookList);
  for (let p = 1; p <= Math.min(maxPages, hasPageTpl ? 2 : 1); p++) {
    const ev = await evalUrlTemplate(searchUrl, { keyword, page: p, baseUrl: srcUrl, evalExpr, evalJsSegment });
    if (ev.unresolved) {
      return {
        ok: false,
        code: 'NEED_REAL_RUN',
        message: `URL 构造失败：${ev.errors.join('；') || '含求值不了的占位符'}`,
        keyword,
        pageTemplate: hasPageTpl,
        pages: [],
        resolved,
      };
    }
    for (const e of ev.errors) problems.push(`第 ${p} 页：${e}`);
    const method = ev.method;
    const optCharset = optCharsetOf(ev.options);
    const optHeaders = (ev.options['headers'] ?? {}) as Record<string, string>;
    const reqBody = ev.body;
    resolved.push({ page: p, url: ev.url, method, ...(reqBody !== undefined ? { body: reqBody } : {}), ...(optCharset ? { charset: optCharset } : {}) });
    const srcHeaders = await sourceProxyHeaders(b.sourceId);
    try {
      const res = await proxyHttp.request(ev.url, {
        method: method as 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD',
        ...(reqBody !== undefined ? { body: reqBody } : {}),
        headers: {
          'User-Agent': PROXY_UA_MOBILE,
          Accept: 'text/html,application/xhtml+xml,*/*',
          ...(reqBody !== undefined && !Object.keys(optHeaders).some((k) => k.toLowerCase() === 'content-type')
            ? { 'content-type': 'application/x-www-form-urlencoded' }
            : {}),
          ...srcHeaders,
          ...optHeaders,
        },
        ...(sourceAllowsInsecureTls(b.sourceId) ? { allowInsecureTls: true } : {}),
        timeout: 20_000,
        responseType: 'arraybuffer',
        priority: 'low',
      });
      const buf = Buffer.from(res.body as ArrayBuffer);
      const type = String(res.headers?.['content-type'] ?? '');
      let text = decodeBytes(buf, detectResponseCharset(buf, type, b.cs ?? optCharset ?? ''));
      /**
       * `#565` **撞盾 ⇒ 浏览器过盾链**（与发现试跑同一套 `passChallengeViaBrowser`）。
       * 用户实测 138阅读网：搜索试跑静态取页撞 CF 盾 ⇒ 挑战页当物料 ⇒ 列表 0 命中，
       * 而「发现」tab 已能自动过盾 —— 补上这条链，两侧口径一致。
       * 自取数源（黄金屋）即使没过盾也保留静态页：列表规则自己种 cookie 重抓，照样跑得出。
       */
      let pageVia = '静态';
      let pageStatus = res.status;
      let pageBytes = buf.length;
      const chal0 = isChallengePage(text);
      if (chal0.challenge) {
        const pass = await passChallengeViaBrowser(ev.url, chal0.via ?? '站点安全校验', b.sourceId);
        if (pass.html) {
          text = pass.html;
          pageVia = pass.passVia;
          pageStatus = 200;
          pageBytes = Buffer.byteLength(text, 'utf8');
        } else {
          pageVia = `静态（挑战页：${chal0.via ?? '站点安全校验'}）`;
          if (selfFetchingBookList) {
            pageVia += '；浏览器未过盾，但列表规则自取数可自行过盾';
          } else {
            problems.push(
              `第 ${p} 页取到的是**挑战/校验页**（${chal0.via ?? '站点安全校验'}，HTTP ${res.status}）：` +
                '静态请求过不了盾，无头与有头浏览器层也都没过（这台机器没有完整 Chromium，或该盾需要真人交互）。' +
                '已尝试开内嵌验证窗 —— 在浮层里过一次验证（cookie 会存下来），再回来试跑；或勾选「动态取页」重试。',
            );
          }
        }
      }
      let listCount: number | null = null;
      let firstItem = '';
      if (bookList.trim()) {
        const pr = await probeField({
          rule: bookList,
          content: text,
          baseUrl: ev.url,
          mode: 'elements',
          ...(typeof raw?.['jsLib'] === 'string' ? { lib: raw['jsLib'] as string } : {}),
          ...(raw ? { source: raw } : {}),
        });
        listCount = pr.hitCount;
        if (pr.hitCount && pr.hitCount > 0) {
          // 第一项解出的书名：用它判「第 2 页是不是真的换了内容」
          const nameRule = String(ruleSearch['name'] ?? '');
          if (nameRule.trim()) {
            const nr = await probeField({
              rule: nameRule,
              content: text,
              baseUrl: ev.url,
              scopeRule: bookList,
              scopeLimit: 1,
              ...(typeof raw?.['jsLib'] === 'string' ? { lib: raw['jsLib'] as string } : {}),
              ...(raw ? { source: raw } : {}),
            });
            firstItem = nr.values[0] ?? '';
          }
          /**
           * 没有书名规则（未绑源 / 源没写 `name`）时，用**第一个列表项的元素片段**当身份：
           * 翻页判据只需要「两页首项不是一个东西」，不需要它是书名。
           * 前面加 `[片段]` 是为了让人一眼看出这不是书名（诚实标注来源）。
           */
          if (!firstItem) {
            const s0 = pr.samples[0] ?? '';
            if (s0) firstItem = `[片段] ${s0.replace(/\s+/g, ' ').slice(0, 60)}`;
          }
        }
      }
      /**
       * `#557` **只有第 1 页回正文**：它是「后续试跑物料」。
       * 第 2 页只用来验翻页（状态/字节/列表命中/首项），回 HTML 只会白撑前端内存 ——
       * 用户 2026-10-21 明说「page=2 的页面只检测是否正确返回，不返回页面作为物料」。
       */
      const CAP = 1_500_000;
      const material = p === 1;
      const html = material ? (text.length > CAP ? text.slice(0, CAP) : text) : '';
      pages.push({
        page: p,
        status: pageStatus,
        url: res.url || ev.url,
        requestUrl: ev.url,
        method,
        bytes: pageBytes,
        title: titleOfHtml(text),
        listCount,
        firstItem,
        material,
        html,
        via: pageVia,
      });
      if (pageStatus >= 400) problems.push(`第 ${p} 页 HTTP ${pageStatus}`);
      if (listCount === 0) problems.push(`第 ${p} 页列表规则 0 命中（搜索页取回来了但规则没匹配上）`);
    } catch (e) {
      problems.push(`第 ${p} 页请求失败：${e instanceof Error ? e.message : String(e)}`);
      pages.push({ page: p, status: 0, url: ev.url, requestUrl: ev.url, method, bytes: 0, title: '', listCount: null, firstItem: '', material: p === 1, html: '' });
    }
  }

  let paging: 'n/a' | 'advanced' | 'same' | 'unknown' = 'n/a';
  if (hasPageTpl && pages.length >= 2) {
    const a = pages[0];
    const c = pages[1];
    if (!a || !c || !a.status || !c.status) {
      // 有一页没取到 ⇒ 翻页**无法判定**（别说「一样」，也别默认「有效」）
      paging = 'unknown';
      problems.push('第 2 页没取到，翻页是否生效无法判定');
    } else {
      paging = a.firstItem && c.firstItem ? (a.firstItem === c.firstItem ? 'same' : 'advanced') : 'unknown';
      if (paging === 'same') problems.push('第 2 页首项与第 1 页相同：`{{page}}` 可能没生效（或站点忽略页码）');
      if (paging === 'unknown') problems.push('两页都取到了，但没法比较翻页：列表规则没命中内容');
    }
  }
  return {
    ok: pages.some((p) => p.status > 0 && p.status < 400) && problems.length === 0,
    keyword,
    method: resolved[0]?.method ?? 'GET',
    pageTemplate: hasPageTpl,
    paging,
    pages,
    problems,
    /** `#557` 每页实际请求的地址/方法/请求体 —— 「构造出来的是什么」要看得到，否则没法判断规则对错 */
    resolved,
  };
});

/**
 * **`#558` 试跑物料**：详情 / 目录 / 正文三 tab 的「不给地址就自动往上找」。
 *
 * 链条（用户口径，判据在 core `resolveMaterial`）：
 *   详情 ← 发现首个**有地址**的分类首页 → 首个 bookUrl；没有发现规则 ← 搜索（默认 key，第 1 页）
 *   目录 ← 详情页 tocUrl（没写就共用详情页地址） · 正文 ← 目录首章地址
 *
 * 服务端只做 IO：取页走 `fetchProbePage`（带源 header / Cookie / 字符集），其它全在 core。
 * 返回 `chain` 让人看清「这一页到底是怎么来的」—— 自动取错了，猜是猜不出来的。
 */
app.post<{
  Body: {
    sourceId?: string;
    source?: Record<string, unknown>;
    target?: 'detail' | 'toc' | 'content' | 'list' | 'article';
    url?: string;
    keyword?: string;
    bookSourceUrl?: string;
    cs?: string;
  };
}>('/api/doctor/material', async (req, reply) => {
  const b = req.body ?? {};
  const raw = b.sourceId ? (hub.sources.get(b.sourceId)?.raw as Record<string, unknown> | undefined) : b.source;
  if (!raw) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND', detail: '没有这个源，也没给 source' });
  const target = b.target ?? 'detail';
  /**
   * `#1028` **RSS 订阅源的两个 tab**（列表 / WEB_VIEW）也要「不给地址就自动取」：
   *  · `list`    = `sortUrl` 首个分类的首页（`{{page}}` 求值后；分类表由引擎 `home()` 算，
   *                `@js:` 型 sortUrl 与 singleUrl 都在引擎里处理，这里不重写语义）；
   *  · `article` = 列表第 1 篇文章的地址（由引擎 `category()` 首项的 `payload.link` 给）。
   */
  if (target === 'list' || target === 'article') {
    const src = b.sourceId ? hub.sources.get(b.sourceId) : undefined;
    if (b.sourceId && !src) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND', detail: '没有这个源' });
    /**
     * `#1047` **判据从「源类型」放宽到「源形状」**（用户 2026-12-12：RSS 源点「🔗 自动取列表页」
     * 一律 HTTP 400，而前端只显示状态码，看不出为什么）。
     *
     * 旧实现只认 `src.kind === 'rss'`：类型位与规则形状一旦不一致（库里的 `kind` 是导入时
     * `detect()` 算的，规则后来被改写 / 早期 bundle 落库），这条路就直接 400 —— 但**能不能取
     * 列表页只取决于 raw 里有没有 `sourceUrl` / `sortUrl` / `ruleArticles` 这些字段**。
     * 现在：`kind` 是 rss、或 raw 认得出是订阅源 ⇒ 都放行；真不是 RSS 才报错，且把
     * 实际类型写进 `detail`（用户能据此判断是自己选错源，还是数据有问题）。
     */
    const looksRss = detectRssSource(raw) || typeof raw['sourceUrl'] === 'string';
    if (src && src.kind !== 'rss' && !looksRss) {
      return reply.code(400).send({
        error: 'BAD_TARGET_KIND',
        detail: `自动取列表/文章页只对 RSS 订阅源开放（该源是 ${src.kind}，且规则里没有 sourceUrl）`,
      });
    }
    const sourceUrl = String(raw['sourceUrl'] ?? '').trim();
    const sortUrl = String(raw['sortUrl'] ?? '');
    const keywordIn = typeof b.keyword === 'string' && b.keyword.trim() ? b.keyword.trim() : '';
    const notes: string[] = [];
    /** 分类表：引擎算（含 `@js:` sortUrl / singleUrl）；算不出时退回 sortUrl 原文切分 */
    let categories: Array<{ name: string; url: string }> = [];
    if (b.sourceId && src) {
      try {
        const home = await hub.home(b.sourceId);
        categories = (home.filters ?? [])
          .flatMap((f) => (f.options ?? []).map((o) => ({ name: String(o.name ?? ''), url: String(o.value ?? '') })))
          .filter((c) => c.url.trim());
      } catch (e) {
        notes.push(`分类表没算出来（${e instanceof Error ? e.message : String(e)}），已退回 sortUrl 原文切分`);
      }
    }
    if (!categories.length && sortUrl.trim()) {
      categories = parseRssSortUrls(sortUrl, sourceUrl).map(([name, url]) => ({ name, url }));
    }
    /** `#1028` 一次请求建一次源桩（`{{…}}` 求值与字段试跑同一套） */
    const probeEnv = makeProbeEnv({
      ...(sourceUrl ? { baseUrl: sourceUrl } : {}),
      ...(typeof raw['jsLib'] === 'string' && raw['jsLib'] ? { lib: raw['jsLib'] as string } : {}),
      source: raw,
      vars: diagVars(b.sourceId),
    });
    const r = await resolveRssMaterial({
      target,
      ...(typeof b.url === 'string' && b.url.trim() ? { url: b.url.trim() } : {}),
      sourceUrl,
      ...(keywordIn ? { keyword: keywordIn } : {}),
      categories,
      searchUrl: String(raw['searchUrl'] ?? ''),
      singleUrlOnly: raw['singleUrl'] === true,
      /**
       * `#1028` 地址里的 `{{…}}` 要**真跑 JS**（`sortUrl` 常见 `{{String(source.variable) || "美女"}}`）：
       * 用与字段试跑同一套源桩，否则那类源会被判成「地址为空」。
       */
      evalExpr: (expr, bind) =>
        probeEnv.env.jsEval(expr, {
          $: '',
          result: '',
          key: bind.key,
          page: bind.page,
          baseUrl: bind.baseUrl || sourceUrl,
          /**
           * `#1061` 这里要传**源桩**而不是 raw：模板里的 `source.variable` 是 bean 属性
           * （等价 `getVariable()`，未配置为空串）。传 raw 时它是 `undefined` ⇒
           * `{{String(source.variable) || "美女"}}` 变成 `"undefined"`（用户实测）。
           */
          source: probeEnv.env.sourceData ?? raw,
        }),
      ...(b.sourceId
        ? {
            /**
             * `#1028` 文章**候选**（不是「第一篇」）：首篇常是镜像/失效页，交给取页链逐个试。
             * 语义仍在引擎：分类走 `category()`、搜索走 `search()`，这里只取前几项。
             */
            articleCandidates: async (catRaw: string, from: 'category' | 'search') => {
              const list = from === 'search'
                ? await hub.search(b.sourceId!, keywordIn || RSS_MATERIAL_KEYWORD, 1)
                : await hub.category(b.sourceId!, { explore: catRaw }, 1);
              return (list.items ?? [])
                .slice(0, MAX_ARTICLE_TRIES)
                .map((it) => {
                  const row = it as { title?: unknown; payload?: { link?: unknown } };
                  return { url: String(row.payload?.link ?? '').trim(), ...(row.title ? { title: String(row.title) } : {}) };
                })
                .filter((c) => c.url);
            },
          }
        : {}),
      fetch: async (url, init) => fetchProbePage(url, b.sourceId, b.cs, init),
    });
    if (notes.length) r.errors.unshift(...notes);
    return {
      ok: r.ok,
      target: r.target,
      url: r.url,
      content: r.content,
      bytes: Buffer.byteLength(r.content, 'utf8'),
      kind: detectMaterialKind(r.content),
      chain: r.chain,
      errors: r.errors,
      ...(r.keyword ? { keyword: r.keyword } : {}),
      ms: r.ms,
    };
  }
  if (!['detail', 'toc', 'content'].includes(target)) {
    return reply.code(400).send({ error: 'BAD_TARGET', detail: 'target 只支持 detail / toc / content / list / article' });
  }
  const srcUrl = String(raw['bookSourceUrl'] ?? b.bookSourceUrl ?? '').trim();
  const r = await resolveMaterial({
    target,
    ...(typeof b.url === 'string' && b.url.trim() ? { url: b.url.trim() } : {}),
    ...(typeof b.keyword === 'string' && b.keyword.trim() ? { keyword: b.keyword } : {}),
    ...(typeof raw['jsLib'] === 'string' && raw['jsLib'] ? { lib: raw['jsLib'] as string } : {}),
    ...(srcUrl ? { baseUrl: srcUrl } : {}),
    source: raw,
    // `#1061` 源变量（`{{String(source.variable) || "…"}}` 的取值来源；草稿源为空串）
    ...(b.sourceId ? { sourceVariable: hub.getSourceVariable(b.sourceId) } : {}),
    // 取页带源上下文（header / cookie / 字符集），与「取页」按钮同一条通路
    fetch: async (url: string) => {
      const got = await fetchProbePage(url, b.sourceId, b.cs);
      /**
       * `#562` **取到挑战页 ⇒ 自动拉一次浏览器渲染**：详情/目录/正文的物料同样可能撞盾
       * （138阅读网这类），过去只能拿到「0 命中」这种误导结论。渲染过盾成功就用渲染后的正文；
       * 失败如实回挑战页（物料链会按挑战页措辞报错，不甩锅给规则）。
       */
      const chalVia = isChallengePage(got.content ?? '').via;
      if (got.content && chalVia) {
        // `#564` 先无头、仍挑战页则上**有头**常驻会话（138阅读网这类 CF 盾只有有头过得去）；
        // 复查只认**最初那条特征**（过盾后的正文里可能残留盾方脚本引用）
        const html = await webRenderer(url, { ...(b.sourceId ? { sourceId: b.sourceId } : {}) }).catch(() => '');
        const ok = (h: string): boolean => !!h && !isChallengePage(h, chalVia).challenge && h.length >= 500;
        if (ok(html)) return { content: html, status: 200, baseUrl: got.baseUrl ?? url };
        if (b.sourceId) {
          const pass = await antibotPassPage(url, b.sourceId, { openVerification: true }).catch(() => ({ html: '', via: '' }));
          if (ok(pass.html)) return { content: pass.html, status: 200, baseUrl: got.baseUrl ?? url };
        }
      }
      return { content: got.content, status: got.status, error: got.error, baseUrl: got.baseUrl };
    },
  });
  return {
    ok: r.ok,
    target: r.target,
    url: r.url,
    /** 物料正文（未格式化；前端拿到后自己决定要不要美化 —— 美化会动空白，得是用户的动作） */
    content: r.content,
    bytes: Buffer.byteLength(r.content, 'utf8'),
    kind: r.kind,
    chain: r.chain,
    errors: r.errors,
    ...(r.keyword ? { keyword: r.keyword } : {}),
    ms: r.ms,
  };
});

/**
 * **`#558` 物料格式化**：自动识别 json / html / 文本。
 *
 * 放服务端而不是前端各写一份：判据只有 core 一份（`formatMaterial`）——
 * 「JSON 只重排缩进」「HTML 跳过 script/pre」这两条一旦前端自己实现就会漂移，
 * 而漂移的后果是**改坏物料**（往 `<script>` 里插换行会打断 JS 字符串）。
 */
app.post<{
  /**
   * `#681` `kind` 加了 `css` / `js`：自动判定只认 html/json（见 core `detectMaterialKind` 注释），
   * CSS/JS 必须由调用方显式指定（物料查看器有「自动/HTML/CSS/JS/JSON」选择）。
   */
  Body: { text?: string; kind?: 'html' | 'json' | 'css' | 'js' | 'text' };
}>('/api/doctor/format', async (req) => {
  const b = req.body ?? {};
  const r = formatMaterial(String(b.text ?? ''), b.kind);
  return { ok: true, text: r.text, kind: r.kind, changed: r.changed, ...(r.note ? { note: r.note } : {}) };
});

/**
 * **`loginUi` 规则校验**（`#557`；`#555` 的「静态解析 + 排版预览」已被它取代）。
 *
 * 用户 2026-10-21 的第二轮要求：预览**只给代码 + 校验**，要能回答
 *  「能不能按规则预期显示 / 有没有括号逗号问题 / 按钮 action 的函数在不在」；
 *  渲染一遍反而看不出该改哪里。判据全在 core `checkLoginUi`（JSON v1 数组是主流形态，
 *  语料 37 个 loginUi 里 28 个是 JSON 数组 —— 旧实现只解析 HTML，等于对这 28 个什么都没说）。
 *
 *  `loginUrl` / `loginCheckJs` 不单独给按钮（用户明说移除）：它们的源码在这里只当
 *  「action 函数定义的来源」用，取回来做静态检查。
 */
app.post<{
  Body: { sourceId?: string; loginUi?: string; loginUrl?: string; loginCheckJs?: string; jsLib?: string };
}>('/api/doctor/login-ui', async (req) => {
  const b = req.body ?? {};
  const raw = b.sourceId ? (hub.sources.get(b.sourceId)?.raw as Record<string, unknown> | undefined) : undefined;
  const pick = (key: string, given?: string): string =>
    typeof given === 'string' && given.trim() ? given : String(raw?.[key] ?? '');
  const uiRaw = pick('loginUi', b.loginUi);
  const loginJs = pick('loginUrl', b.loginUrl);
  const checkJs = pick('loginCheckJs', b.loginCheckJs);
  const jsLib = pick('jsLib', b.jsLib);
  const srcUrl = String(raw?.['bookSourceUrl'] ?? '').trim();

  let check = checkLoginUi({ raw: uiRaw, loginJs, checkJs, jsLib });

  /**
   * 脚本形态（`@js:`/`<js>`）：行由脚本产出，静态一行也看不到 ⇒ **代跑一次**再校验。
   * 用的是字段试跑同一个源桩（`makeProbeEnv`），binding 与引擎 `loginUi(state)` 同面。
   */
  if (check.needEval && check.kind === 'script') {
    const code = extractInlineJs(uiRaw);
    if (!code) {
      check.problems.push({ code: 'LOGINUI_SCRIPT', message: '脚本形态但取不出脚本内容（`@js:`/`<js>` 包裹不完整）', fixable: false });
    } else {
      try {
        const { env } = makeProbeEnv({
          ...(srcUrl ? { baseUrl: srcUrl } : {}),
          ...(jsLib ? { lib: jsLib } : {}),
          ...(raw ? { source: raw } : {}),
          vars: {},
        });
        const v = await env.jsEval(code, { $: '', infoMap: {}, key: '', page: 1, ...(raw ? { source: raw } : {}) });
        const text = typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v);
        if (!text.trim()) {
          check.problems.push({ code: 'LOGINUI_SCRIPT_EMPTY', message: '脚本跑完了但没返回内容（应返回 JSON 数组文本）', fixable: false });
        } else {
          const inner = checkLoginUi({ raw: text, loginJs, checkJs, jsLib });
          check = { ...inner, kind: 'script', raw: uiRaw, evaluated: text, needEval: true };
        }
      } catch (e) {
        check.problems.push({
          code: 'LOGINUI_SCRIPT_ERR',
          message: `脚本求值失败：${e instanceof Error ? e.message : String(e)}（真跑同样会失败，除非它依赖登录态）`,
          fixable: false,
        });
      }
    }
  }

  const hints = [...check.hints];
  if (!loginJs.trim()) hints.push('这个源没有 loginUrl 脚本：按钮的 action 无处可调（只能用绝对 URL 那种 action）');
  if (!checkJs.trim()) hints.push('没有登录校验 JS：登录是否成功只能看 Cookie 有没有变化（引擎不判成功与否）');
  return { ...check, hints };
});

/**
 * **`#556` 动态取页**：走**引擎同一份渲染器**（`ctx.webRenderer`，见 `renderer.ts` 头注的分层表）。
 *
 * 为什么必须有这个按钮（用户 2026-10-21）：「取页」拿的是**原始响应**（等价 L1 静态抓取），
 * 懒加载列表 / `document.write` / SPA 的 `#app` 空壳都取不到内容；这些页面的规则怎么改都是 0 命中。
 * 此时要的是「渲染后的 DOM」，而引擎本来就有这条路（URL 尾巴 `,{"webView":true}` 走 `webRenderer`）。
 *
 * ⚠️ 边界（如实写在返回里，不假装等价）：
 *  · 渲染是**秒级~十秒级**且会开浏览器（L2 无头 / L3 CDP / L4 桌面桥），与「试跑」的秒级交互不同；
 *  · 分层由 `createLayeredRenderer` 决定，`layers` 报的是**当前可用层**，不是这次实际命中哪层
 *    （L2/L3 内部不回报层号；不编一个「用了 L3」的假数字）；
 *  · 与真跑的唯一差异是**没有该源的 Cookie/登录态**（除非服务端已有该源的常驻会话，`sourceId` 会带进去）。
 */
app.post<{
  Body: {
    url?: string;
    sourceId?: string;
    /** 渲染后是否再跑一次选择器（直接回答「动态取页之后命中了吗」） */
    selector?: string;
    /** 页面内注入脚本（Legado `webJs`） */
    webJs?: string;
    /** L3/L4 的额外等待（L2 dump-dom 不支持，见 `core/net/render.ts`） */
    delayMs?: number;
  };
}>('/api/doctor/fetch-page', async (req, reply) => {
  const b = req.body ?? {};
  const url = String(b.url ?? '').trim();
  if (!/^https?:\/\//i.test(url)) return reply.code(400).send({ error: 'BAD_URL（只支持 http/https）' });
  const t0 = Date.now();
  let html = '';
  /** `#565` 最终内容是经哪条路拿到的（空 = 无头渲染层；有头兜底成功时标注） */
  let passedVia = '';
  /** `#565` 两层都没过盾时的说明（进 hints） */
  let challengeNote = '';
  try {
    html = await webRenderer(url, {
      ...(b.sourceId ? { sourceId: b.sourceId } : {}),
      ...(b.webJs ? { js: b.webJs } : {}),
      ...(typeof b.delayMs === 'number' ? { delayMs: Math.min(Math.max(b.delayMs, 0), 15_000) } : {}),
    });
    /**
     * `#565` **无头仍是挑战页 / 太短 ⇒ 有头兜底**（与搜索试跑、发现试跑同一套链）。
     * 用户实测 138阅读网：无头 `chrome-headless-shell` 的 `--dump-dom` 会被 CF 认出来
     * （恒挑战页），而**有头常驻会话**（完整 Chrome + 真实指纹）能跑完 CF 的 JS 挑战
     * ⇒ 「动态取页」只有无头一层时，用户点完拿到的还是过盾页面 —— 补上兜底。
     * 口径与 `passChallengeViaBrowser` 一致：太短（<500 字）也算没渲出来；
     * 原页命中过盾特征时**只收窄复查那一条**（过盾正文残留盾方脚本不算失败）。
     */
    const chal = isChallengePage(html);
    const tooSmall = (h: string): boolean => !h || h.length < 500;
    if ((!html || chal.challenge || tooSmall(html)) && b.sourceId) {
      const pass = await antibotPassPage(url, b.sourceId, { openVerification: true }).catch(() => ({ html: '', via: '' }));
      const stillBad = (h: string): boolean =>
        !h || tooSmall(h) || (chal.via ? isChallengePage(h, chal.via).challenge : isChallengePage(h).challenge);
      if (pass.html && !stillBad(pass.html)) {
        html = pass.html;
        passedVia = pass.via ?? '有头 Chromium 过盾';
      } else if (chal.challenge) {
        // 两层都没过：把「已开过验证窗」说清，别让用户以为按钮没生效
        challengeNote = `无头层被挑战页拦截（${chal.via ?? '站点安全校验'}），有头层也没过（该盾可能需要真人交互）`;
      }
    }
  } catch (e) {
    return { ok: false, rendered: false, ms: Date.now() - t0, layers: webRenderer.layer(), error: e instanceof Error ? e.message : String(e), hints: [] };
  }
  const ms = Date.now() - t0;
  const hints: string[] = [];
  if (challengeNote) hints.push(challengeNote);
  if (!html) {
    hints.push('渲染层返回空：这台机器上没有可用的 Chromium（L2），也没有桌面桥（L4）/ 远端渲染服务（R）');
  } else {
    /**
     * 「取到的是不是空壳」的判据：可见文本极少 + 有 `#app`/`__NUXT__`/`__NEXT_DATA__` 这类挂载点
     * ⇒ 页面靠 JS 拼出来，静态抓取只会拿到骨架。这条比「字节数」可靠（空壳页也可能几十 KB）。
     */
    const textLen = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().length;
    if (textLen < 200 && /id=["'](?:app|root)["']|__NUXT__|__NEXT_DATA__|window\.__INITIAL_STATE__/.test(html)) {
      hints.push('渲染后仍几乎没有可见文本，但页面里有 SPA 挂载点：可能需要更长等待（delayMs）或先登录');
    }
    if (ms > 8000) hints.push(`渲染耗时 ${ms}ms：动态取页是「开浏览器」档，慢是正常的；别把它当逐字段试跑的常规手段`);
  }
  return {
    ok: !!html,
    rendered: true,
    url,
    ms,
    bytes: Buffer.byteLength(html, 'utf8'),
    title: titleOfHtml(html),
    /** 截断到 3MB（够覆盖渲染后的大页面，又不至于把前端撑爆） */
    html: html.length > 3_000_000 ? html.slice(0, 3_000_000) : html,
    truncated: html.length > 3_000_000,
    layers: webRenderer.layer(),
    ...(passedVia ? { passedVia } : {}),
    hints,
    ...(b.selector && b.selector.trim() && html
      ? { selectorProbe: await probeSelector({ selector: b.selector.trim(), content: html, ...(b.sourceId ? { source: (hub.sources.get(b.sourceId)?.raw ?? undefined) as Record<string, unknown> } : {}) }) }
      : {}),
  };
});

/**
 * **`#556` 发现试跑**：`exploreUrl` 不是选择器，它得「产出」一张分类表。
 *
 * 三件事一次给全：
 *  ① **真跑**（`probeExplore`，与字段试跑同一个源桩/求值器）⇒ 分类表 + 每个 title/url；
 *  ② **问题与纠正**：语法错（全角标点 / `::` 误用 / 缺逗号 / 括号未闭合）给 `fixed` 全文，
 *     前端「自动纠正」直接回填；语义问题（缺 title、url 为空）只说明不代改；
 *  ③ **首个可点分类的页面**：引擎拿 `clickable[0].url` 去取页（`engine.ts` 的 `tpl = clickable[0]?.url`），
 *     所以这里也取它 —— 取回来的 HTML 同时作为**发现 tab 的试跑物料**，
 *     紧接着点「书籍列表 / 书籍名」就是在**这张发现页**上匹配（而不是随便一个页面）。
 *
 * ⚠️ 静态构造不出插值（`{{$.id}}`）⇒ 如实报 `NEED_REAL_RUN`，不猜 URL。
 * ⚠️ 相对 url 按 `bookSourceUrl` 绝对化（与引擎 `fillRuleUrl` 同口径），并在 problems 里说明。
 */
app.post<{
  Body: {
    sourceId?: string;
    exploreUrl?: string;
    /** 交互输入态（分类筛选历史）：探针不读盘，前端可显式传 */
    infoMap?: Record<string, string>;
    /** 是否顺带取第一个分类的页面（默认 true） */
    fetch?: boolean;
    /** 发现页需要渲染时（懒加载/SPA）给 true，走 `webRenderer` */
    render?: boolean;
    cs?: string;
    /** 未保存草稿的源 URL（`sourceId` 缺省时用它绝对化分类地址） */
    bookSourceUrl?: string;
    /** `#565` 未保存草稿的源原始 JSON（同 search-probe：草稿没有 sourceId，jsLib 会丢） */
    source?: Record<string, unknown>;
  };
}>('/api/doctor/explore-probe', async (req, reply) => {
  const b = req.body ?? {};
  const raw = (b.sourceId
    ? (hub.sources.get(b.sourceId)?.raw as Record<string, unknown> | undefined)
    : undefined) ?? (b.source as Record<string, unknown> | undefined);
  const exploreRaw = (typeof b.exploreUrl === 'string' && b.exploreUrl.trim() ? b.exploreUrl : String(raw?.['exploreUrl'] ?? '')).trim();
  if (!exploreRaw) return reply.code(400).send({ error: 'NO_EXPLORE_URL', message: '这个源没有发现地址（不是错误，是没有发现页）' });
  const srcUrl = String(raw?.['bookSourceUrl'] ?? b.bookSourceUrl ?? '').trim();

  const pr = await probeExplore({
    raw: exploreRaw,
    ...(raw ? { source: raw } : {}),
    ...(typeof raw?.['jsLib'] === 'string' && raw['jsLib'] ? { lib: raw['jsLib'] as string } : {}),
    ...(srcUrl ? { baseUrl: srcUrl } : {}),
    ...(b.infoMap ? { infoMap: b.infoMap } : {}),
    // `#1061` 源变量（`@js:` 形态的 exploreUrl 常在里面对 `source.variable` 求值）
    ...(b.sourceId ? { sourceVariable: hub.getSourceVariable(b.sourceId) } : {}),
  });

  // 语法纠正：只在**真有可修项**时给全文（没坏就不给，避免「点一下改了一遍格式」）
  // ⚠️ 必须按形态选判据：文本形态的 `::` 是正确分隔符（见 core `autoCorrectExploreRule` 注释）
  const corrected = autoCorrectExploreRule(exploreRaw, pr.kind === 'text' ? 'text' : 'json');
  const fixable = pr.problems.some((x) => x.fixable) || corrected.fixes.length > 0;
  const fixed = fixable && corrected.fixes.length && corrected.text !== exploreRaw ? corrected.text : undefined;

  const problems = [...pr.problems];
  /**
   * `#557` 分类 url 的**求值结果**：`exploreUrl` 的分类地址里也带表达式
   * （`https://…/wanjie/{{page == 1 ? "" : page + ".html"}}`）——
   * 之前只做静态插值 ⇒ 首页地址原样带着 `{{…}}`，看着像「没运算」。
   * 这里对每个可点分类算 page=1 / page=2 两个地址，
   * 并**用 page=1 的那个地址取页**当物料（引擎就是这么取首个分类页的）。
   */
  const evalCtx = (() => {
    const bundle = makeProbeEnv({
      ...(srcUrl ? { baseUrl: srcUrl } : {}),
      ...(typeof raw?.['jsLib'] === 'string' && raw['jsLib'] ? { lib: raw['jsLib'] as string } : {}),
      ...(raw ? { source: raw } : {}),
      vars: diagVars(b.sourceId),
    });
    const env = bundle.env;
    const bind = (p: number) => ({ $: '', result: '', key: '', page: p, baseUrl: srcUrl, ...(raw ? { source: raw } : {}) });
    return {
      evalExpr: async (expr: string, bb: { page: number }): Promise<unknown> => env.jsEval(expr, bind(bb.page)),
      evalJsSegment: async (code: string, current: string): Promise<string | null> => {
        const v = await env.jsEval(code, { ...bind(1), result: current });
        return v == null ? null : String(v);
      },
    };
  })();
  const computed: { title: string; raw: string; page1: string; page2: string; errors: string[] }[] = [];
  // 逐条算**所有**可点分类：求值是本地 JS，不发请求，19 个分类也就几十毫秒；
  // 只算前几个会让后几行在界面上仍显示原文 `{{…}}`，又变成「没运算」。
  for (const k of pr.kinds.filter((x) => x.url).slice(0, 60)) {
    const u = String(k.url ?? '');
    const p1 = await evalUrlTemplate(u, { keyword: '', page: 1, baseUrl: srcUrl, ...evalCtx });
    const p2 = await evalUrlTemplate(u, { keyword: '', page: 2, baseUrl: srcUrl, ...evalCtx });
    computed.push({
      title: k.title,
      raw: u,
      page1: p1.url,
      page2: p2.url,
      errors: [...new Set([...p1.errors, ...p2.errors])],
    });
  }
  let page: { url: string; status: number; bytes: number; title: string; html: string; rendered: boolean; ms: number } | undefined;
  /** `#559` 列表规则是否「自取数」（`<js>` + `java.ajax`）—— 决定「页面 404」怎么解释 */
  const exploreListRule = String((raw?.['ruleExplore'] as Record<string, unknown> | undefined)?.['bookList'] ?? '')
    || String((raw?.['ruleSearch'] as Record<string, unknown> | undefined)?.['bookList'] ?? '');
  const selfFetching = isSelfFetchingRule(exploreListRule);
  let pageNote: string | undefined;
  let selfFetch: { rule: string; ok: boolean; count: number; samples: string[]; error?: string } | undefined;
  /** 4xx 的响应体（**只给自取数规则当占位**：那条 JS 不看页面内容，但探针不接受空内容） */
  let pageErrorBody = '';
  const firstComputed = computed.find((c) => c.page1 && c.errors.length === 0) ?? computed[0];
  if (b.fetch !== false && firstComputed?.page1) {
    if (firstComputed.errors.length) {
      problems.push({ code: 'NEED_REAL_RUN', message: `首个分类「${firstComputed.title}」的地址算不出来：${firstComputed.errors.join('；')}`, fixable: false });
    } else {
      const t0 = Date.now();
      if (b.render) {
        const html = await webRenderer(firstComputed.page1, { ...(b.sourceId ? { sourceId: b.sourceId } : {}) }).catch(() => '');
        if (html) {
          page = { url: firstComputed.page1, status: 200, bytes: Buffer.byteLength(html, 'utf8'), title: titleOfHtml(html), html: html.slice(0, 3_000_000), rendered: true, ms: Date.now() - t0 };
        } else {
          problems.push({ code: 'RENDER_EMPTY', message: `「${firstComputed.title}」动态取页返回空（没有可用渲染层）`, fixable: false });
        }
      } else {
        const got = await fetchProbePage(firstComputed.page1, b.sourceId, b.cs);
        if (got.error) {
          problems.push({ code: 'FETCH_FAILED', message: `「${firstComputed.title}」取页失败：${got.error}（可试「动态取页」）`, fixable: false });
        } else if (got.content && isChallengePage(got.content).challenge && !selfFetching) {
          /**
           * `#562` **挑战页 ≠ 规则错**，且**与状态码无关**（138阅读网回 403、不少站点回 200）。
           * 用户问「遇到校验页，也拉起 chromium？」—— 对：这里自动走一次浏览器渲染层
           * （无头 ⇒ 有头，`#565` 起提为共用的 `passChallengeViaBrowser`），
           * 拿回来不再是挑战页就用它当物料。
           * 列表规则自取数的源（黄金屋：规则里自己种 cookie 重抓）不走这条 —— 交给下面那条自取数分支。
           */
          const via = isChallengePage(got.content).via ?? '站点安全校验';
          const t1 = Date.now();
          const pass = await passChallengeViaBrowser(firstComputed.page1, via, b.sourceId);
          if (pass.html) {
            const html = pass.html;
            page = {
              url: firstComputed.page1,
              status: 200,
              bytes: Buffer.byteLength(html, 'utf8'),
              title: titleOfHtml(html),
              html: html.slice(0, 3_000_000),
              rendered: true,
              ms: Date.now() - t1,
            };
            pageNote =
              `静态取页（HTTP ${got.status ?? '?'}）被挑战页拦截（${via}），已**自动${pass.passVia ? '用' + pass.passVia : '用浏览器渲染'}**拿到正文（${page.ms}ms）` +
              ' —— 这份页面是过盾后的正文。';
          } else {
            problems.push({
              code: 'CHALLENGE_PAGE',
              message:
                `「${firstComputed.title}」取到的是**挑战/校验页**（${via}，HTTP ${got.status ?? '?'}）：` +
                '静态请求过不了盾，无头与有头浏览器层也都没过（这台机器没有完整 Chromium，或该盾需要真人交互）。' +
                '已尝试开内嵌验证窗 —— 在浮层里过一次验证（cookie 会存下来），再回来试跑；或勾选「动态取页」重试。',
              fixable: false,
            });
          }
        } else if (got.content && (got.status ?? 0) >= 400) {
          /**
           * `#559` **HTTP 4xx/5xx 的响应体不能当物料**（七猫的发现页正文就是 `404 page not found`，
           * 拿它当页面 ⇒ 书籍列表在错误文本上试跑，全 0 命中还以为是规则错）。
           *
           * ★ 但「页面 404」有两种完全不同的含义，必须分开（`#559` 修过一次误判）：
           *   · 列表规则是**自取数**（`<js>` + `java.ajax`）⇒ 页面 404 **正常**：七猫的分类 url
           *     只是路由提示，数据由 bookList 自己拼 `/api/v1/h5/hall-of-fame/list?gender=1` 取回来。
           *     这时**不能**说源坏了，改为直接跑那条列表规则，把拿到的项摆出来。
           *   · 否则 ⇒ 地址确实打不开，如实报。
           */
          if (selfFetching) {
            pageErrorBody = got.content;
            pageNote =
              `基础页 HTTP ${got.status}，但本源的列表规则是**自取数 JS**（\`java.ajax\` 直连接口）：` +
              '页面本来就不需要能打开，下面是直接执行列表规则的结果。';
          } else {
            const chal = isChallengePage(got.content);
            problems.push({
              code: 'FETCH_HTTP_ERROR',
              message:
                `「${firstComputed.title}」取页 HTTP ${got.status}（地址 ${firstComputed.page1}）：` +
                (chal.challenge
                  ? `拿到的是**挑战/校验页**（${chal.via}）—— 站点要求过盾，静态请求给不出正文。`
                  : '这份地址打不开（路由/参数层面，不是签名或渲染）。') +
                '先换一个分类看是否只有它坏；若换几个都这样，再怀疑源里这组分类地址失效。' +
                '也可以手动取/粘一页当物料。',
              fixable: false,
            });
          }
        } else if (got.content && isChallengePage(got.content).challenge) {
          // 上一分支已处理「挑战页 + 非自取数」（自动拉浏览器）；这里只剩**自取数**这一路：
          // 规则里自带过盾逻辑（黄金屋种 `__sc_clearance` 后重抓）⇒ 直接执行列表规则。
          const via = isChallengePage(got.content).via ?? '站点安全校验';
          pageErrorBody = got.content;
          pageNote =
            `基础页是**挑战/校验页**（${via}，HTTP ${got.status ?? '?'}），但本源的列表规则是**自取数 JS**：` +
            '规则里自带过盾逻辑（种 cookie 后重抓），下面是直接执行列表规则的结果。';
        } else if (got.content) {
          page = {
            url: got.baseUrl ?? firstComputed.page1,
            status: got.status ?? 0,
            bytes: Buffer.byteLength(got.content, 'utf8'),
            title: titleOfHtml(got.content),
            html: got.content.slice(0, 3_000_000),
            rendered: false,
            ms: Date.now() - t0,
          };
        }
      }
    }
  }

  /**
   * `#559` **自取数列表：直接跑那条规则**。
   *
   * 页面拿不到（404）而列表规则自己会发请求时，「取页当物料」这条路对它是无意义的 ——
   * 但试跑仍然有用：把 `bookList` 当规则真跑一次，就能看到「命中几项、每项长什么样」，
   * 用户接着对项内字段试跑（name/author/kind）也能对上。七猫实测：10 项、字段全对得上。
   */
  if (selfFetching && exploreListRule.trim() && !page) {
    try {
      const r = await probeField({
        rule: exploreListRule,
        /** 自取数规则不看页面内容，但探针不接受空内容 ⇒ 用 4xx 正文或占位符 */
        content: pageErrorBody || '<!-- self-fetch: 本规则自行请求接口，页面内容不参与求值 -->',
        ...(firstComputed?.page1 ? { baseUrl: firstComputed.page1 } : {}),
        ...(b.sourceId ? { sourceId: b.sourceId } : {}),
        ...(typeof raw?.['jsLib'] === 'string' && raw['jsLib'] ? { lib: raw['jsLib'] as string } : {}),
        mode: 'elements',
        sampleLimit: 3,
      });
      selfFetch = {
        rule: exploreListRule.slice(0, 120),
        ok: r.ok,
        count: r.hitCount ?? 0,
        samples: (r.samples ?? []).slice(0, 3),
        ...(r.error ? { error: r.error } : {}),
      };
    } catch (e) {
      selfFetch = {
        rule: exploreListRule.slice(0, 120),
        ok: false,
        count: 0,
        samples: [],
        error: e instanceof Error ? e.message : String(e),
      };
    }
  }

  return {
    ok: pr.ok,
    kind: pr.kind,
    kinds: pr.kinds,
    clickable: pr.clickable,
    problems,
    ...(selfFetching ? { selfFetching: true } : {}),
    ...(selfFetch ? { selfFetch } : {}),
    ...(pageNote ? { pageNote } : {}),
    ...(fixed ? { fixed } : {}),
    ...(fixable && corrected.fixes.length ? { fixes: corrected.fixes } : {}),
    ...(pr.error ? { error: pr.error } : {}),
    ms: pr.ms,
    raw: pr.raw,
    ...(page ? { page } : {}),
    /** `#557` 每个可点分类算出来的 page=1 / page=2 地址（看得到「运算后的首页/次页」） */
    computed,
    layers: webRenderer.layer(),
  };
});
}
