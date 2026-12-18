/**
 * Rhino / V8 **语法宽松度差异**兼容层（本轮 `#639`，2026-10-26）。
 *
 * ## 为什么需要它
 * 上游 legado 的 JS 引擎是 `org.htmlunit.corejs`（Rhino 分支），本仓是 V8（Node `new Function`）。
 * 两者对「参数名 + 同名 `let`/`const`」的判定**不同**：
 *
 * ```js
 * function GetUrl(path, params, sourceUrl) {
 *   let sourceUrl = sourceUrl || "https://<host>";  // ← 与形参同名
 * }
 * ```
 *  · Rhino：`let` 是**块级**声明，只是遮蔽形参 ⇒ **合法**，作者在原站跑得好好的；
 *  · V8  ：`SyntaxError: Identifier 'sourceUrl' has already been declared`。
 *
 * ## 后果为什么是「整源瘫痪」而不只是「少一个函数」
 * jsLib 是**每次求值前的前导代码**（上游 `AnalyzeRule.getJSLib` / `SharedJsScope.getScope`）。
 * 它编不出来 ⇒ 宿主 jsLib 预编译失败退逐次编译 ⇒ 逐次编译**仍然带上这段文本** ⇒
 * **每一条** `{{…}}` 插值、每一条 `@js:` 规则一起抛错。
 * 实测（🏷书旗小说 `https___ocean.shuqireader.com_1`，搜索 0 条）：
 * ```
 * [js] jsLib 预编译失败，回退逐次编译路径： Identifier 'sourceUrl' has already been declared
 * [url-interp-ERR] SyntaxError: Identifier 'sourceUrl' has already been declared
 * [url-out] …&q={{key}}&page={{page}}&size=10…   ← 模板原样发出，站点只回「parameter is missing」
 * ```
 * 症状（搜索 0 / 发现空 / 目录 0）看起来全是「规则写错」或「站点改版」，极难归因 —— 与
 * `#606`（jsLib 下载失败被误判成源缺陷）是同一类「基础设施故障伪装成源缺陷」。
 *
 * ## 为什么只放宽「参数同名」这一类
 * 语料实测（`tmp/probe-jslib-compat.mjs`，746 源 / 111 带内联 jsLib）：V8 编不过 **29 条**，
 * 其中 **27 条是 JSON 映射表形态 jsLib**（`{"crypto":"https://…"}`，由
 * `resolveJsLibText` 负责下载拼接，探针误判为语法错），**只有 2 条**是真语法差异：
 *   · 🏷书旗小说 `function GetUrl(…, sourceUrl){ let sourceUrl = … }`
 *   · 🏷长佩文学 `function AESencrypt(text, key, iv){ let key = …; let iv = … }`
 * 两条都是「形参与同名 `let`」。而「同一作用域 `let` 重复声明」Rhino 同样报错 ⇒ **不该放宽**
 * （那是源作者的真 bug，替它圆过去会掩盖问题，违反「不替源圆谎」纪律）。
 *
 * ## `let` → `var` 是否改变语义
 * 参数重声明为 `var` 在 sloppy 模式是**合法 no-op**：`var x = x || def` 读到的就是形参值。
 *  · 书旗 `GetUrl(path, params)` 只传 2 参 ⇒ 形参 `undefined` ⇒ 取默认域名；
 *  · 长佩 `var key = "u0LR…"` 直接覆盖形参，函数体随后用的就是它。
 * 两处结果与 Rhino 逐字一致。唯一的理论差异：块结束后形参被 `var` 永久覆盖（原 `let` 会还原），
 * 但这 2 个源在块后都不再读该名字（已逐行核对）。
 *
 * ## 成本与可回退
 * 只在 `opts.lib` 存在时做一次 `new Function` **编译检查**（不执行），结果按文本 memo；
 * 编译通过（109/111 源）时**零改写**。`YUEDU_JS_RHINO_COMPAT=0` 可整体关闭。
 */

import { ENV } from '../env';

