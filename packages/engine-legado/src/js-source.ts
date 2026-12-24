/**
 * **单文件 JS 书源（`mainJs`）** —— 对齐 Legado `model/jsSource/*`（用户 2026-12-08 `#979`）。
 *
 * ## 上游事实（`F:\legado` 实证，详见 `docs/live/notes-js-source.md`）
 *  · 一个 `.js` 文本就是整个书源：`config`（品牌字段）+ **必需** `search(key,page)` /
 *    `getChapters(book)` / `getContent(chapter,book,nextChapterUrl)`；可选 `getBookInfo` / `explore` /
 *    `login*` / `getContentBatch`；段评 `getReviewSummary` + `getReviewDetail`（+ 可选 `getReviewReplies`）；
 *  · `JsSourceConfig` 会把 `ruleSearch/ruleToc/ruleContent/ruleReview…` **清空** ⇒ 解析全走脚本；
 *  · 函数返回值由 `JsSourceEngine.normalizeJsResult` 规范化：对象/数组 → JSON 字符串。
 *
 * ## 本模块的边界（POC 第一层）
 * 只做**纯函数 + 显式求值器**：`evalJs(code, bindings)` 由调用方注入（引擎里是 `AnalyzeEnv.jsEval`），
 * 因此可以脱离网络单测；引擎接线（`search`/`detail`/`content` 三分支）在下一步做。
 */

/** 一份 mainJs 源（只声明本模块用到的字段） */
export interface JsSourceLike {
  mainJs?: string;
  /** 规则源的公共脚本（`#1079`：七猫这类「规则源 + jsLib」也能提供段评函数） */
  jsLib?: string;
  bookSourceUrl?: string;
  bookSourceName?: string;
  bookSourceType?: number;
  exploreUrl?: string;
}

/** 脚本求值器（与 `AnalyzeEnv.jsEval` 同签名） */
export type EvalJs = (code: string, bindings: Record<string, unknown>) => unknown | Promise<unknown>;

/** 必需函数（对齐上游 `JsSourceConfig.requiredFunctions`） */
export const REQUIRED_FUNCS = ['search', 'getChapters', 'getContent'] as const;
/** 文件型源的必需函数（上游 `fileSourceRequiredFunctions`） */
export const FILE_REQUIRED_FUNCS = ['search', 'getBookInfo'] as const;

/** 该源是不是单文件 JS 源 */
export function isJsSource(source: JsSourceLike | null | undefined): boolean {
  return !!source && typeof source.mainJs === 'string' && source.mainJs.trim() !== '';
}

/**
 * `#1079` 该源是否**声明了某个函数**（`mainJs` 或 `jsLib` 任一）。
 *
 * 为什么需要：段评是「可选能力」，上游 JS 源把它写在 mainJs；但七猫这类**规则源**的
 * 公共脚本放在 `jsLib`（规则引擎本来就把 jsLib 注入同一个求值作用域，`<js>` 规则能直接调）。
 * 此前引擎/路由只测 `mainJs` ⇒ 七猫的 `getReviewSummary` 永远走不到（面板恒空）。
 */
export function sourceHasFunction(
  source: JsSourceLike | null | undefined,
  fn: string,
): boolean {
  if (!source) return false;
  const re = new RegExp(`function\\s+${fn}\\s*\\(`);
  if (re.test(String(source.mainJs ?? ''))) return true;
  return re.test(String(source.jsLib ?? ''));
}

/** 去掉注释（`//` 与 `/* *\/`），避免把注释里的假声明当成能力 */
export function stripJsComments(code: string): string {
  return String(code ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
}

/**
 * 探测脚本声明了哪些**顶层**函数（`function name()` 与 `var name = function`）。
 * 上游用 Rhino AST 遍历；本仓先用去注释后的正则近似 —— 对「函数写在 XML/JSON 里」这类变形无能为力，
 * 但足以覆盖上游模板与其测试脚本。
 */
export function detectTopLevelFunctions(code: string): Set<string> {
  const src = stripJsComments(code);
  const out = new Set<string>();
  // 分隔符允许「行首 / 分号」：上游测试脚本就写成 `function a(){}; function b(){}` 一行
  for (const m of src.matchAll(/(?:^|[;\n])\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g)) {
    out.add(m[1]!);
  }
  for (const m of src.matchAll(/(?:^|[;\n])\s*(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function|\([^)]*\)\s*=>)/g)) {
    out.add(m[1]!);
  }
  return out;
}

