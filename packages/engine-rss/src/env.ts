/**
 * RSS 引擎的求值环境（第二批：RssParserByRule 规则引擎）
 *
 * 为什么单独一个文件：`AnalyzeRule`（core/selector）需要 `AnalyzeEnv`（JS 求值器、
 * 变量作用域、URL 绝对化），engine-legado 的 `makeEnv` 与书源上下文强耦合且不导出。
 * RSS 源规则（语料 236/331 个带 ruleArticles，其中 149 个的字段规则含 JS/{{}}）
 * 需要一份**精简但同源**的 env 构造 —— 求值器、worker 池路由、规则桥全部用
 * core 的同一套实现（createJsEvaluator / createHybridJsEvaluator），
 * 只有 source 桩按 RssSource 字段裁剪。
 *
 * URL 构建对齐上游（2026-10-06 精读，全部有源码依据）：
 *  - `RssViewModel.getSingleUrl`（sortUrl）：① `<js>`/`@js:` 前缀**先执行**（结果非空才替换）；
 *    ② 含 `::` 取后段；③ 空回落 sourceUrl —— 顺序不能反（第一批只做了 ②，JS 型 19 源必挂）。
 *  - `Rss.getArticlesAwait` → `AnalyzeUrl(sortUrl, page, key, baseUrl=sourceUrl)`：
 *    `{{}}` 内嵌求值（`{{page}}`/`{{key}}`/`{{java.base64Encode(...)}}`/规则 `{{$..x}}`）。
 *  - searchUrl 同走 AnalyzeUrl（无 `::` 逻辑）。
 */

import {
  AnalyzeRule,
  createJsEvaluator,
  createHybridJsEvaluator,
  isRuleExpr,
  jsonGetString,
  resolveUrl,
  type AnalyzeEnv,
  type EngineContext,
  type JsSandboxPool,
} from '@yuedu/core';
import type { RssSourceRule } from './model/rss-source';

/** 兜底留痕（对齐铁律 3：静默兜底 = 形同问题的温床；同 key 只打一次防刷屏） */
const warned = new Set<string>();
export function warnOnce(key: string, msg: string): void {
  if (warned.has(key)) return;
  warned.add(key);
  console.log(`[rss] ${msg}`);
}

/** 源级默认请求头：RSS 源的 header 97/131 是纯 JSON；非 JSON 的本批不解析（留痕，请求退回引擎默认头） */
export function parseSourceHeaders(rule: RssSourceRule): Record<string, string> {
  const raw = rule.header?.trim();
  if (!raw) return {};
  try {
    const o = JSON.parse(raw) as unknown;
    if (o && typeof o === 'object' && !Array.isArray(o)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(o as Record<string, unknown>)) out[k] = String(v ?? '');
      return out;
    }
  } catch {
    /* 非 JSON（可能 @js: 型）—— 留痕后按空处理 */
  }
  warnOnce(`header:${rule.sourceUrl}`, `源 ${rule.sourceName}(${rule.sourceUrl}) 的 header 非 JSON，本引擎暂不解析（按无自定义头请求）`);
  return {};
}

/**
 * RSS 源的 `source` 桩（对齐上游 BaseSource JS 可用面，按 RSS 源实际用到的方法裁剪）：
 * 字段展开 + key/getKey + get/put + getVariable/setVariable/putVariable + getHeaderMap + getComment。
 * get/put 与 getVariable 两套命名空间分开（对齐 BaseSource.kt:336-356 的两套 CacheManager 键），
 * 落点为本次请求的 variables（跨请求持久化待与书源统一时接入，本批请求内一致即可）。
 */