/** 已检查且**无需改写**的文本（只存引用，不复制；111 个内联 jsLib 里 109 个落这里） */
const okSeen = new Set<string>();
/** 已改写的结果：src → 改写文本（语料里只有 2 个源，量级极小） */
const rewrites = new Map<string, string>();

/** 只在「有 let/const」时才值得做编译检查，省掉绝大多数源的 try/catch */
const HAS_BLOCK_DECL = /\b(?:let|const)\s+[A-Za-z_$]/;

function compiles(src: string): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    new Function(src);
    return true;
  } catch {
    return false;
  }
}

function compileError(src: string): string | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    new Function(src);
    return null;
  } catch (e) {
    return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  }
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 该名字是否出现在某个形参表里（`(name)` / `(a, name` / `(a = 1, name = 2)` …） */
function isParamName(src: string, name: string): boolean {
  const n = escapeRe(name);
  // 前后都要限定：`(name` / `, name` 开头，`)` / `,` / `=` 结尾
  return new RegExp(`[(,]\\s*${n}\\s*[,)=]`).test(src);
}

/**
 * 把与形参同名的 `let`/`const` 声明降级为 `var`，使 Rhino 能编的 jsLib 在 V8 也能编。
 *
 * 返回**可安全使用**的文本：无法归因的错误一律返回原文（让调用方按原样报错，不掩盖真因）。
 */
export function relaxLetParamShadow(src: string, label = 'jsLib'): string {
  if (!src || !HAS_BLOCK_DECL.test(src)) return src;
  if (process.env[ENV.JS_RHINO_COMPAT] === '0') return src;
  if (okSeen.has(src)) return src;
  const rewritten = rewrites.get(src);
  if (rewritten !== undefined) return rewritten;

  let code = src;
  const trail: string[] = [];
  for (let i = 0; i < 8; i++) {
    const err = compileError(code);
    if (!err) {
      if (!trail.length) {
        okSeen.add(src);
        return src;
      }
      // 留痕（铁律 4：兜底不能静默）—— 这是「源作者的写法只有 Rhino 认」的取证点
      console.warn(
        `[js] ${label} 含 Rhino 可用但 V8 非法的「形参同名 let/const」，已按 var 语义放行：` +
          `${trail.map((n) => `let ${n}→var ${n}`).join(', ')}`,
      );
      rewrites.set(src, code);
      return code;
    }
    const m = /Identifier '([\w$]+)' has already been declared/.exec(err);
    if (!m) break;
    const name = m[1] as string;
    /**
     * 只有「该名字确实是某个函数的形参」才放宽 —— 其余重声明（同作用域两个 `let x`）
     * Rhino 也报错，属于源自己的 bug，不替它圆。
     */
    if (!isParamName(code, name)) break;
    const re = new RegExp(`\\b(let|const)(\\s+)(${escapeRe(name)})\\b`, 'g');
    const next = code.replace(re, (_m, _kw, ws, n) => `var${ws}${n}`);
    if (next === code) break;
    code = next;
    trail.push(name);
  }
  // 改不好 ⇒ 返回原文（保持旧行为，不制造「半修好」的假象）
  const out = compiles(code) ? code : src;
  if (out === src) okSeen.add(src);
  else rewrites.set(src, out);
  return out;
}

// ---------------------------------------------------------------------------
// **Rhino 无块级函数作用域**（2026-12-11，`#1026`）
// ---------------------------------------------------------------------------

