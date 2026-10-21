/**
 * `#555` **试跑前置判定：URL 模板 / 登录字段形态 / 登录界面静态解析**（纯函数，无网络）。
 *
 * 起因（用户 2026-10-21 对工坊试跑的评审）：
 *  · 「源 URL 只有网址，只需站点能通，不该拿它去跑规则匹配」；
 *  · 「JS 的要跑 JS，纯文字的去试跑没有意义」；
 *  · 「登录地址/登录界面/登录校验 JS 三者应该联动」。
 *
 * 所以「点一下」这件事必须先分类，再决定跑什么。分类判据只写在这一处：
 *  · `classifyRuleField()` —— 一条规则串到底是 HTML/JSON 规则、纯 JS、还是 URL；
 *  · `parseUrlOptions()` / `interpSearchUrl()` —— Legado `AnalyzeUrl` 的 `,{…}` 选项与 `{{key}}`/`{{page}}` 插值；
 *  · `analyzeLoginUi()` —— `loginUi` 的 HTML 里有哪些按钮/输入框、action 指向什么（**只做静态解析，不执行**）。
 *
 * ⚠️ 纪律：这里**不做网络请求**，也**不自己解释规则语义**。插值只认 `{{key}}`/`{{page}}`；
 * 其余 `{{…}}`（JS 表达式 / 规则）一律如实报「静态构造不了」，交给真跑（`/api/run`）——
 * 宁可说「这条得真跑」，也不猜一个 URL 出来给你看。
 */

/** 一条字段的「可跑形态」——决定前端给哪个按钮、服务端跑哪条通路 */
export type RuleFieldKind =
  /** 静态规则（CSS/XPath/JSONPath/`@js:` 尾缀）：对着页面求值才有意义 */
  | 'rule'
  /** 整条就是 JS（`@js:`/`<js>` 全包）：要真跑 JS */
  | 'js'
  /** 只是一个网址（源 URL / 登录地址）：只做连通测试 */
  | 'url'
  /** 形如 `https://…` 也可能是 JS（Legado 允许登录地址写 JS）⇒ 两种都要能跑 */
  | 'url-or-js'
  /** 结构化 HTML（登录界面）：静态预览 + 解析按钮，不跑规则 */
  | 'html'
  /** 纯文本 / 数字 / 枚举 / JSON 配置：无「匹配」可言 */
  | 'plain';