/** 能力判定：必需三件套都在（文件型源按上游改用 `search` + `getBookInfo`） */
export function jsSourceCapabilities(source: JsSourceLike): {
  ok: boolean;
  missing: string[];
  hasReview: boolean;
  hasReviewReplies: boolean;
  hasExplore: boolean;
  hasBookInfo: boolean;
  /** 批量正文（`getContentBatch`，配合 `config.maxBatchSize`） */
  hasContentBatch: boolean;
  /** 脚本登录（`login()`；上游 `config.loginUi` 为空时用的形态） */
  hasLogin: boolean;
  /** 动态登录界面（`loginUi(state)`）：与 `loginAction` 成对声明才可用（LoginUiV2） */
  hasLoginUi: boolean;
  /** 动态登录动作（`loginAction(action,state,form)`） */
  hasLoginAction: boolean;
} {
  const code = String(source.mainJs ?? '');
  const fns = detectTopLevelFunctions(code);
  const isFile = Number(source.bookSourceType) === 3;
  const required = isFile ? FILE_REQUIRED_FUNCS : REQUIRED_FUNCS;
  const missing = required.filter((f) => !fns.has(f));
  return {
    ok: missing.length === 0,
    missing: [...missing],
    hasReview: fns.has('getReviewSummary') && fns.has('getReviewDetail'),
    hasReviewReplies: fns.has('getReviewReplies'),
    hasExplore: fns.has('explore'),
    hasBookInfo: fns.has('getBookInfo'),
    hasContentBatch: fns.has('getContentBatch'),
    hasLogin: fns.has('login'),
    // 注意：`config.loginUi` 是 **v1 表单声明**（数组）；v2 要求脚本里声明 `loginUi` **函数**
    hasLoginUi: fns.has('loginUi'),
    hasLoginAction: fns.has('loginAction'),
  };
}

/**
 * 调用脚本里的某个函数。
 *
 * 做法：把 mainJs 与调用表达式拼成**一段代码**一起求值（脚本里 `config`、工具函数都是顶层声明，
 * 必须同一次执行才在同个作用域里）。参数通过 `bindings.__args` 传入 —— 避免把值拼进源码字符串
 * （引号/换行/大数组都会炸）。
 */
export async function callJsFunction(
  evalJs: EvalJs,
  source: JsSourceLike,
  fn: string,
  args: unknown[],
  extraBindings: Record<string, unknown> = {},
): Promise<{ exists: boolean; value: unknown }> {
  /**
   * ⚠️ 必须在末尾 **`return`**：宿主求值器把 code 当**函数体**执行（`new Function(body)` 同语义），
   * 只写一个 IIFE 表达式的话结果会被丢掉（实测返回 undefined）。
   */
  const code = `${String(source.mainJs ?? '')}
;return (function(){
  var __fn = (typeof ${fn} === 'function') ? ${fn} : null;
  if (!__fn) return JSON.stringify({ __yueduMissing: true });
  var __r = __fn.apply(null, __args || []);
  return JSON.stringify(__r === undefined ? null : __r);
})()`;
  const raw = await evalJs(code, {
    __args: args,
    baseUrl: String(source.bookSourceUrl ?? ''),
    ...extraBindings,
  });
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw ?? null);
  if (!text) return { exists: true, value: null };
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === 'object' && (parsed as { __yueduMissing?: boolean }).__yueduMissing) {
      return { exists: false, value: null };
    }
    return { exists: true, value: parsed };
  } catch {
    return { exists: true, value: text };
  }
}

/** 搜索结果 → 统一列表项（上游字段：`name` / `bookUrl` 必填，其余可选） */
export interface JsBookItem {
  name: string;
  bookUrl: string;
  author?: string;
  coverUrl?: string;
  intro?: string;
  kind?: string;
  latestChapterTitle?: string;
}

