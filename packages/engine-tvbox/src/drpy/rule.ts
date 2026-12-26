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

import { runListJs } from './lazy';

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
  /**
   * `#1087` `$js.toString(() => { … })`：drpy2 的语法糖，把**箭头函数体**转成 `js:` 懒执行串
   * （实现逐字对齐 `data/TVBox/JS/lib/drpy2.js:344` 的 `$js`）。
   *
   * 为什么必须有：官方源（腾讯/芒果/爱奇艺）的 `二级`/`搜索` 普遍这么写，
   * 缺了它会直接 `ReferenceError: $js is not defined` ⇒ 整个规则解析失败，连分类都拿不到。
   */
  const $js = {
    toString(func: unknown): string {
      const strfun = typeof func === 'function' ? func.toString() : String(func ?? '');
      return strfun.replace(/^\(\)(\s+)?=>(\s+)?\{/, 'js:').replace(/\}$/, '');
    },
  };
  const ctx: Record<string, unknown> = {
    muban,
    $js,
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

type JsoupEl = ReturnType<typeof jsoupSelect>[number];

/**
 * 定位串的一段：`选择器[&&选择器…][&&取值方式]`。
 *
 * drpy 的 `&&` 既可接取值方式（`Text` / 属性名），也可继续下钻选择器
 * （`'.content_playlist:eq(#id)&&li'`、`'.stui-vodlist__head h4'`）。
 * 旧实现只按**第一个** `&&` 切，把 `&&li` 当成属性名 —— 列表与详情都会取空。
 */
interface Segment { selectors: string[]; modifier?: string }

const TEXT_MODS = /^(Text|text|Html|InnerHtml|HTML|OuterHtml|outerHtml|html|ownText|OwnText)$/;
const TAG_NAMES = /^(a|abbr|article|aside|audio|b|blockquote|body|br|button|dd|div|dl|dt|em|figcaption|figure|footer|form|h[1-6]|head|header|hr|html|i|iframe|img|input|li|main|nav|ol|option|p|pre|section|select|small|source|span|strong|table|tbody|td|textarea|tfoot|th|thead|tr|u|ul|video|wbr)$/i;

/** 最后一段是「继续选元素」还是「取值」 */
function isSelectorPart(part: string): boolean {
  if (!part) return false;
  return /^[.#\[:]/.test(part) || /[\s>~+]/.test(part) || TAG_NAMES.test(part);
}

function parseSegment(seg: string): Segment | undefined {
  const parts = String(seg ?? '').split('&&').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return undefined;
  // 单段：纯选择器，取值默认 Text（`pdfa('.list li')` 取所有 li 文本）
  if (parts.length === 1) return { selectors: parts, modifier: 'Text' };
  const last = parts[parts.length - 1]!;
  if (isSelectorPart(last) && !TEXT_MODS.test(last)) return { selectors: parts };
  return { selectors: parts.slice(0, -1), modifier: last };
}

function valueOf(el: JsoupEl, mod: string): string {
  if (mod === 'Text' || mod === 'text' || mod === 'ownText' || mod === 'OwnText') return el.text;
  if (mod === 'Html' || mod === 'InnerHtml' || mod === 'HTML' || mod === 'html') return el.innerHTML;
  if (mod === 'OuterHtml' || mod === 'outerHtml') return el.outerHTML;
  const attr = el.attrs[mod];
  return attr !== undefined ? attr : '';
}

/**
 * 选择器链求值：返回**元素本身**（不是 outerHTML 字符串），供 tabs/lists 逐项取值。
 *
 * 逐级把「元素」传给下一级（下一级用它的 outerHTML 重新解析，语义等价于
 * jsoup 的 `Element.select`）。
 */
export function queryElements(html: string, seg: string): JsoupEl[] {
  const p = parseSegment(seg);
  if (!p) return [];
  let scopes: JsoupEl[] = [{ outerHTML: String(html ?? ''), innerHTML: '', text: '', attrs: {} }];
  for (const sel of p.selectors) {
    const next: JsoupEl[] = [];
    for (const sc of scopes) {
      try {
        next.push(...jsoupSelect(sc.outerHTML, sel));
      } catch {
        /* 非法选择器当作没命中 */
      }
    }
    if (!next.length) return [];
    scopes = next;
  }
  return scopes;
}

// 正则兜底：class_parse 第三段常写「.*/(.*?).html」从 id 里抠数字
function regexPick(html: string, seg: string): string | undefined {
  const s = String(seg ?? '').trim();
  if (!s.includes('/') && !s.includes('\\')) return undefined;
  try {
    const m = new RegExp(s).exec(String(html ?? ''));
    return m ? (m[1] ?? m[0] ?? '') : undefined;
  } catch {
    return undefined;
  }
}

/**
 * `pdfa(html, rule)`：按分号分段的定位串取一组值。
 *
 * 多段按**下钻**语义：每段在上一段命中的元素内部继续选，最后一段收集值。
 * 例 `'.list li;a&&Text;a&&href'` ⇒ 对每个 `li` 取 `a` 的文本与 href（两轮下钻）；
 * 单段 `'a&&Text'` ⇒ 所有 `a` 的文本。
 */
export function pdfa(html: string, rule: string): string[] {
  const raw = String(rule ?? '').trim();
  const segs = raw.split(';').map((s) => s.trim()).filter(Boolean);
  if (!segs.length) return [];

  if (segs.length === 1) {
    const p = parseSegment(segs[0]!);
    const els = queryElements(html, segs[0]!);
    if (!els.length) {
      const re = regexPick(html, segs[0]!);
      return re === undefined ? [] : [re];
    }
    const mod = p?.modifier ?? 'Text';
    return els.map((el) => valueOf(el, mod));
  }

  let scopes: string[] = [String(html ?? '')];
  for (let i = 0; i < segs.length; i += 1) {
    const seg = segs[i]!;
    const last = i === segs.length - 1;
    const p = parseSegment(seg);
    const found: string[] = [];
    for (const scope of scopes) {
      const els = queryElements(scope, seg);
      for (const el of els) {
        found.push(last ? valueOf(el, p?.modifier ?? 'Text') : el.outerHTML);
      }
    }
    if (!found.length) {
      if (last) {
        const re = regexPick(scopes[0] ?? '', seg);
        if (re !== undefined) return [re];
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
 * `#1087` `class_name` / `class_url` → 分类表（drpy 的**静态分类**写法）。
 *
 * 官方源（腾讯 `腾云驾雾`、芒果 `百忙无果`、爱奇艺 `奇珍异兽`）都不写 `class_parse`
 * （那要从首页 DOM 抠），而是把分类名/ID 直接列出来。两串按 `&` 切、**按下标配对**；
 * `class_url` 缺省时 tid = 下标 + 1（drpy 的默认语义）。
 */
function classesFromNames(rule: DrpyRule): DrpyClass[] {
  const names = String(rule.class_name ?? '').split('&').map((s) => s.trim()).filter(Boolean);
  if (!names.length) return [];
  const urls = String(rule.class_url ?? '').split('&').map((s) => s.trim());
  return names.map((name, i) => ({ tid: urls[i] || String(i + 1), name }));
}

/**
 * `class_parse` → 分类表。
 * 格式：`<容器选择器>;<名称规则>;<ID规则>`（第三段常是正则）。
 *
 * 没有 `class_parse` 时退回 `class_name`/`class_url`（见 `classesFromNames`）——
 * 静态分类的源同样是合法规则，不该因为「首页没有分类 DOM」就整条源判成空。
 */
export function parseClass(rule: DrpyRule, html: string): DrpyClass[] {
  const cp = String(rule.class_parse ?? '').trim();
  if (!cp) return classesFromNames(rule);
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

/** 相对地址补全（列表页地址作 base；`//x` 协议相对也接上） */
export function toAbsolute(href: string, base: string): string {
  const h = String(href ?? '').trim();
  if (!h) return '';
  if (/^(https?:)?\/\//i.test(h)) return h.startsWith('//') ? `https:${h}` : h;
  if (/^[a-z][a-z0-9+.-]*:/i.test(h)) return h; // magnet:/ed2k:/push: 等保持原样
  if (!base) return h;
  const m = /^(https?:\/\/[^/]+)/i.exec(base);
  const origin = m ? m[1] : base.replace(/\/$/, '');
  if (h.startsWith('/')) return `${origin}${h}`;
  return `${origin}/${h.replace(/^\.\//, '')}`;
}

/* ---------------- JSON 形态（`json:` 列表 / `is_json` 详情） ---------------- */

/** 从 JSON 里按 `a.b[0].c`（`||` 分隔备选）取值；取不到返回 undefined。 */
export function jsonGet(root: unknown, expr: string): unknown {
  for (const alt of String(expr ?? '').split('||')) {
    const path = alt.trim().replace(/^\$\.?/, '');
    if (!path) continue;
    const tokens = path.match(/[^.[\]]+|\[\d+\]/g) ?? [];
    let cur: unknown = root;
    let ok = true;
    for (const tok of tokens) {
      if (/^\[\d+\]$/.test(tok)) {
        if (!Array.isArray(cur)) { ok = false; break; }
        cur = cur[Number(tok.slice(1, -1))];
      } else if (cur && typeof cur === 'object') {
        cur = (cur as Record<string, unknown>)[tok];
      } else {
        ok = false;
        break;
      }
      if (cur === undefined || cur === null) { ok = false; break; }
    }
    if (ok && cur !== undefined && cur !== null && cur !== '') return cur;
  }
  return undefined;
}

/** JSON 值转字符串（数组取首项；对象不猜） */
export function jsonText(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (Array.isArray(v)) return jsonText(v[0]);
  if (typeof v === 'object') return '';
  return String(v);
}

/** JSON 容器路径 → 数组（`list` / `data.list` / `data[0].list`） */
export function jsonList(root: unknown, expr: string): unknown[] {
  const v = jsonGet(root, expr);
  return Array.isArray(v) ? v : [];
}

/**
 * 列表页取数。
 *
 * 真实 drpy 规则的列表模板在 `一级`（HTML 定位串或 `json:`），**不是** `muban[...]['二级']`
 * （那是详情页模板）。旧实现拿详情模板当列表模板 ⇒ 真实源几乎全部取空。
 * 现在的顺序：
 *   1. `一级` 是 `json:` → JSON 列表；
 *   2. `一级` 是定位串 → 容器 + 标题/封面/备注/链接字段（上游 p0..p5 同序）；
 *   3. 都没有时，退回旧的 `muban[模板].二级.tabs/desc`（保留早先本地规则的兼容）。
 */
/** `#1087` `一级:'js:…'` 需要宿主注入同步取数与上下文（不注入就退回「拿不到列表」） */
export interface CategoryListOptions {
  /** 列表页地址（脚本里的 `input`） */
  listUrl?: string;
  /** 当前分类 id（`MY_CATE`） */
  tid?: string;
  /** 规则 headers（`fetch_params.headers` 的初值） */
  headers?: Record<string, string>;
  host?: string;
  request?: (url: string, headers?: Record<string, string>) => string;
}

export function categoryList(
  parsed: DrpyParsed,
  html: string,
  baseUrl = '',
  opts: CategoryListOptions = {},
): DrpyItem[] {
  const rule = parsed.rule;
  const primary = String(rule['一级'] ?? '').trim();
  if (primary) {
    const fromPrimary = primary.startsWith('js:')
      ? jsCategoryList(primary, baseUrl, opts)
      : primary.startsWith('json:')
        ? jsonCategoryList(primary, html, baseUrl)
        : htmlCategoryList(primary, html, baseUrl);
    if (fromPrimary.length) return fromPrimary;
  }

  // —— 兼容：老规则把列表模板写在 muban[...]['二级'] ——
  const tplName = String(rule.模板 ?? '').trim();
  // 规则里没写「模板」但只定义了一个模板时用它兜底（drpy 老规则偶有这种写法）
  const keys = Object.keys(parsed.muban);
  const chosen = tplName || (keys.length === 1 ? keys[0] : '');
  const tpl = chosen ? parsed.muban[chosen] : undefined;
  const level = tpl?.['二级'] ?? tpl?.['首页'] ?? tpl?.['一级'];
  if (!level || typeof level !== 'object') return [];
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

/**
 * `js:` 列表（`#1087`）：脚本自己发请求、自己 `setResult(d)`。
 * 宿主没注入同步取数时返回空 —— 与改造前行为一致（上层会退化成「只给分类」）。
 */
function jsCategoryList(script: string, baseUrl: string, opts: CategoryListOptions): DrpyItem[] {
  if (!opts.request) return [];
  const r = runListJs(script, {
    input: opts.listUrl || baseUrl,
    ...(opts.tid !== undefined ? { tid: opts.tid } : {}),
    ...(opts.headers ? { headers: opts.headers } : {}),
    ...(opts.host ? { host: opts.host } : {}),
    request: opts.request,
  });
  if (!r.ok) return [];
  return r.items.map((it) => ({
    title: it.title,
    id: it.id,
    ...(it.pic ? { pic: toAbsolute(it.pic, baseUrl) } : {}),
    fields: [it.title, it.pic ?? '', it.desc ?? '', it.id],
  }));
}

/**
 * HTML 列表：`容器;标题;封面;备注;链接[;内容]`。
 * 与上游 `categoryParse` 的 p0..p5 下标一致；链接取不到时用标题兜底。
 */
function htmlCategoryList(ruleStr: string, html: string, baseUrl: string): DrpyItem[] {
  const parts = ruleStr.split(';');
  const container = (parts[0] ?? '').trim();
  if (!container) return [];
  const els = queryElements(html, container);
  const items: DrpyItem[] = [];
  for (const el of els) {
    const fields: string[] = [];
    for (let i = 1; i < parts.length; i += 1) {
      const seg = parts[i]!.trim();
      fields.push(seg ? pdfh(el.outerHTML, seg) : '');
    }
    const title = (fields[0] ?? '').trim();
    const pic = toAbsolute((fields[1] ?? '').trim(), baseUrl);
    const link = (fields[3] ?? '').trim() || (fields[fields.length - 1] ?? '').trim();
    if (!title && !link) continue;
    items.push({ title, id: link || title, ...(pic ? { pic } : {}), fields });
  }
  return items;
}

/** `json:容器;标题;封面;备注;id[;内容]`（drpy 的 `搜索` / `一级` JSON 写法） */
function jsonCategoryList(ruleStr: string, html: string, baseUrl: string): DrpyItem[] {
  let root: unknown;
  try {
    root = JSON.parse(html);
  } catch {
    return [];
  }
  const parts = ruleStr.replace(/^json:/, '').split(';');
  const container = (parts[0] ?? '').trim();
  const list = jsonList(root, container);
  const items: DrpyItem[] = [];
  for (const row of list) {
    const fields = parts.slice(1).map((seg) => (seg.trim() ? jsonText(jsonGet(row, seg)) : ''));
    const title = (fields[0] ?? '').trim();
    const pic = toAbsolute((fields[1] ?? '').trim(), baseUrl);
    const link = (fields[3] ?? '').trim() || (fields[fields.length - 1] ?? '').trim();
    if (!title && !link) continue;
    items.push({ title, id: link || title, ...(pic ? { pic } : {}), fields });
  }
  return items;
}