const HAS_FN_DECL = /\bfunction\s+[A-Za-z_$][\w$]*\s*\(/;
/** 已被 `maskJs` 抹掉的字符（字符串/模板/正则/注释）：主扫描只把它当「一个值」，不再分析内容 */
const MASKED = '_';
/** 这些「上一个有意义字符」之后是**语句起点** ⇒ `function` 是声明而非表达式 */
const STMT_AFTER = new Set(['', ';', '{', '}']);
/**
 * 这些「值」字符之后，**只要隔了换行**就是新语句（自动分号插入）：
 * 实测（岚揍云）：`…[1]: "004.png"` 的字符串被抹成 `MASKED`，于是 `function` 前一个真代码字符
 * 是三元表达式的 `:`；不按「值与换行」判定就会漏掉这条块级函数声明 —— 那正是本缺陷本身。
 */
const VALUE_BEFORE = new Set([MASKED, ')', ']']);
/** 这些字符之后 `/` 是正则起点（与 `normalizeRhinoSyntax` 同一判据） */
const REGEX_AFTER = new Set(['', '(', ',', '=', ':', '[', '{', ';', '&', '|', '!', '?', '+', '-', '*', '%', '<', '>', '~']);

/**
 * 把 JS 文本里**字符串/模板/正则/注释的内部**抹成 `MASKED`（长度与换行保持不变）。
 *
 * 为什么要遮罩：块级 `function` 的判定必须只看**真代码**。源脚本正文里到处是
 * `'…function…'`、`/##[^【]/` 这类字面量（岚揍云那条规则第 64 行就是 `[^##]`），
 * 用正则直接扫原文必然误判 ⇒ 改坏 JS ⇒ 整个脚本语法错（比原缺陷更难归因）。
 */
function maskJs(code: string): string {
  const out = code.split('');
  const n = code.length;
  const blank = (from: number, to: number): void => {
    for (let k = from; k < to && k < n; k++) if (out[k] !== '\n' && out[k] !== '\r') out[k] = MASKED;
  };
  let i = 0;
  let prev = '';
  while (i < n) {
    const c = code[i] as string;
    const c2 = code.slice(i, i + 2);
    if (c2 === '//' || c2 === '/*') {
      const end = c2 === '//' ? (code.indexOf('\n', i) === -1 ? n : code.indexOf('\n', i)) : (code.indexOf('*/', i) === -1 ? n : code.indexOf('*/', i) + 2);
      blank(i, end);
      i = end;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < n) {
        if (code[j] === '\\') {
          j += 2;
          continue;
        }
        if (code[j] === c) {
          j++;
          break;
        }
        j++;
      }
      // 连引号一起抹掉：主扫描的「上一个有意义字符」必须是**真代码**字符
      // （否则 `: "004.png"` 之后 `prev` 会是 `"`，块级 `function` 的语句起点判定就失效）
      blank(i, j);
      prev = c;
      i = j;
      continue;
    }
    if (c === '/' && REGEX_AFTER.has(prev)) {
      let j = i + 1;
      let inClass = false;
      while (j < n) {
        if (code[j] === '\\') {
          j += 2;
          continue;
        }
        if (code[j] === '[') inClass = true;
        else if (code[j] === ']') inClass = false;
        else if (code[j] === '/' && !inClass) {
          j++;
          break;
        } else if (code[j] === '\n') break;
        j++;
      }
      blank(i, j);
      prev = '/';
      i = j;
      continue;
    }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out.join('');
}

/** 掩码文本里的「被赋值的名字」集合（`name = …`，排除 `==`/`===`/`=>`） */
function assignedNames(masked: string): Set<string> {
  const names = new Set<string>();
  const re = /(^|[^.\w$])([A-Za-z_$][\w$]*)\s*=(?![=>])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked))) names.add(m[2] as string);
  return names;
}

const blockFnMemo = new Map<string, string>();