export function normalizeJsSearch(value: unknown): JsBookItem[] {
  const arr = Array.isArray(value) ? value : [];
  const out: JsBookItem[] = [];
  for (const one of arr) {
    if (!one || typeof one !== 'object') continue;
    const o = one as Record<string, unknown>;
    const name = String(o['name'] ?? o['title'] ?? '').trim();
    const bookUrl = String(o['bookUrl'] ?? o['url'] ?? '').trim();
    if (!name || !bookUrl) continue;
    out.push({
      name,
      bookUrl,
      ...(o['author'] ? { author: String(o['author']) } : {}),
      ...(o['coverUrl'] ? { coverUrl: String(o['coverUrl']) } : {}),
      ...(o['intro'] ? { intro: String(o['intro']) } : {}),
      ...(o['kind'] ? { kind: String(o['kind']) } : {}),
      ...(o['latestChapterTitle'] ? { latestChapterTitle: String(o['latestChapterTitle']) } : {}),
    });
  }
  return out;
}

/** 目录：`[{title,url}]`，顺序即目录顺序；缺 title/url 的条目丢弃（上游同款） */
export function normalizeJsChapters(value: unknown): Array<{ title: string; url: string }> {
  const arr = Array.isArray(value) ? value : [];
  const out: Array<{ title: string; url: string }> = [];
  for (const one of arr) {
    if (!one || typeof one !== 'object') continue;
    const o = one as Record<string, unknown>;
    const title = String(o['title'] ?? '').trim();
    const url = String(o['url'] ?? '').trim();
    if (!title || !url) continue;
    out.push({ title, url });
  }
  return out;
}

/** 正文：字符串原样返回；空串视为失败（上游：`空字符串视为失败`） */
export function normalizeJsContent(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    if (typeof o['content'] === 'string') return o['content'].trim();
    if (Array.isArray(o['paragraphs'])) {
      return o['paragraphs'].map((p) => String(p)).join('\n').trim();
    }
  }
  return '';
}

/** 发现页分类选项（上游 `config.exploreUrl`：JSON 数组、或「名称::url」用换行/`&&` 分隔） */
export interface JsExploreOption {
  name: string;
  value: string;
}

/**
 * 解析 `exploreUrl`。支持三种上游形态：
 *  · JSON 数组：`[{title,name,url}]` 或 `["名称::url"]` 或 `["https://…"]`；
 *  · 文本：`名称::url`，换行或 `&&` 分隔；
 *  · 单个 URL（名字取 URL 尾段）。
 * `url` 为空/是 `text` 类型的条目按上游语义**跳过**（本仓暂不做按钮/toggle 交互）。
 */
