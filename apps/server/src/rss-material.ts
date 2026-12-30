/**
 * `#1028` RSS 订阅源的**试跑物料自动取页链**（工坊「列表」/「WEB_VIEW」tab）。
 *
 * ## 为什么需要
 * legado 源有「详情 ← 发现/搜索，目录 ← 详情，正文 ← 目录」这条链（core `resolveMaterial`），
 * 而 RSS 源的两个 tab 一直只能自己粘页面：
 *  · 「列表」tab 要的是**列表页**（`ruleArticles` 在那上面求值）；
 *  · 「WEB_VIEW」tab 要的是**文章页**（`ruleContent` 在那上面求值）。
 *
 * ## 为什么要「多试几个」（用户 2026-12-12 实测反馈）
 * 只取**第一个**分类、**第一篇文章**在真实源库上经常落空：首分类可能是失效的占位
 * （`#qqs`）、可能要登录、可能被墙，而第二、第三个分类是好的；首篇文章也常有镜像站/失效页。
 * 所以这里按**候选序列**逐个试，取第一个真正能用的：
 *  · 列表页：分类表按顺序试（上限 `MAX_CATEGORY_TRIES`），再退回 `searchUrl`；
 *  · 文章页：分类 × 该分类下的前几篇（上限 `MAX_ARTICLE_TRIES`）交叉试。
 * 每个失败都留在 `errors` 里（试过谁、为什么不行），**不要静默换下一个** —— 否则用户看到
 * 「取到了」却不知道取的是第 3 个分类。
 *
 * ## 判据放哪
 * 分类表的语义（`@js:` 型 sortUrl、`singleUrl`、`名称::url`）与「列表项 → link」的语义
 * 都在 **engine-rss**，本模块**不重写**：调用方（服务端）把引擎算好的 `categories` 与
 * `articleCandidates` 注入进来，这里只负责「选哪条、怎么取、失败怎么说」。
 * 于是这段可以脱网单测（假 fetch / 假引擎），也不会与引擎口径分叉。
 *
 * ## 诚实边界
 * 取到的是「**能用的那一页 / 那一篇**」——能跑通的样本，不代表每一页每一篇都行。
 * 列表页需要 POST 的源（Lofter 这类）会按源里写的 method/body 发；取不到就如实报。
 */

import { evalUrlTemplate, isChallengePage, type MaterialStep } from '@yuedu/core';

export type RssMaterialTarget = 'list' | 'article';

/** 取页结果（与 core `MaterialPage` 同形，但多一个 POST 体） */
export interface RssMaterialPage {
  content?: string;
  status?: number;
  baseUrl?: string;
  error?: string;
}

export interface RssMaterialFetchInit {
  method?: 'GET' | 'POST';
  body?: string;
  headers?: Record<string, string>;
}

/** 一篇文章的候选（引擎 `category()` / `search()` 的列表项） */
export interface RssArticleCandidate {
  url: string;
  title?: string;
}

export interface RssMaterialRequest {
  target: RssMaterialTarget;
  /** 用户手填地址（给了就用它，不再自动推） */
  url?: string;
  /** 源地址（相对补全 / `{{}}` 绑定的 baseUrl） */
  sourceUrl: string;
  /** 搜索关键词（分类表为空时的兜底入口用；默认 `RSS_MATERIAL_KEYWORD`） */
  keyword?: string;
  /** 分类表（引擎 `home()` 算好的，含 `@js:` sortUrl 与 singleUrl 语义） */
  categories?: Array<{ name: string; url: string }>;
  /** `searchUrl` 原文（分类表为空时的兜底） */
  searchUrl?: string;
  /** `singleUrl = true`：整源就是一篇文章，取到的页就是文章页 */
  singleUrlOnly?: boolean;
  /** 某个分类/搜索结果页下的**文章候选**（服务端注入引擎 `category()` / `search()` 的列表项） */
  articleCandidates?: (raw: string, from: 'category' | 'search') => Promise<RssArticleCandidate[]>;
  /**
   * `{{表达式}}` 求值器（服务端注入 `makeProbeEnv().env.jsEval`）。
   * 没有它时 `{{String(source.variable) || "美女"}}` 这类地址只能报「需要真跑 JS」——
   * 而这类写法在真实源里不少（`sortUrl` 里带变量回退），属于「首分类地址为空」的主因之一。
   */
  evalExpr?: (expr: string, b: { key: string; page: number; baseUrl: string }) => Promise<unknown> | unknown;
  fetch: (url: string, init?: RssMaterialFetchInit) => Promise<RssMaterialPage>;
}

export interface RssMaterialResult {
  ok: boolean;
  target: RssMaterialTarget;
  url: string;
  content: string;
  status?: number;
  chain: MaterialStep[];
  errors: string[];
  keyword?: string;
  ms: number;
}

/**
 * 自动搜索用的默认关键词（与 core `DEFAULT_MATERIAL_KEYWORD` 同一取值）。
 * 不写具体书名：试跑只需要「能返回结果的任何一次搜索」，`的` 在中文标题里几乎必然命中。
 */
