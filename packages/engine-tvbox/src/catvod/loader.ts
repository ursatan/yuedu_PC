/**
 * `#891` C4：catvod 模块图加载
 *
 * catvod 蜘蛛通常写成：
 * ```
 * import { load, _ } from './lib/cat.js';
 * export function __jsEvalReturn(){ … }
 * ```
 * 主文件与依赖都在**同一目录**（`js/cat/` + `js/cat/lib/cat.js`）。本模块负责：
 *   · 主文件：优先进口时随源保存的 `_ruleText`；否则按 URL 取；
 *   · 依赖：交给宿主注入的 `catvodModuleLoader`（本地资产 / 本地包 / 站内缓存），
 *     宿主没接时仅支持 http(s) 相对导入（引擎自己用 `ctx.http` 取）。
 *
 * ⚠️ 不把第三方 `cat.js` 打进本仓：它是用户配置里的文件。远程源能取到就取，
 * 取不到就如实报「缺模块」——不内置任何解析/网盘实现。
 */
import type { EngineContext } from '@yuedu/core';

import type { TvBoxSite } from '@yuedu/tvbox-config';
import { collectImports, type CatvodModuleInput } from './esm';

export interface CatvodModuleRequest {
  spec: string;
  /** 导入方 id（主文件为其 api；依赖为其解析后的 id） */
  from: string;
  site: TvBoxSite;
  kind: 'main' | 'import';
}

export interface CatvodModuleText {
  text: string;
  /** 宿主可指定稳定 id（缺省按 from + spec 解析） */
  id?: string;
}

export type CatvodModuleLoader = (
  req: CatvodModuleRequest,
) => Promise<CatvodModuleText | undefined> | CatvodModuleText | undefined;

export interface CatvodGraph {
  entryId: string;
  modules: Map<string, CatvodModuleInput>;
}

function isHttp(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

function textOf(body: string | ArrayBuffer): string {
  if (typeof body === 'string') return body;
  try {
    return new TextDecoder().decode(body);
  } catch {
    return String(body);
  }
}

async function httpText(ctx: EngineContext, url: string): Promise<string> {
  const res = await ctx.http.request(url, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: ctx.signal,
  });
  if (res.status >= 400) throw new Error(`HTTP ${res.status}`);
  return textOf(res.body);
}

/** 解析依赖 id：绝对 URL 直接用；相对导入从导入方解析；本地协议按 `from::spec` 归一 */
function resolveId(from: string, spec: string, explicit?: string): string {
  if (explicit) return explicit;
  if (isHttp(spec)) return spec;
  if (isHttp(from)) {
    try {
      return new URL(spec, from).toString();
    } catch {
      return `${from}::${spec}`;
    }
  }
  return `${from}::${spec}`;
}

export interface LoadCatvodGraphOptions {
  site: TvBoxSite;
  /** 随源保存的规则原文（本地 `.js` 蜘蛛） */
  ruleText?: string;
  ctx: EngineContext;
  loader?: CatvodModuleLoader;
  /** 进程内缓存（引擎实例持有；键为模块 id / URL） */
  cache?: Map<string, string>;
}

/**
 * 递归加载模块图。只支持**静态相对导入**；`cheerio`/`lodash` 这类裸模块名
 * 必须由宿主 loader 提供（cat.js 属于源自带文件，不是 npm 依赖）。
 */
export async function loadCatvodGraph(opts: LoadCatvodGraphOptions): Promise<CatvodGraph> {
  const { site, ruleText, ctx, loader } = opts;
  const cache = opts.cache ?? new Map<string, string>();
  const api = String(site.api ?? '').trim();
  if (!api) throw new Error('该源没有 api');

  const modules = new Map<string, CatvodModuleInput>();
  const entryId = api;

  const readOne = async (id: string, spec: string, from: string, kind: 'main' | 'import'): Promise<string> => {
    // 主文件来自 `_ruleText` 时不走缓存：重新导入同名源应当立刻用新原文
    if (kind === 'main' && ruleText) return ruleText;

    const hit = cache.get(id);
    if (hit !== undefined) return hit;

    if (loader) {
      const r = await loader({ spec, from, site, kind });
      if (r && typeof r.text === 'string') {
        cache.set(id, r.text);
        return r.text;
      }
    }

    if (isHttp(id)) {
      const text = await httpText(ctx, id);
      cache.set(id, text);
      return text;
    }
    throw new Error(`缺少模块「${spec}」（源未随带该文件，宿主的 catvodModuleLoader 也没有提供）`);
  };

  const visiting = new Set<string>();
  const load = async (id: string, spec: string, from: string, kind: 'main' | 'import'): Promise<void> => {
    if (modules.has(id)) return;
    if (visiting.has(id)) return; // 循环依赖：先占位，后续由缓存收口
    visiting.add(id);

    const text = await readOne(id, spec, from, kind);
    const deps: Record<string, string> = {};
    modules.set(id, { text, deps });
    for (const imp of collectImports(text)) {
      const depId = resolveId(id, imp.spec);
      deps[imp.spec] = depId;
      await load(depId, imp.spec, id, 'import');
    }
    visiting.delete(id);
  };

  await load(entryId, api, api, 'main');
  return { entryId, modules };
}
