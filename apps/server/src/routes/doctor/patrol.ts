/**
 * 源医生「动态取页 / 发现试跑」（Task5 二次拆分：从 `doctor.ts` 原样搬移）。
 *
 * ⚠️ 名字叫 patrol 是因为它和 `doctor-patrol.ts`（离线巡检调度）同属「按地址巡检一页」这一族；
 * 真正的巡检调度仍在 `doctor-patrol.ts`，**没有**搬进来。逐字搬移，判据/文案不改。
 */
import type { FastifyInstance } from 'fastify';
import {
  autoCorrectExploreRule, evalUrlTemplate, isChallengePage, isSelfFetchingRule,
  makeProbeEnv, probeExplore, probeField, probeSelector,
} from '@yuedu/core';
import type { DoctorRoutesDeps, DoctorSharedHelpers } from './shared';
import { titleOfHtml } from './shared';

export interface DoctorPatrolRoutesDeps extends DoctorRoutesDeps, DoctorSharedHelpers {}

export function registerPatrolRoutes(app: FastifyInstance, deps: DoctorPatrolRoutesDeps): void {
  const { hub, webRenderer, antibotPassPage, fetchProbePage, passChallengeViaBrowser, diagVars } = deps;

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
      ? { selectorProbe: await probeSelector({ selector: b.selector.trim(), content: html, ...(b.sourceId ? { source: (hub.fullSource(b.sourceId)?.raw ?? undefined) as Record<string, unknown> } : {}) }) }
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
    // R117（F-25）：发现探针要跑真规则（含 jsLib）⇒ 完整 raw
    ? (hub.fullSource(b.sourceId)?.raw as Record<string, unknown> | undefined)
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