export function makeRssSourceStub(
  ctx: EngineContext,
  rule: RssSourceRule,
  sourceHeaders: () => Record<string, string>,
): Record<string, unknown> {
  const kvKey = 'rss-cache';
  const readCache = (): Record<string, string> => {
    try {
      return JSON.parse((ctx.variables.get(kvKey) as string | undefined) ?? '{}') as Record<string, string>;
    } catch {
      return {};
    }
  };
  const writeCache = (o: Record<string, string>): void => ctx.variables.set(kvKey, JSON.stringify(o));
  return {
    ...rule,
    ...rule.raw,
    sourceUrl: rule.sourceUrl,
    sourceName: rule.sourceName,
    sourceGroup: rule.sourceGroup ?? '',
    sourceComment: rule.sourceComment ?? '',
    key: rule.sourceUrl,
    getKey: () => rule.sourceUrl,
    get: (k: unknown) => readCache()[String(k)] ?? '',
    put: (k: unknown, v: unknown) => {
      const o = readCache();
      o[String(k)] = String(v ?? '');
      writeCache(o);
    },
    getVariable: () => (ctx.variables.get('sourceVariable') as string | undefined) ?? '',
    setVariable: (v: unknown) => ctx.variables.set('sourceVariable', String(v ?? '')),
    putVariable: (v: unknown) => ctx.variables.set('sourceVariable', String(v ?? '')),
    getHeaderMap: () => sourceHeaders(),
    getComment: () => rule.sourceComment ?? '',
  };
}

/** DOM/JSON 值 → worker 可序列化描述符（对齐 legado 引擎 describeRuleNode：worker 侧重建 jsoup 活列表） */
function describeRuleNode(n: unknown): {
  outerHTML: string;
  innerHTML: string;
  text: string;
  attrs: Record<string, string>;
} {
  const attrs: Record<string, string> = {};
  if (n && typeof n === 'object' && 'outerHTML' in (n as Record<string, unknown>)) {
    const el = n as unknown as {
      outerHTML?: string;
      innerHTML?: string;
      textContent?: string;
      tagName?: string;
      attributes?: ArrayLike<{ name?: string; value?: string }>;
    };
    const list = el.attributes;
    if (list) {
      for (let i = 0; i < list.length; i += 1) {
        const a = list[i];
        if (a?.name) attrs[String(a.name)] = String(a.value ?? '');
      }
    }
    attrs['tagName'] = String(el.tagName ?? '').toLowerCase();
    return {
      outerHTML: String(el.outerHTML ?? ''),
      innerHTML: String(el.innerHTML ?? ''),
      text: String(el.textContent ?? ''),
      attrs,
    };
  }
  const s = n == null ? '' : typeof n === 'object' ? JSON.stringify(n) : String(n);
  return { outerHTML: s, innerHTML: s, text: s, attrs: {} };
}

/**
 * 构造 AnalyzeEnv（求值器走 core 同一套：L1 同步 + hybrid worker 池路由）。
 * `baseUrl` = sortUrl（每次请求更新 —— envRef 引用当前 env，toAbsolute 惰性取 baseUrl）。
 */
