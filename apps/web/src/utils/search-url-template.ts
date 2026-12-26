/**
 * `#1029` 写源向导（P2-1 后半）：**从「搜索结果页地址」推导 `searchUrl` 模板**。
 *
 * ## 为什么不是「抓包」
 * 外部 `legado-source-generator` 用 MV3 的 `webRequest` 记录表单提交，那是扩展才有的能力；
 * 本仓的工坊是普通页面，跨域站点发出去的请求它看不到。但对「写 searchUrl」这件事，
 * 抓到包之后要做的唯一一件事就是：**把关键词替换成 `{{key}}`**。
 * 用户搜一次，把地址栏那一串贴进来，等价信息就够了，而且不用装扩展、不用开代理。
 *
 * ## 判据（越少猜越好）
 *  · 关键词出现在 query 值 / 路径 / hash 里 ⇒ 换成 `{{key}}`（**引擎替换时会自己百分号编码**）；
 *  · 百分号编码形态（`%E4%B8%89`）、`+` 代空格形态、原文形态都认（站点三种写法都见过）；
 *  · 页码参数（`page` / `p` / `pn` / `offset` …且是数字）只**建议**换成 `{{page}}`，
 *    不自动替换：多数站的第 1 页地址里那个数字是「分类 id」，换成 `{{page}}` 会把站搜坏。
 *  · 一处都没命中 ⇒ `ok=false` 并说清「这条地址里没有你搜的关键词」，**不编模板**。
 */

export interface UrlHit {
  /** 命中在哪一段：查询参数 / 路径 / hash / **POST 体** */
  where: 'query' | 'path' | 'hash' | 'body';
  /** 查询参数名（路径/hash/body 命中时为空） */
  name?: string;
  /** 命中的原始（未解码）片段 */
  raw: string;
}

export interface PageCandidate {
  /** 参数名（路径里的页码段没有名字，给空串） */
  name: string;
  /** 原值 */
  value: string;
  /** 换成 `{{page}}` 之后的完整地址 */
  url: string;
}

export interface DeriveResult {
  ok: boolean;
  /** 含 `{{key}}` 的地址（`ok=false` 时是原文）；关键词在 POST 体里时会带 `,{"method":"POST",…}` 尾巴 */
  template: string;
  /** 识别到的页码参数（只建议，不自动替换） */
  page?: PageCandidate;
  hits: UrlHit[];
  notes: string[];
  error?: string;
  /** 关键词是在 **POST 体** 里命中的（此时 template 带 options 尾巴） */
  postBody?: boolean;
}

/** 关键词的几种真实写法：百分号编码 / `+` 代空格 / 原文 */
function encodingsOf(keyword: string): string[] {
  const k = keyword.trim();
  if (!k) return [];
  const enc = encodeURIComponent(k);
  return [...new Set([enc, enc.replace(/%20/g, '+'), k])];
}

/** 某一段文本里替换所有「关键词写法」→ `{{key}}`，返回替换后文本与次数 */
function replaceKey(text: string, forms: string[]): { text: string; hits: number; raw: string } {
  let out = text;
  let hits = 0;
  let raw = '';
  for (const f of forms) {
    if (!f) continue;
    while (out.includes(f)) {
      if (!raw) raw = f;
      out = out.replace(f, '{{key}}');
      hits += 1;
    }
  }
  return { text: out, hits, raw };
}

/** 页码参数名（保守列表：太宽的 `id`/`t` 不收，免得把分类 id 当页码） */
const PAGE_PARAM_RE = /^(?:page|p|pn|pg|pageno|page_num|pageindex|pageIndex|curpage|cur_page|offset|start)$/i;

