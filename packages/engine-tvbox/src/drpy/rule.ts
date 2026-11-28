/**
 * drpy 规则运行时（最小可用子集，`#891` C 阶段第一步）
 *
 * ## 语料事实
 * 唯一 JS 形态站点 **468 个，其中 drpy 433（92.5%）**、catvod 35。
 * drpy 站点的 `api` 指向**引擎**（`./lib/drpy2.min.js`），真正的规则文件在 `ext`
 * （`./js/007影视.js`）—— 所以按 `api` 后缀分诊只能知道「要用 JS」，
 * 还必须读 `ext` 才能拿到规则。
 *
 * ## 本模块做什么
 * 1. `parseDrpyRule()`：在受限 `node:vm` 里执行规则文件，捕获 `var rule = {...}` 与
 *    `muban.模板.层级.字段 = '...'` 赋值（模板继承的静态部分）。
 * 2. `pdfh()` / `pdfa()`：drpy 生态的「分号定位串」取数（与 hiker 的分号 DSL 同源）。
 * 3. `parseClass()` / `categoryList()`：首页分类表与列表页取数 —— 这是「取到列表」的最小闭环。
 *
 * ## 明确不做（首版边界）
 * `lazy:'js:…'` 的二次求值、`filter` 筛选、搜索、详情、播放、变量占位 `{{ali_token}}`。
 * 这些不是「以后再说」的客套：`lazy` 里的任意 JS 需要完整沙箱与 RPC，
 * 放在 C2 与 catvod 装载一起做才不会留下半套 API 面。
 *
 * ## 安全
 * 规则文件来自用户导入的第三方配置，等于**陌生代码**。用 `node:vm` 且：
 *   · 不给 `require` / `process` / `global`（新 context 里本来就没有）；
 *   · `codeGeneration: {strings:false, wasm:false}`，堵住 `Function('…')` 逃逸；
 *   · 2 秒超时，防死循环。
 * 这不是绝对安全的边界（vm 不是隔离机制），完整隔离归 worker 池（C2）。
 */
import { runInNewContext } from 'node:vm';
import { jsoupSelect } from '@yuedu/core';

export interface DrpyRule {
  title?: string;
  host?: string;
  url?: string;
  class_parse?: string;
  class_name?: string;
  模板?: string;
  searchUrl?: string;
  filter?: unknown;
  [k: string]: unknown;
}

export interface DrpyParsed {
  rule: DrpyRule;
  /** `muban[模板名][层级名][字段名] = 规则串` */
  muban: Record<string, Record<string, Record<string, string>>>;
  /** 规则文件原文（调试面板用） */
  raw: string;
}

/** depth-limit，防规则里极深赋值把递归打爆 */
function deepNode(): Record<string, unknown> {
  return new Proxy({} as Record<string, unknown>, {
    get(t, k) {
      if (typeof k !== 'string') return undefined;
      // ★ 这些名字不能惰性生成：JSON.stringify 会找 toJSON，找到代理就会无限递归；
      //   `then` 会让 Promise 判定误把模板当 thenable；constructor/proto 是逃逸面。
      if (k === 'toJSON' || k === 'toString' || k === 'valueOf' || k === 'then'
        || k === 'constructor' || k === '__proto__') return undefined;
      if (!(k in t)) t[k] = deepNode();
      return t[k];
    },
    set(t, k, v) {
      if (typeof k === 'string') t[k] = v;
      return true;
    },
  });
}

/**
 * 解析规则文件。
 *
 * 失败时返回 `reason` 而不是抛错：导入预览要能列出「这条规则为什么不能用」。
 */