/** 字段值的几种形态判定（顺序即优先级：URL > 整串 JS > 含 JS 尾缀的规则 > 普通规则） */
export function classifyRuleField(raw: unknown): RuleFieldKind {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return 'plain';
  if (/^https?:\/\//i.test(s) && !/\s/.test(s)) return 'url';
  if (/^@js:/.test(s) || /^<js>[\w\W]*<\/js>$/.test(s)) return 'js';
  if (/^\s*<(!doctype|html|div|table|form|ul|ol|p|span|button|input|textarea|iframe|a|li|section)/i.test(s)) return 'html';
  // 其余以 `<` 开头的（例如自定义标签 / 片段注释）也当结构化 HTML：它不可能是 CSS/XPath/JSONPath
  if (/^\s*</.test(s)) return 'html';
  // 规则串里带 JS 尾缀（`@css:…@js:…`）仍属「规则」，求值走 analyze 的分段
  if (/@(?:css|xpath|json):/.test(s) || /[.#\[]|^\/\/|^\$|@/.test(s)) return 'rule';
  return 'plain';
}

/**
 * 拆分 Legado `AnalyzeUrl` 的 URL 选项：`https://x/search?q={{key}},{"method":"POST","body":"…"}`
 *
 * ⚠️ 只在**第一个** `,{` 处切（正文里可能有逗号花括号）；切出来的 JSON 坏了就整串当 URL，
 * 并把原文交回给调用方（`optionsError`）—— 不静默丢选项。
 */
export function parseUrlOptions(raw: string): {
  url: string;
  options: Record<string, unknown>;
  optionsError?: string;
} {
  const s = raw.trim();
  const idx = s.indexOf(',{');
  if (idx < 0) return { url: s, options: {} };
  const url = s.slice(0, idx).trim();
  const tail = s.slice(idx + 1);
  try {
    const o = JSON.parse(tail) as unknown;
    if (o && typeof o === 'object' && !Array.isArray(o)) {
      return { url, options: o as Record<string, unknown> };
    }
    return { url: s, options: {}, optionsError: 'URL 选项不是对象（尾部 JSON 被当成了 URL 的一部分）' };
  } catch (e) {
    return { url: s, options: {}, optionsError: `URL 选项 JSON 解析失败：${e instanceof Error ? e.message : String(e)}` };
  }
}

/** `{{…}}` 插值结果 */
export interface InterpResult {
  /** 插值后的 URL（有 `unsupported` 时仍返回尽力替换的结果，便于人眼比对） */
  url: string;
  /** 非空表示「这份模板静态构造不出来」，值为原因（给用户看的人话） */
  unsupported?: string;
  /** 实际被替换掉的占位符 */
  replaced: string[];
}

/**
 * 搜索 URL 的**静态插值**：只认 `{{key}}` 与 `{{page}}`（含 `{{page-1}}` 这类纯算术写法不认）。
 *
 * 认不出的 `{{…}}`（`{{$.id}}` / `{{cookie.getKey()}}` / `{{java.ajax(…)}}`）⇒ 报 `unsupported`：
 * 那些必须让引擎真跑（`/api/run`），猜一个 URL 只会给出**假结论**（"站点 404" 其实是模板没插值）。
 */
export function interpSearchUrl(
  raw: string,
  opts: { keyword: string; page: number; baseUrl?: string },
): InterpResult {
  const { url: pure } = parseUrlOptions(raw);
  const replaced: string[] = [];
  const unknown: string[] = [];
  const out = pure.replace(/\{\{([\w\W]*?)\}\}/g, (_m, expr: string) => {
    const p = String(expr).trim();
    if (/^key(word)?$/i.test(p)) {
      replaced.push('{{key}}');
      return encodeURIComponent(opts.keyword);
    }
    if (/^page$/i.test(p)) {
      replaced.push('{{page}}');
      return String(opts.page);
    }
    if (/^page\s*\+\s*1$/i.test(p)) {
      replaced.push('{{page+1}}');
      return String(opts.page + 1);
    }
    unknown.push(`{{${p}}}`);
    return `{{${p}}}`;
  });
  return {
    url: out,
    replaced,
    ...(unknown.length
      ? {
          unsupported: `含需真跑的插值 ${[...new Set(unknown)].join(' / ')}：静态构造不出 URL，请用「▶ 调试」真跑搜索`,
        }
      : {}),
  };
}

/** 「默认关键词」取法：有 `checkKeyWord` 用它（用户定的），否则用 `我的`（语料里最通用的写法） */
export const DEFAULT_SEARCH_KEYWORD = '我的';
export function defaultSearchKeyword(checkKeyWord?: unknown): string {
  const s = typeof checkKeyWord === 'string' ? checkKeyWord.trim() : '';
  return s || DEFAULT_SEARCH_KEYWORD;
}

/* ------------------------------------------------------------------ */
/* 登录三件套：loginUrl / loginUi / loginCheckJs                        */
/* ------------------------------------------------------------------ */

/** `loginUrl` 的形态：空 / 纯网址 / 纯 JS / 两者混写（Legado 允许 `url` 与 JS 并存） */
export type LoginUrlKind = 'empty' | 'url' | 'js' | 'mixed';
export function loginUrlKind(raw: unknown): LoginUrlKind {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return 'empty';
  const hasUrl = /^https?:\/\//im.test(s);
  const hasJs = /@js:|<js>|function\s|=>|\bvar\s|\bconst\s|\blet\s/.test(s);
  if (hasUrl && hasJs) return 'mixed';
  if (hasUrl) return 'url';
  return 'js';
}

/** 登录界面里一个按钮 */
export interface LoginUiButton {
  /** 按钮上看到的文字（`<button>` 内容 / `value`） */
  label: string;
  /** `action` 属性的值（Legado：指向 loginUrl 的 JS 里的函数名；也可能是内联 JS 片段） */
  action: string;
  /** 这个 action 看起来是什么：函数调用 / 内联语句 / 没写 */
  actionKind: 'fn' | 'inline' | 'none';
}
/** 登录界面里的一个输入框 */
export interface LoginUiField {
  name: string;
  type: string;
  placeholder: string;
}

export interface LoginUiAnalysis {
  ok: boolean;
  /** 原文（前端用 srcdoc 预览） */
  html: string;
  /** `<button>` 数量与明细 */
  buttons: LoginUiButton[];
  fields: LoginUiField[];
  /** 是否标了 `multi`（多标签登录界面：一个源多个登录入口） */
  multi: boolean;
  /** 是否标了 `post`（点按钮后以 POST 提交表单） */
  post: boolean;
  /** 静态解析看不出来的东西（如需要 JS 才能生成的 DOM）如实说明 */
  warnings: string[];
  error?: string;
}

function attrOf(tag: string, name: string): string {
  // 属性名前面必须是空白（避免 `data-action` 被当成 `action`）
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, 'i'));
  return m ? String(m[2]).trim() : '';
}

/**
 * **静态解析 `loginUi`**（不执行、不渲染）：
 * 从 HTML 串里取出按钮、输入框、`action` 指向，并判它是「函数名」还是「内联 JS」。
 *
 * 为什么不做真渲染：`loginUi` 里常有 `@js:` 插值或依赖源变量（`{{getCookie()}}`），
 * 真渲染要拉起 Chromium（在「登录」按钮那条路里做）。这里先给**不依赖浏览器**的结构视图：
 * 「有几个按钮 / 每个按钮点了会调什么 / 有几个输入框」——足以判断排版意图与接线是否写错。
 */
export function analyzeLoginUi(raw: unknown): LoginUiAnalysis {
  const html = typeof raw === 'string' ? raw : '';
  const out: LoginUiAnalysis = {
    ok: false,
    html,
    buttons: [],
    fields: [],
    multi: false,
    post: false,
    warnings: [],
  };
  if (!html.trim()) {
    out.error = '登录界面为空（这个源可能只需要 loginUrl，不需要自定义界面）';
    return out;
  }
  const head = html.slice(0, 4000);
  // `multi` / `post` 两种写法都要认：标签形态 `<multi>`，或属性形态 `multi="true"`
  out.multi = /<multi\b|\smulti\b/i.test(head);
  out.post = /<post\b|\spost\b/i.test(head);

  for (const m of html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/gi)) {
    const tag = m[0].slice(0, m[0].indexOf('>') + 1);
    const inner = String(m[1] ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const action = attrOf(tag, 'action') || attrOf(tag, 'onclick');
    const label = inner || attrOf(tag, 'value') || attrOf(tag, 'name');
    out.buttons.push({ label, action, actionKind: actionKindOf(action) });
  }
  // 有些源用 <input type="button|submit" action="…"> 代替 <button>
  for (const m of html.matchAll(/<input\b[^>]*>/gi)) {
    const tag = m[0];
    const type = (attrOf(tag, 'type') || 'text').toLowerCase();
    if (type === 'button' || type === 'submit') {
      const action = attrOf(tag, 'action') || attrOf(tag, 'onclick');
      out.buttons.push({ label: attrOf(tag, 'value') || attrOf(tag, 'name'), action, actionKind: actionKindOf(action) });
    } else {
      out.fields.push({
        name: attrOf(tag, 'name'),
        type,
        placeholder: attrOf(tag, 'placeholder'),
      });
    }
  }
  if (/<textarea\b/i.test(html)) out.fields.push({ name: '(textarea)', type: 'textarea', placeholder: '' });

  if (!out.buttons.length) {
    out.warnings.push('没找到按钮：点「登录」后可能无法提交（除非 loginUrl 的 JS 自己接管）');
  }
  const noAction = out.buttons.filter((b) => b.actionKind === 'none');
  if (noAction.length) {
    out.warnings.push(`${noAction.length} 个按钮没写 action —— 点了不会有任何反应（Legado 靠 action 调 loginUrl 里的函数）`);
  }
  if (/\{\{|\@js:/.test(html)) {
    out.warnings.push('界面里含 {{}} / @js: 插值：静态预览看到的是未求值的原样，真实排版要在「登录」里看');
  }
  out.ok = out.buttons.length > 0;
  return out;
}

function actionKindOf(action: string): LoginUiButton['actionKind'] {
  const s = action.trim();
  if (!s) return 'none';
  // `doLogin()` / `doLogin` / `java.ajax(...)` 当函数；含分号/赋值/花括号当内联语句
  if (/[;=]|\{|\}/.test(s)) return 'inline';
  if (/^[\w$.]+\s*(\([\s\S]*\))?$/.test(s)) return 'fn';
  return 'inline';
}