export function deriveSearchUrlTemplate(input: { url: string; keyword: string; body?: string }): DeriveResult {
  const url = String(input.url ?? '').trim();
  const keyword = String(input.keyword ?? '').trim();
  /** 用户在 DevTools 里复制来的 POST 体（没有就空串） */
  const bodyIn = String(input.body ?? '');
  const notes: string[] = [];
  if (!url) return { ok: false, template: '', hits: [], notes, error: '先粘一条「搜索结果页」的地址' };
  if (!/^https?:\/\//i.test(url)) {
    return { ok: false, template: url, hits: [], notes, error: '只认 http/https 开头的完整地址（从浏览器地址栏复制）' };
  }
  if (!keyword) {
    return { ok: false, template: url, hits: [], notes, error: '先填你在站点里搜的那个关键词（要用它去找地址里的位置）' };
  }

  const forms = encodingsOf(keyword);
  const hits: UrlHit[] = [];

  // ① 拆地址：`scheme://authority + path + ?query + #hash`（**原样保留**，不重排参数顺序）
  const m = /^(https?:\/\/[^/?#]+)([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(url);
  if (!m) return { ok: false, template: url, hits: [], notes, error: '这条地址解析不出协议/主机/路径，换一条复制' };
  const [, origin = '', rawPath = '', rawQuery = '', rawHash = ''] = m;

  // ② 路径
  const path = replaceKey(rawPath, forms);
  if (path.hits) {
    hits.push({ where: 'path', raw: path.raw });
    notes.push(`关键词出现在路径里（共 ${path.hits} 处）⇒ 已换成 {{key}}`);
  }

  // ③ 查询参数：逐个值替换（保持 `a=1&b=2` 的原始顺序与编码）
  let queryOut = rawQuery;
  /** 页码候选记在下标里，等 hash 也算完再拼地址（否则会读到未初始化的变量） */
  const queryParts: string[] = [];
  let pageAt = -1;
  let pageName = '';
  let pageValue = '';
  if (rawQuery) {
    rawQuery
      .slice(1)
      .split('&')
      .forEach((part) => {
        const eq = part.indexOf('=');
        const name = eq < 0 ? part : part.slice(0, eq);
        const value = eq < 0 ? '' : part.slice(eq + 1);
        const r = replaceKey(value, forms);
        if (r.hits) {
          hits.push({ where: 'query', name: decodeURIComponent(name), raw: r.raw });
          notes.push(`参数 \`${decodeURIComponent(name)}\` 命中关键词 ⇒ 换成 {{key}}`);
        }
        // 页码候选：只认「纯数字且≥1」的已知页码参数名
        if (PAGE_PARAM_RE.test(decodeURIComponent(name)) && /^\d+$/.test(value) && Number(value) >= 1) {
          pageAt = queryParts.length;
          pageName = decodeURIComponent(name);
          pageValue = value;
        }
        queryParts.push(eq < 0 ? name : `${name}=${r.text}`);
      });
    queryOut = `?${queryParts.join('&')}`;
  }

  // ④ hash
  const hash = replaceKey(rawHash, forms);
  if (hash.hits) {
    hits.push({ where: 'hash', raw: hash.raw });
    notes.push(`关键词出现在 hash 里（共 ${hash.hits} 处）⇒ 已换成 {{key}} —— 注意 hash 不会被发到服务端`);
  }

  /** 页码建议：用**已替换过的**参数表拼（否则这条建议会把关键词改回原文） */
  let page: PageCandidate | undefined;
  if (pageAt >= 0) {
    const withPage = [...queryParts];
    const eq = withPage[pageAt]!.indexOf('=');
    withPage[pageAt] = `${withPage[pageAt]!.slice(0, eq < 0 ? undefined : eq)}={{page}}`;
    page = { name: pageName, value: pageValue, url: `${origin}${path.text}?${withPage.join('&')}${hash.text}` };
    notes.push(
      `识别到页码参数 \`${pageName}=${pageValue}\` —— 要不要换成 {{page}} **看你自己验一次第 2 页**：` +
        `很多站第 1 页地址里那个数字是分类 id，换掉会把站搜坏`,
    );
  }

  const urlTemplate = `${origin}${path.text}${queryOut}${hash.text}`;

  /**
   * ⑤ **POST 体**：关键词在表单里（站点搜索是 POST）时，地址栏里根本看不到它。
   * 我们的工坊看不到跨域提交（那是 MV3 扩展的能力），所以让用户从浏览器
   * DevTools → Network → 该请求 → Payload 里复制一份请求体过来，在这里换成 `{{key}}`，
   * 拼成源规则认识的 `,{"method":"POST","body":"…"}` 尾巴（引擎的 `splitUrlOptions` 会切）。
   */
  let bodyTpl = '';
  let postBody = false;
  let bodyPage: { name: string; value: string } | undefined;
  if (bodyIn.trim()) {
    const bodyRep = replaceKey(bodyIn, forms);
    if (bodyRep.hits) {
      postBody = true;
      hits.push({ where: 'body', raw: bodyRep.raw });
      notes.push(`关键词在**请求体**里命中（共 ${bodyRep.hits} 处）⇒ 已换成 {{key}}，并补上 POST 尾巴`);
      bodyTpl = bodyRep.text;
      // 表单体里的页码：`page=1&x=2`
      for (const part of bodyTpl.split('&')) {
        const [rawName = '', rawValue = ''] = part.split('=');
        const name = decodeURIComponent(rawName);
        if (PAGE_PARAM_RE.test(name) && /^\d+$/.test(rawValue) && Number(rawValue) >= 1) {
          bodyPage = { name, value: rawValue };
          break;
        }
      }
    } else if (!hits.length) {
      notes.push(`请求体里也没有出现「${keyword}」—— 确认复制的是**那次搜索**的 Payload（不是别的请求）`);
    }
  }

  if (!hits.length) {
    return {
      ok: false,
      template: url,
      hits,
      notes,
      error:
        `这条地址里没有出现「${keyword}」（百分号编码 / + 代空格 / 原文三种写法都试过了）。` +
        `如果这个站是 POST 搜索，把 DevTools → Network → 搜索请求的 **Payload** 粘到下面的「请求体」框里，` +
        `我会把关键词换成 {{key}} 并补上 \`,{"method":"POST","body":"…"}\` 尾巴`,
    };
  }

  if (postBody) {
    const opts = JSON.stringify({ method: 'POST', body: bodyTpl });
    // 建议页码时把 body 里的页码一起换掉（只影响「写入（含页码占位符）」那个按钮）
    const pageOpts = bodyTpl.replace(/(^|&)([^=&#]+)=(\d+)(?=&|$)/g, (all, sep: string, n: string, _v: string) =>
      bodyPage && decodeURIComponent(n) === bodyPage.name ? `${sep}${n}={{page}}` : all,
    );
    const base = `${urlTemplate},${opts}`;
    return {
      ok: true,
      template: base,
      ...(bodyPage ? { page: { name: bodyPage.name, value: bodyPage.value, url: `${urlTemplate},${JSON.stringify({ method: 'POST', body: pageOpts })}` } } : {}),
      hits,
      notes,
      postBody: true,
    };
  }

  notes.push('{{key}} 替换时引擎会自己百分号编码，不需要你在模板里再编码一次');
  return { ok: true, template: urlTemplate, ...(page ? { page } : {}), hits, notes };
}