export function parseDrpyRule(text: string): { ok: true; parsed: DrpyParsed } | { ok: false; reason: string } {
  const src = String(text ?? '');
  if (!src.trim()) return { ok: false, reason: '规则文件为空' };

  const muban = deepNode();
  const ctx: Record<string, unknown> = {
    muban,
    log: () => undefined,
    console: { log: () => undefined, warn: () => undefined, error: () => undefined },
    __DRPY_RULE__: undefined as unknown,
  };
  try {
    // 捕获 `var rule = {...}`：规则文件普遍用 var 声明，末尾补一句把值带出来
    const code = `${src}\n;globalThis.__DRPY_RULE__ = (typeof rule !== 'undefined') ? rule : undefined;`;
    // 当前 @types/node 的 RunningCodeInNewContextOptions 未声明 codeGeneration，
    // 但 Node 运行时支持；用断言保留这道防 Function 逃逸的闸门。
    const vmOpts = {
      timeout: 2000,
      codeGeneration: { strings: false, wasm: false },
    } as unknown as import('node:vm').RunningCodeInNewContextOptions;
    runInNewContext(code, ctx, vmOpts);
  } catch (e) {
    return { ok: false, reason: `规则脚本执行失败：${e instanceof Error ? e.message : String(e)}` };
  }

  const rule = ctx['__DRPY_RULE__'] as DrpyRule | undefined;
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
    return { ok: false, reason: '规则文件里没有找到 var rule = {...}' };
  }

  let mubanPlain: Record<string, Record<string, Record<string, string>>> = {};
  try {
    mubanPlain = JSON.parse(JSON.stringify(muban)) as typeof mubanPlain;
  } catch {
    /* 模板里有循环引用：当作没有模板，后面取列表会如实给空 */
  }
  return { ok: true, parsed: { rule, muban: mubanPlain, raw: src } };
}

/** 定位串的一段：`选择器 [&& 取值方式]`。空串表示「这个字段本来就空」。 */
interface Segment { selector: string; modifier: string }

function parseSegment(seg: string): Segment | undefined {
  const s = seg.trim();
  if (!s) return undefined;
  const at = s.indexOf('&&');
  if (at < 0) return { selector: s, modifier: 'Text' };
  return { selector: s.slice(0, at).trim(), modifier: s.slice(at + 2).trim() || 'Text' };
}

function valueOf(el: { text: string; innerHTML: string; attrs: Record<string, string> }, mod: string): string {
  if (mod === 'Text' || mod === 'text') return el.text;
  if (mod === 'Html' || mod === 'InnerHtml' || mod === 'HTML') return el.innerHTML;
  if (mod === 'OuterHtml' || mod === 'html') return el.innerHTML;
  const attr = el.attrs[mod];
  return attr !== undefined ? attr : el.text;
}

/**
 * `pdfa(html, rule)`：按分号分段的定位串取一组值。
 *
 * 多段按**下钻**语义：每段在上一段命中的元素内部继续选，最后一段收集值。
 * 例 `'.list li;a&&Text;a&&href'` ⇒ 对每个 `li` 取 `a` 的文本与 href（两轮下钻）；
 * 单段 `'a&&Text'` ⇒ 所有 `a` 的文本。
 */
export function pdfa(html: string, rule: string): string[] {
  const segs = String(rule ?? '').split(';').map(parseSegment).filter((s): s is Segment => !!s);
  if (!segs.length) return [];

  let scopes: string[] = [String(html ?? '')];
  for (let i = 0; i < segs.length; i += 1) {
    const seg = segs[i]!;
    const last = i === segs.length - 1;
    const found: string[] = [];
    for (const scope of scopes) {
      let els: ReturnType<typeof jsoupSelect>;
      try {
        els = jsoupSelect(scope, seg.selector);
      } catch {
        els = [];
      }
      for (const el of els) {
        found.push(last ? valueOf(el, seg.modifier) : el.innerHTML || el.text);
      }
    }
    if (!found.length) {
      // 正则兜底：class_parse 第三段常写 `.*/(.*?).html` 从 id 里抠数字
      if (last) {
        const single = segs.length === 1 ? String(rule ?? '').trim() : '';
        if (single && /[()*?\\]/.test(single)) {
          try {
            const m = new RegExp(single).exec(scopes[0] ?? '');
            if (m) return [m[1] ?? m[0] ?? ''];
          } catch { /* 非法正则当作没匹配 */ }
        }
      }
      return [];
    }
    scopes = found;
  }
  return scopes;
}

/** `pdfh(html, rule)`：取第一个值（drpy 生态里最常用的取单值函数） */
export function pdfh(html: string, rule: string): string {
  return pdfa(html, rule)[0] ?? '';
}

/** 字段规则：空段保留为空字段（`'.a&&Text;;;.b&&Text'` ⇒ 5 个字段，其中 2 个空） */
export function extractFields(containerHtml: string, fieldRule: string): string[] {
  return String(fieldRule ?? '').split(';').map((seg) => {
    const p = parseSegment(seg);
    return p ? pdfh(containerHtml, seg) : '';
  });
}

