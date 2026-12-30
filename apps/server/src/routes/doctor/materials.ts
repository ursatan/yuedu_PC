/**
 * 源医生「试跑物料 / 物料格式化 / loginUi 校验」（Task5 二次拆分：从 `doctor.ts` 原样搬移）。
 *
 * 物料链的判据在 core `resolveMaterial`；本文件只做 IO（取页走共用 `fetchProbePage`）。
 * 逐字搬移，文案不改。
 */
import type { FastifyInstance } from 'fastify';
import {
  checkLoginUi, detectMaterialKind, extractInlineJs, formatMaterial,
  isChallengePage, makeProbeEnv, resolveMaterial,
} from '@yuedu/core';
import { MAX_ARTICLE_TRIES, RSS_MATERIAL_KEYWORD, resolveRssMaterial } from '../../rss-material';
import { detectRssSource, parseRssSortUrls } from '@yuedu/engine-rss';
import type { DoctorRoutesDeps, DoctorSharedHelpers } from './shared';

export interface DoctorMaterialsRoutesDeps extends DoctorRoutesDeps, DoctorSharedHelpers {}

export function registerMaterialsRoutes(app: FastifyInstance, deps: DoctorMaterialsRoutesDeps): void {
  const { hub, webRenderer, antibotPassPage, fetchProbePage, diagVars } = deps;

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
  // R117（F-25）：工坊在跑真规则 ⇒ 用完整 raw（lite 版缺 jsLib/ruleContent）
  const raw = b.sourceId ? (hub.fullSource(b.sourceId)?.raw as Record<string, unknown> | undefined) : b.source;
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
    /**
     * R60（用户 2026-12-22 实测）：**草稿源（未保存）也要能自动取文章页**。
     *
     * 根因：`articleCandidates` 只在有 `sourceId` 时注入（它要 `hub.category()` 把列表解成
     * 「第 1 篇文章地址」），于是「规则工坊 → 新建 RSS 源 → WEB_VIEW → 自动取文章页」在**保存前一律失败**，
     * 保存后再点就成功 —— 用户看到的就是「同样的按钮、存不保存结果不一样」。
     * 这里给草稿**临时注册**一个内存源实例（不落盘），用完即删，走的完全是保存后那条链路。
     */
    let tempId: string | null = null;
    if (!b.sourceId && target === 'article') {
      const id = `__draft_probe_${Date.now().toString(36)}`;
      try {
        hub.importSource(raw, { id, state: { enabled: true } });
        tempId = id;
      } catch {
        tempId = null; // 草稿还编译不过 ⇒ 保持旧行为（仍可手填文章地址）
      }
    }
    const sid = b.sourceId ?? tempId ?? undefined;
    try {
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
      ...(sid
        ? {
            /**
             * `#1028` 文章**候选**（不是「第一篇」）：首篇常是镜像/失效页，交给取页链逐个试。
             * 语义仍在引擎：分类走 `category()`、搜索走 `search()`，这里只取前几项。
             */
            articleCandidates: async (catRaw: string, from: 'category' | 'search') => {
              const list = from === 'search'
                ? await hub.search(sid!, keywordIn || RSS_MATERIAL_KEYWORD, 1)
                : await hub.category(sid!, { explore: catRaw }, 1);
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
      fetch: async (url, init) => fetchProbePage(url, sid, b.cs, init),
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
    } finally {
      // 临时源只活这一次请求：留着会让它出现在源列表/发现页里
      if (tempId) hub.sources.remove(tempId);
    }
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
  const raw = b.sourceId ? (hub.fullSource(b.sourceId)?.raw as Record<string, unknown> | undefined) : undefined;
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
}