export function parseJsExploreUrl(raw: unknown): JsExploreOption[] {
  const out: JsExploreOption[] = [];
  const push = (name: string, url: string): void => {
    const u = String(url ?? '').trim();
    if (!u || /^https?:\/\//i.test(u) === false) return;
    out.push({ name: String(name || u).trim(), value: u });
  };
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return out;
  if (text.startsWith('[')) {
    try {
      const arr = JSON.parse(text) as unknown;
      if (Array.isArray(arr)) {
        for (const one of arr) {
          if (typeof one === 'string') {
            const [n, u] = one.includes('::') ? one.split('::') : ['', one];
            push(n ?? '', u ?? '');
          } else if (one && typeof one === 'object') {
            const o = one as Record<string, unknown>;
            push(String(o['title'] ?? o['name'] ?? ''), String(o['url'] ?? ''));
          }
        }
        return out;
      }
    } catch {
      /* 落到文本分支 */
    }
  }
  for (const seg of text.split(/\n|&&/)) {
    const s2 = seg.trim();
    if (!s2) continue;
    const [n, u] = s2.includes('::') ? s2.split('::') : ['', s2];
    push(n ?? '', u ?? '');
  }
  return out;
}

/**
 * 读脚本顶层的 `config` 对象。
 *
 * 为什么需要：上游 `JsSourceConfig` 会把 `config` **提取到 `BookSource` 字段**上再入库；
 * 本仓目前没有那层提取（导入是通用 JSON 路径），所以运行时 `rule.exploreUrl` 可能是空的，
 * 真值只在 mainJs 里。这里按需读一次，作为字段缺省时的兜底。
 */
export async function readJsConfig(
  evalJs: EvalJs,
  source: JsSourceLike,
): Promise<Record<string, unknown>> {
  const code = `${String(source.mainJs ?? '')}
;return JSON.stringify(typeof config === 'object' && config ? config : {})`;
  try {
    const raw = await evalJs(code, { baseUrl: String(source.bookSourceUrl ?? '') });
    const text = typeof raw === 'string' ? raw : JSON.stringify(raw ?? '{}');
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/* ---------------- 段评（上游 JsSourceReview 的数据形状） ---------------- */

/**
 * `getReviewSummary` 的返回：`[{ paraIndex, count, paraData }]`。
 * `paraIndex = -1` 表示「章节标题」；`count > 0` 才收录（上游同款）；
 * `paraData` 是不透明键，缺省用序号字符串。
 */
export function normalizeJsReviewSummary(value: unknown): {
  counts: Record<string, number>;
  keys: Record<string, string>;
} {
  const counts: Record<string, number> = {};
  const keys: Record<string, string> = {};
  const arr = Array.isArray(value) ? value : [];
  for (const one of arr) {
    if (!one || typeof one !== 'object') continue;
    const o = one as Record<string, unknown>;
    const idx = Number.parseInt(String(o['paraIndex'] ?? ''), 10);
    if (!Number.isFinite(idx) || (idx !== -1 && idx <= 0)) continue;
    const count = Math.max(0, Number.parseInt(String(o['count'] ?? '0'), 10) || 0);
    if (count <= 0) continue;
    counts[String(idx)] = count;
    keys[String(idx)] = String(o['paraData'] ?? idx);
  }
  return { counts, keys };
}

/** 段评内容：字符串，或 `{ text, replyToName, img, audio, time, likeCount, replyCount }` */
function reviewContentOf(v: unknown): { content: string; time?: string; replyCount?: number } {
  if (typeof v === 'string') return { content: v };
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return {
      content: String(o['text'] ?? ''),
      ...(o['time'] ? { time: String(o['time']) } : {}),
      ...(o['replyCount'] != null ? { replyCount: Number(o['replyCount']) || 0 } : {}),
    };
  }
  return { content: '' };
}

/**
 * `getReviewDetail` 的返回：`{ items: [...], nextPageUrl }`。
 * 主评论**不内嵌 replies**（上游约定：回复走 `getReviewReplies`），这里只读 `items`。
 */
export function normalizeJsReviewDetail(value: unknown): {
  items: Array<{
    id: string;
    avatar?: string;
    name?: string;
    badges?: string[];
    content: string;
    time?: string;
    replyCount?: number;
  }>;
  next?: string;
} {
  const o = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const arr = Array.isArray(o['items']) ? (o['items'] as unknown[]) : [];
  const items: ReturnType<typeof normalizeJsReviewDetail>['items'] = [];
  for (const one of arr) {
    if (!one || typeof one !== 'object') continue;
    const it = one as Record<string, unknown>;
    const id = String(it['id'] ?? '');
    if (!id) continue; // 上游：主评论必须带非空 id
    const c = reviewContentOf(it['content']);
    const badges = Array.isArray(it['badges'])
      ? (it['badges'] as unknown[]).map((b) => String(b)).filter(Boolean)
      : String(it['badge'] ?? '')
          .split(/[;,\n]/)
          .map((x) => x.trim())
          .filter(Boolean);
    items.push({
      id,
      ...(it['avatar'] ? { avatar: String(it['avatar']) } : {}),
      ...(it['name'] ? { name: String(it['name']) } : {}),
      ...(badges.length ? { badges } : {}),
      content: c.content,
      ...(c.time ? { time: c.time } : {}),
      ...(c.replyCount != null ? { replyCount: c.replyCount } : {}),
    });
  }
  const next = String(o['nextPageUrl'] ?? '').trim();
  return { items, ...(next ? { next } : {}) };
}

/** `getReviewReplies` 的返回：`{ items: [...] }`（结构与 detail 条目相同） */
export function normalizeJsReviewReplies(value: unknown): {
  items: ReturnType<typeof normalizeJsReviewDetail>['items'];
} {
  const o = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const arr = Array.isArray(o['items']) ? (o['items'] as unknown[]) : [];
  return { items: normalizeJsReviewDetail({ items: arr }).items };
}