export const RSS_MATERIAL_KEYWORD = '的';

/** 最多试几个分类（再多就是拿站点当压力测试了） */
export const MAX_CATEGORY_TRIES = 6;
/** 每个分类下最多试几篇文章 */
export const MAX_ARTICLE_TRIES = 3;

interface Entry {
  /** 实际请求地址（`{{}}` 已求值、`,{options}` 已切） */
  url: string;
  /** 引擎口径的原文（喂给 `articleCandidates` 时要用原文，引擎自己再求值） */
  raw: string;
  /** 这条入口是从哪来的：分类 / 搜索 / 用户手填 */
  from: 'category' | 'search' | 'entry';
  /** 人话标签（报错里要能指名道姓：试的是哪个分类） */
  label: string;
  method?: 'GET' | 'POST';
  body?: string;
  headers?: Record<string, string>;
}

export async function resolveRssMaterial(req: RssMaterialRequest): Promise<RssMaterialResult> {
  const t0 = Date.now();
  const chain: MaterialStep[] = [];
  const errors: string[] = [];
  const keyword = (req.keyword ?? '').trim() || RSS_MATERIAL_KEYWORD;
  const baseUrl = String(req.sourceUrl ?? '').trim();

  const done = (url: string, content: string, status?: number): RssMaterialResult => ({
    ok: !!content.trim(),
    target: req.target,
    url,
    content,
    ...(status != null ? { status } : {}),
    chain,
    errors,
    ...(req.target === 'article' ? { keyword } : {}),
    ms: Date.now() - t0,
  });

  /** 把一条分类地址/规则地址算成可请求的三元组 */
  const buildEntry = async (raw: string, label: string, from: Entry['from']): Promise<Entry | null> => {
    const ev = await evalUrlTemplate(raw, {
      keyword,
      page: 1,
      ...(baseUrl ? { baseUrl } : {}),
      ...(req.evalExpr ? { evalExpr: req.evalExpr } : {}),
    });
    for (const e of ev.errors) errors.push(e);
    chain.push({
      step: from === 'search' ? 'search' : 'category',
      detail: from === 'search' ? `搜索（key=${keyword}）第 1 页地址` : `${label}的首页地址`,
      url: ev.url,
      rule: raw,
    });
    if (!ev.url) {
      errors.push(`${label}：地址算不出来（${raw.slice(0, 60)}）`);
      return null;
    }
    return {
      url: ev.url,
      raw,
      from,
      label,
      ...(ev.method === 'POST' ? { method: 'POST' as const } : {}),
      ...(ev.body ? { body: ev.body } : {}),
    };
  };

  /**
   * 入口**候选序列**（按优先级，不提前短路）：用户手填 → 各分类（上限）→ 搜索。
   * 注意：这里只算地址，**不做取页**；取页失败由调用处继续试下一个。
   */
  const entries = async (): Promise<Entry[]> => {
    if (req.url?.trim()) {
      const u = req.url.trim();
      chain.push({ step: 'entry', detail: '用户提供的物料地址', url: u });
      return [{ url: u, raw: u, from: 'entry', label: '你提供的地址' }];
    }
    const out: Entry[] = [];
    const cats = (req.categories ?? []).filter((c) => c.url.trim()).slice(0, MAX_CATEGORY_TRIES);
    for (const c of cats) {
      const name = c.name.trim() || '(无名分类)';
      const e = await buildEntry(c.url, `分类「${name}」`, 'category');
      if (e) out.push(e);
    }
    const search = String(req.searchUrl ?? '').trim();
    if (search) {
      const e = await buildEntry(search, 'search', 'search');
      if (e) out.push(e);
    }
    if (!out.length) {
      errors.push(
        req.categories?.length
          ? '分类表里没有可用的地址（sortUrl 算不出来）'
          : '源没有配置分类表（sortUrl），也没有搜索规则（searchUrl）：给不出列表入口地址',
      );
    }
    return out;
  };

  /** 取一页；4xx/5xx 与挑战页**不当物料**（错误页冒充页面是最坏的静默） */
  const fetchPage = async (e: Entry, why: string): Promise<{ url: string; content: string } | null> => {
    const got = await req.fetch(e.url, {
      ...(e.method ? { method: e.method } : {}),
      ...(e.body ? { body: e.body } : {}),
      ...(e.headers ? { headers: e.headers } : {}),
    });
    if (got.error || !got.content) {
      errors.push(`${why}取页失败：${got.error ?? '空响应'}（${e.url}）`);
      chain.push({ step: 'fetch', detail: `${why}取页失败`, url: e.url, ...(got.error ? { value: got.error } : {}) });
      return null;
    }
    const st = got.status ?? 0;
    if (st >= 400) {
      const chal = isChallengePage(got.content);
      const why2 = chal.challenge
        ? `拿到的是**挑战/校验页**（${chal.via ?? '站点安全校验'}）—— 站点要过盾，不是地址写错`
        : st === 401 || st === 403
          ? '站点要鉴权/签名，不是地址写错'
          : st >= 500
            ? '站点侧错误（5xx）'
            : '地址/路由不对';
      errors.push(`${why}取页 HTTP ${st}（${e.url}）：${why2}，错误页不能当物料`);
      chain.push({ step: 'fetch', detail: `${why} HTTP ${st}（${why2}）`, url: e.url, status: st });
      return null;
    }
    const finalUrl = got.baseUrl ?? e.url;
    chain.push({ step: 'fetch', detail: why, url: finalUrl, ...(got.status != null ? { status: got.status } : {}) });
    return { url: finalUrl, content: got.content };
  };

  /* ---------------- ① 目标 = 列表页 ---------------- */
  if (req.target === 'list') {
    const cands = await entries();
    const why = req.singleUrlOnly ? '单 URL 源的页面' : '列表页';
    let tried = 0;
    for (const e of cands) {
      tried += 1;
      const page = await fetchPage(e, `${why}（${e.label}）`);
      if (page) {
        if (tried > 1) chain.push({ step: 'fallback', detail: `前 ${tried - 1} 个入口不可用，改用「${e.label}」`, url: page.url });
        return done(page.url, page.content, 200);
      }
    }
    if (tried > 1) {
      errors.push(`试过 ${tried} 个入口（分类 / 搜索）都没取到可用${why} —— 不是「首分类坏了」，是这条链整体取不到`);
    }
    return done('', '');
  }

  /* ---------------- ② 目标 = 文章页（WEB_VIEW 的 ruleContent） ---------------- */
  const cands = await entries();
  if (!cands.length) return done('', '');

  // `singleUrl` 源：那一页本身就是文章（上游 `openRss` 直接进 WebView）
  if (req.singleUrlOnly) {
    for (const e of cands) {
      chain.push({ step: 'singleUrl', detail: `单 URL 源：入口页就是文章页（${e.label}）`, url: e.url });
      const p = await fetchPage(e, '文章页（单 URL 源）');
      if (p) return done(p.url, p.content, 200);
    }
    return done('', '');
  }
  /**
   * `#1031` 用户**直接给了文章地址**：不需要引擎解列表/候选。
   * 写源向导与「手动粘一篇」都是这条路径 —— 草稿源还没入库，算不出分类表，
   * 以前这里会因为「没有 articleCandidates」直接判失败，明明地址已经给了。
   */
  if (req.url?.trim()) {
    const e = cands[0]!;
    const p = await fetchPage(e, '文章页（你提供的地址）');
    return p ? done(p.url, p.content, 200) : done('', '');
  }
  if (!req.articleCandidates) {
    errors.push('没有接入引擎的分类解析 ⇒ 取不到文章候选（只能手填文章页地址）');
    return done('', '');
  }

  let triedArticles = 0;
  let parsedLists = 0;
  const seen = new Set<string>();
  for (const e of cands) {
    let list: RssArticleCandidate[] = [];
    try {
      list = await req.articleCandidates(e.raw, e.from === 'search' ? 'search' : 'category');
    } catch (err) {
      errors.push(`${e.label}解文章地址失败：${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
    if (!list.length) {
      errors.push(`${e.label}没解出任何文章（先看「列表」tab 的 ruleArticles 命中）`);
      continue;
    }
    parsedLists += 1;
    for (const a of list.slice(0, MAX_ARTICLE_TRIES)) {
      const url = String(a.url ?? '').trim();
      if (!url || seen.has(url)) continue;
      seen.add(url);
      chain.push({
        step: 'firstArticle',
        detail: `来自${e.label}${a.title ? `的文章「${a.title}」` : '的文章'}`,
        url,
        value: url,
      });
      triedArticles += 1;
      const p = await fetchPage({ url, raw: url, from: 'entry', label: '文章' }, '文章页');
      if (p) {
        if (triedArticles > 1) {
          chain.push({ step: 'fallback', detail: `前 ${triedArticles - 1} 篇取不到，改用这一篇`, url: p.url });
        }
        return done(p.url, p.content, 200);
      }
    }
  }
  if (!parsedLists) {
    // 解析抛错（如 `SELECTOR_MISS`）时也要补这句：否则只看到引擎报错，不知道该去哪个 tab 看
    errors.push(
      '列表页没解出任何文章：可能是站点的文章链接在 `ruleLink` 之外的形式（如纯 JS 渲染），' +
        '也可能列表规则本身就是空的 —— 先在「列表」tab 取一页看 `ruleArticles` 命中情况',
    );
  } else {
    errors.push(
      `试过 ${triedArticles} 篇文章都取不到可用页面（可能要登录 / 过盾 / 镜像失效）—— ` +
        '可以直接在「物料地址」粘一篇能打开的，或先在「列表」tab 确认列表页正常',
    );
  }
  return done('', '');
}