/** `fy*` / `{{fl.x}}` 这类占位展开（只展开传进来的键，未提供的原样留下便于诊断） */
export function expandTemplate(tpl: string, vars: Record<string, string | number>): string {
  const braced = String(tpl ?? '').replace(/\{([A-Za-z0-9_.]+)\}/g, (whole, key: string) => {
    const v = vars[key];
    return v === undefined ? whole : String(v);
  });
  // 真实 drpy 规则里还有**裸占位**（007影视：`/show/fyclass--------fypage---.html`），
  // 只处理花括号会让这类源换页时永远请求第 1 页。
  return braced.replace(/\b(fyclass|fypage)\b/g, (whole, key: string) => {
    const v = vars[key];
    return v === undefined ? whole : String(v);
  });
}

export interface DrpyClass { tid: string; name: string }

/**
 * `class_parse` → 分类表。
 * 格式：`<容器选择器>;<名称规则>;<ID规则>`（第三段常是正则）。
 */
export function parseClass(rule: DrpyRule, html: string): DrpyClass[] {
  const cp = String(rule.class_parse ?? '').trim();
  if (!cp) return [];
  const parts = cp.split(';');
  const containerSel = (parts[0] ?? '').trim();
  const nameRule = (parts[1] ?? '').trim();
  const idRule = (parts[2] ?? '').trim();
  if (!containerSel) return [];

  let containers: ReturnType<typeof jsoupSelect> = [];
  try {
    containers = jsoupSelect(html, containerSel);
  } catch {
    return [];
  }

  return containers.map((e) => {
    const name = nameRule ? pdfh(e.outerHTML, nameRule) : e.text;
    let tid = idRule ? pdfh(e.outerHTML, idRule) : '';
    if (tid && idRule && /[()*?\\]/.test(idRule)) {
      // id 规则是正则时，优先对元素的 href 做匹配（class_parse 常见写法）
      const href = Object.entries(e.attrs).find(([k]) => /href|data|url/i.test(k))?.[1] ?? e.outerHTML;
      tid = pdfh(href, idRule) || tid;
    }
    return { tid, name: name || e.text };
  }).filter((c) => c.name || c.tid);
}

export interface DrpyItem {
  title: string;
  id: string;
  pic?: string;
  /** 原始字段（调试面板要「取到了什么」，原样保留） */
  fields: string[];
}

/**
 * 列表页取数：用规则的 `模板` 找到 `muban[模板].二级.tabs / .desc`。
 *
 * 字段映射采用 drpy 模板的通用约定：第 0 段 = 标题，其后第一个非空值 = id，
 * 形如 http(s) 的值 = 封面。**不同模板的字段顺序不完全一致**，
 * 所以原始 fields 一并回传，界面/调试面板可以据此修正映射（C2 再按模板细化）。
 */
export function categoryList(
  parsed: DrpyParsed,
  html: string,
): DrpyItem[] {
  const tplName = String(parsed.rule.模板 ?? '').trim();
  // 规则里没写「模板」但只定义了一个模板时用它兜底（drpy 老规则偶有这种写法）
  const keys = Object.keys(parsed.muban);
  const chosen = tplName || (keys.length === 1 ? keys[0] : '');
  const tpl = chosen ? parsed.muban[chosen] : undefined;
  const level = tpl?.['二级'] ?? tpl?.['首页'] ?? tpl?.['一级'];
  if (!level) return [];
  const tabsSel = String(level['tabs'] ?? '').trim();
  const descRule = String(level['desc'] ?? '').trim();
  if (!tabsSel || !descRule) return [];

  let containers: ReturnType<typeof jsoupSelect> = [];
  try {
    containers = jsoupSelect(html, tabsSel);
  } catch {
    return [];
  }

  const items: DrpyItem[] = [];
  for (const e of containers) {
    const fields = extractFields(e.outerHTML, descRule);
    const nonEmpty = fields.filter(Boolean);
    if (!nonEmpty.length) continue;
    const title = nonEmpty[0] ?? '';
    const pic = nonEmpty.find((f) => /^https?:\/\//i.test(f));
    const id = nonEmpty.find((f) => f !== title && f !== pic) ?? title;
    items.push({ title, id, ...(pic ? { pic } : {}), fields });
  }
  return items;
}