/**
 * Rhino（Legado 的 htmlunit-corejs）**没有块级函数作用域**：`function f(){}` 一律提升到
 * 所在**函数作用域**；V8 按 ES2015 把它当成**块作用域**绑定（Annex B 只在块入口把函数同步给
 * 外层 var，块内的重新赋值**不会**回写）。
 *
 * ## 实测症状（2026-12-11，订阅源「软件库-岚揍云」列表 0 条 / `SELECTOR_MISS@parse`）
 * 该源 `ruleArticles = '<js>…</js>$.[*]'`，脚本体（第 56~95 行）在 `else` 块里既声明了
 * `function $(reg) { return uri.match(reg) ? true : false }`，又把 `$` 当中间变量反复赋值：
 * ```js
 * else {
 *   function $(reg) { … }
 *   $ = JSON.parse(java.ajax(url));      // ← 赋给**块作用域**的 $（V8）
 *   $ = json.concat($.text);
 * }
 * JSON.stringify($);                     // ← V8 读到的仍是那个函数 ⇒ 返回 undefined
 * ```
 * `JSON.stringify(函数)` = `undefined` ⇒ 段 1 的返回值是 `undefined` ⇒ 尾部 `$.[*]` 对 `null`
 * 求值 ⇒ **0 个元素**。整条链（抓页 / java.ajax 200 + 36 条 JSON / 拆分 JS 段与 `$.[*]` 尾部）
 * 全都是对的，只有这一步的返回值被吞掉 —— 与「源写错」「站点改版」的症状难以区分。
 * 手工把该声明换成 `var $ = function $(reg){…}`（等价于 Rhino 的函数作用域）后，
 * 同一份页面 + 同一份 ajax 响应立刻出 **37 条**（1 个文件夹 + 36 个文件）。
 *
 * ## 为什么只改「块内的、且被赋过值的名字」
 *  · **块内**（外层括号是 `if/for/try` 等语句块，不是函数体）：函数体里的声明在 Rhino 与
 *    V8 里都是函数作用域，改了没有收益、只有风险；
 *  · **被赋过值**（`name = …` 出现在脚本里）：正是「函数名被当变量用」的那一类，也是上述
 *    症状的**唯一**成因。没被赋值的块级函数，其可见性差异与本次缺陷无关 ⇒ 一律不动。
 * 两者都满足才改写成 `var name = function name(…)`，语义即「Rhino 的函数作用域绑定」。
 *
 * ## 成本
 * 无 `function name(` 文本直接返回（语料绝大多数规则走这条）；否则做一次遮罩扫描，
 * 结果按文本 memo。`YUEDU_JS_RHINO_COMPAT=0` 可整体关闭。
 *
 * ## 已知的理论差异（可接受，语料面已量过）
 * 改写后 `var name = function name(){}` 是**赋值**，不再有「块内声明提升」：
 * 若同一块里在声明**之前**就调用 `name()`，会从「能跑」变成 `undefined is not a function`。
 * 语料实测（1050 源，2026-12-11）：447 条规则文本含 `function name(`，命中本改写的只有
 * **1 条**（就是岚揍云这条 `ruleArticles`），且它正是在声明之后才调用。其余命中集
 * （`番茄小说` 的 jsLib 等）不经过 `splitSourceRule`，维持原样。
 */