export function makeRssEnv(
  ctx: EngineContext,
  rule: RssSourceRule,
  baseUrl: string,
  /**
   * RSS 文章实体字段（`rssArticle`）—— 上游 `AnalyzeRule(rssArticle, rssSource)` 的 ruleData。
   * 只在正文阶段有值（列表阶段还没有单篇文章）。
   */
  rssData?: Record<string, unknown>,
): AnalyzeEnv {
  const sourceHeaders = () => parseSourceHeaders(rule);
  const javaExtra: Record<string, unknown> = {
    putVariable: (k: string, v: string) => ctx.variables.set(k, v),
  };
  let envRef: AnalyzeEnv | undefined;
  const evalRuleFull = (r: string, value: unknown): string => {
    const rr = r.trim();
    if (value != null && typeof value === 'object' && /^(\$\.|\$\[)/.test(rr)) {
      return jsonGetString(rr, value, { baseUrl, variables: ctx.variables, jsEval: () => '' });
    }
    if (envRef && value != null && value !== '') {
      try {
        return new AnalyzeRule(envRef).setContent(value, baseUrl).syncGetString(rr);
      } catch {
        return '';
      }
    }
    return '';
  };
  const onToast = (m: string): void => {
    const text = String(m ?? '').trim();
    if (!text) return;
    (ctx.toastSink)?.push(text);
    console.log(`[rss-toast] · 源 ${rule.sourceName}(${ctx.sourceId}) ${text}`);
  };
  const syncEvalOpts = {
    variables: ctx.variables,
    cookies: ctx.cookies,
    lib: rule.raw.jsLib || undefined,
    javaExtra,
    evalRule: evalRuleFull,
    onToast,
    getSourceHeaders: sourceHeaders,
    sourceLabel: `${rule.sourceName || '(无名)'}(${ctx.sourceId})`,
  };
  const env: AnalyzeEnv = {
    baseUrl,
    variables: ctx.variables,
    javaExtra,
    sourceData: makeRssSourceStub(ctx, rule, sourceHeaders),
    ...(rssData ? { rssData } : {}),
    jsEvalSync: createJsEvaluator(syncEvalOpts),
    jsEval: createHybridJsEvaluator({
      ...syncEvalOpts,
      pool: ctx.sandbox as JsSandboxPool,
      renderer: ctx.webRenderer,
      ruleBridge: async (op: 'elements' | 'strings', ruleStr: string, content: string) => {
        const e2 = envRef;
        if (!e2) return [];
        try {
          const ar = new AnalyzeRule(e2).setContent(content, baseUrl);
          if (op === 'strings') return await ar.getStringList(ruleStr);
          const els = (await ar.getElements(ruleStr)) as unknown[];
          const arr = Array.isArray(els) ? els : [els];
          return arr.filter((x) => x != null).map(describeRuleNode);
        } catch (e) {
          warnOnce('rule-bridge', `规则桥求值失败（java.${op === 'strings' ? 'getStringList' : 'getElements'}）：${e instanceof Error ? e.message : String(e)}`);
          return [];
        }
      },
      http: async (r) => {
        const resp = await ctx.http.request(r.url, {
          method: r.method,
          headers: r.headers,
          ...(r.body !== undefined ? { body: r.body } : {}),
        });
        const body = typeof resp.body === 'string' ? resp.body : Buffer.from(resp.body).toString('utf-8');
        return { status: resp.status, headers: resp.headers, body };
      },
    }),
    toAbsolute: (u) => resolveUrl(envRef?.baseUrl ?? baseUrl, u),
    putVariable: (k, v) => ctx.variables.set(k, v),
  };
  envRef = env;
  return env;
}

/** `<js>`/`@js:` 前缀识别（大小写不敏感，对齐 RssViewModel.startsWith(x, false)） */
function jsPrefixOf(tpl: string): string | null {
  const t = tpl.trimStart();
  if (/^@js:/i.test(t)) return t.slice(4);
  const m = t.match(/^<js>([\s\S]*)<\/js>/i);
  if (m) return m[1]!;
  return null;
}

/**
 * URL 内嵌 `{{}}` 求值（对齐 legado 引擎 interpUrl / AnalyzeUrl.evalJS）：
 * `{{page}}`/`{{key}}`/`{{java.base64Encode(...)}}` 走 JS（page/key/baseUrl 绑定），
 * `{{$..x}}`/`{{@css:}}` 规则形态走 AnalyzeRule（isRuleExpr 判别，不猜测）。
 */
async function interpUrl(
  tpl: string,
  vars: { page: number; key?: string },
  env: AnalyzeEnv,
): Promise<string> {
  const matches = [...tpl.matchAll(/\{\{([\w\W]*?)\}\}/g)];
  if (!matches.length) return tpl;
  let out = '';
  let last = 0;
  for (const m of matches) {
    const idx = m.index ?? 0;
    out += tpl.slice(last, idx);
    last = idx + m[0].length;
    const param = (m[1] as string).trim();
    let v: unknown;
    if (isRuleExpr(param)) {
      v = await new AnalyzeRule(env).setContent('').getString(param);
    } else {
      v = await env.jsEval(param, {
        $: '',
        result: '',
        key: vars.key ?? '',
        page: vars.page,
        baseUrl: env.baseUrl ?? '',
        source: env.sourceData ?? {},
      });
    }
    out += v == null ? '' : String(v);
  }
  out += tpl.slice(last);
  return out;
}

/** `url,{options}` 剥离（AnalyzeUrl 的 UrlOption；本批 feed 全 GET，headers/method 留痕后忽略） */
function stripUrlOptions(u: string, rule: RssSourceRule): string {
  const i = u.indexOf(',{');
  if (i < 0) return u;
  warnOnce(`urlopt:${rule.sourceUrl}`, `源 ${rule.sourceName}(${rule.sourceUrl}) 的 URL 带 ,{options}（method/headers 等），本引擎暂按纯 GET 处理`);
  return u.slice(0, i);
}

/**
 * 列表/搜索 URL 构建（对齐 RssViewModel.getSingleUrl + AnalyzeUrl）：
 * ① `<js>`/`@js:` 先执行（结果非空才替换）；② `::` 取后段（仅 sortUrl 分类语法）；
 * ③ 后段仍可是 `@js:` 型 → 再执行（AnalyzeUrl 对 JS URL 的语义）；
 * ④ `{{}}` 求值（page/key 绑定）；⑤ 相对 URL 以 sourceUrl 为基准补全（AnalyzeUrl baseUrl 语义）；
 * ⑥ `,{options}` 剥离留痕。
 */
export async function buildFeedUrl(
  tpl: string,
  rule: RssSourceRule,
  env: AnalyzeEnv,
  opts: { page: number; key?: string; stripSortPrefix?: boolean },
): Promise<string> {
  let raw = tpl.trim();
  if (!raw) return rule.sourceUrl;
  const runJs = async (code: string): Promise<string | null> => {
    try {
      // ⚠️ bindings **不传 java**：java 由求值器注入（makeJavaStub 的 Proxy，含 ajax/toast/base64Encode…），
      // 传 env.javaExtra 会遮蔽它 —— 实测 sortUrl JS 报 `java.ajax is not a function`（2026-10-06 冒烟）。
      const result = await env.jsEval(code, {
        source: env.sourceData ?? {},
        baseUrl: env.baseUrl ?? '',
        page: opts.page,
        key: opts.key ?? '',
        result: '',
      });
      return result != null && String(result).trim() ? String(result).trim() : null;
    } catch (e) {
      // 上游 sortUrl JS 失败 → result 空 → AnalyzeUrl 对 `<js>…` 原文再跑也失败 = 请求失败。
      // 留原文继续会打出 `<js>…` 开头的垃圾 URL（实测教训），显式报错比静默跑错好。
      throw new Error(`sortUrl JS 执行失败（源 ${rule.sourceName}）：${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const js = jsPrefixOf(raw);
  if (js) {
    const result = await runJs(js);
    if (result) raw = result;
  }
  if (opts.stripSortPrefix && raw.includes('::')) {
    raw = raw.split('::')[1]!.trim();
    // `::` 后段仍可能是 `@js:` 型（AnalyzeUrl 语义）
    const js2 = jsPrefixOf(raw);
    if (js2) {
      const result = await runJs(js2);
      if (result) raw = result;
    }
  }
  raw = await interpUrl(raw, opts, env);
  raw = stripUrlOptions(raw.trim(), rule);
  // 相对 URL 补全（上游 AnalyzeUrl baseUrl=sourceUrl → NetworkUtils.getAbsoluteURL）：
  // 绝对 URL / data: URL 原样；javascript: 返回空（上游同）；其余按相对补全
  if (/^javascript:/i.test(raw)) return '';
  if (!/^https?:\/\//i.test(raw) && !/^data:/i.test(raw)) {
    raw = resolveUrl(rule.sourceUrl, raw);
  }
  return raw;
}
