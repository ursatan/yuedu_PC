/**
 * 源医生「连通测试 / 搜索试跑」（Task5 二次拆分：从 `doctor.ts` 原样搬移）。
 *
 * 两条都是「发请求前先验通不通」：`/reach` 只判站点能否连上，`/search-probe` 验搜索 URL
 * 求值与翻页。逐字搬移，判据/文案不改。
 */
import type { FastifyInstance } from 'fastify';
import {
  decodeBytes, defaultSearchKeyword, detectResponseCharset, evalUrlTemplate,
  isChallengePage, isSelfFetchingRule, makeProbeEnv, probeField,
} from '@yuedu/core';
import type { DoctorRoutesDeps, DoctorSharedHelpers } from './shared';
import { titleOfHtml } from './shared';

export interface DoctorRunRoutesDeps extends DoctorRoutesDeps, DoctorSharedHelpers {}

export function registerRunRoutes(app: FastifyInstance, deps: DoctorRunRoutesDeps): void {
  const { hub, sourceProxyHeaders, sourceAllowsInsecureTls, proxyHttp, PROXY_UA_MOBILE, passChallengeViaBrowser, diagVars } = deps;

/* ------------------------------------------------------------------ */
/* `#555` 试跑前置：连通测试 / 搜索试跑 / 登录界面静态解析               */
/* ------------------------------------------------------------------ */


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
  const srcHeaders = (await sourceProxyHeaders(sid)).headers;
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
    // R117（F-25）：搜索探针要跑真规则 ⇒ 完整 raw
    ? (hub.fullSource(b.sourceId)?.raw as Record<string, unknown> | undefined)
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
    const srcHeaders = (await sourceProxyHeaders(b.sourceId)).headers;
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
}