export function relaxBlockFunctionScope(code: string, label = '规则脚本'): string {
  if (!code || !HAS_FN_DECL.test(code)) return code;
  if (process.env[ENV.JS_RHINO_COMPAT] === '0') return code;
  const cached = blockFnMemo.get(code);
  if (cached !== undefined) return cached;

  const masked = maskJs(code);
  const assigned = assignedNames(masked);
  /** 改写点（最后按 `at` 从右往左应用，避免下标漂移） */
  const edits: { at: number; text: string }[] = [];
  const names: string[] = [];
  /** 括号栈：`fn` = 函数体（Rhino 里块级声明在这里**不用**改），否则是语句块 */
  const stack: { fn: boolean }[] = [];
  /** `function` 关键字之后的状态机：等形参表 / 形参表内 / 等函数体 */
  let fnState: 'await' | 'params' | 'body' | null = null;
  let parenDepth = 0;
  let prev = '';
  let prevAt = -1;
  const n = masked.length;

  for (let i = 0; i < n; i++) {
    const c = masked[i] as string;
    if (c === '{') {
      const isFn = fnState === 'body' || (prev === '>' && masked[i - 2] === '=');
      stack.push({ fn: isFn });
      fnState = null;
      prev = c;
      prevAt = i;
      continue;
    }
    if (c === '}') {
      stack.pop();
      prev = c;
      prevAt = i;
      continue;
    }
    if (c === '(') {
      if (fnState === 'await') {
        fnState = 'params';
        parenDepth = 1;
      } else if (fnState === 'params') {
        parenDepth++;
      }
      prev = c;
      prevAt = i;
      continue;
    }
    if (c === ')') {
      if (fnState === 'params') {
        parenDepth--;
        if (parenDepth === 0) fnState = 'body';
      }
      prev = c;
      prevAt = i;
      continue;
    }
    if (c === 'f' && masked.startsWith('function', i) && !/[.\w$]/.test(masked[i - 1] ?? '') && !/[\w$]/.test(masked[i + 8] ?? '')) {
      const m = /^function\s+([A-Za-z_$][\w$]*)\s*\(/.exec(masked.slice(i));
      // 只认**声明**（语句位置）；`x = function f(){}` / `return function(){}` 等表达式不碰。
      // 「值 + 换行」也算语句起点：字符串被遮罩后，前一个真代码字符可能是三元表达式的 `:`。
      const isStmt = STMT_AFTER.has(prev) || (VALUE_BEFORE.has(prev) && /[\n\r]/.test(masked.slice(prevAt + 1, i)));
      const envelope = stack[stack.length - 1];
      if (m && isStmt && envelope && !envelope.fn && assigned.has(m[1] as string)) {
        const name = m[1] as string;
        edits.push({ at: i, text: `var ${name} = ` });
        names.push(name);
        // `var x = function(){…}` 之后可能紧跟 `(`（被当成调用）⇒ 在函数体收尾补 `;`
        const semiAt = fnBodyEnd(masked, i + m[0].length - 1);
        if (semiAt >= 0) edits.push({ at: semiAt + 1, text: ';' });
      }
      fnState = 'await';
      prev = 'n';
      prevAt = i + 7;
      i += 7; // 跳过 `function`
      continue;
    }
    if (!/\s/.test(c)) {
      prev = c;
      prevAt = i;
    }
  }

  if (!edits.length) {
    if (blockFnMemo.size > 1000) blockFnMemo.clear();
    blockFnMemo.set(code, code);
    return code;
  }
  edits.sort((a, b) => b.at - a.at);
  let out = code;
  for (const e of edits) out = out.slice(0, e.at) + e.text + out.slice(e.at);
  // 留痕（铁律 4：兜底不能静默）—— 这是「源的写法只有 Rhino 认」的取证点
  console.warn(
    `[js] ${label} 含 Rhino 可用（块级函数声明被当变量赋值）但 V8 会吞掉赋值的写法，` +
      `已按函数作用域放行：${[...new Set(names)].map((x) => `function ${x}() → var ${x} = function ${x}()`).join(', ')}`,
  );
  if (blockFnMemo.size > 1000) blockFnMemo.clear();
  blockFnMemo.set(code, out);
  return out;
}

/**
 * 从形参表的 `(` 出发，返回函数体收尾 `}` 的**后一位**（找不到返回 -1）。
 * 只用于给 `var x = function(){…}` 补分号，遮罩文本里的括号已不含字符串/正则内容。
 */
function fnBodyEnd(masked: string, openParenAt: number): number {
  const n = masked.length;
  let d = 0;
  let j = openParenAt;
  while (j < n) {
    if (masked[j] === '(') d++;
    else if (masked[j] === ')') {
      d--;
      if (d === 0) break;
    }
    j++;
  }
  if (j >= n) return -1;
  let k = j + 1;
  while (k < n && /\s/.test(masked[k] as string)) k++;
  if (masked[k] !== '{') return -1; // 箭头/简写形态，不补分号
  let bd = 0;
  let e = k;
  while (e < n) {
    if (masked[e] === '{') bd++;
    else if (masked[e] === '}') {
      bd--;
      if (bd === 0) return e + 1;
    }
    e++;
  }
  return -1;
}

