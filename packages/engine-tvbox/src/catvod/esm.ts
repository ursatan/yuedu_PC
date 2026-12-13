/**
 * `#891` C4：catvod JS spider 的 ESM → 单脚本打包
 *
 * catvod 蜘蛛是 **ESM**（`import { load, _ } from './lib/cat.js'; export function __jsEvalReturn(){…}`），
 * 而本仓的 JS 沙箱（`@yuedu/core` worker）执行的是**脚本**（没有模块装载器，也不允许
 * `require`/`import` —— 那是 RCE 面）。所以要在进沙箱之前把模块图压成一段脚本：
 *
 * ```
 * import { a as b } from './x.js'
 *   ⇒ var { a: b } = __yueduCatvodLoad("<解析后的模块 id>");
 * export function f(){}
 *   ⇒ function f(){}            // 结束时挂到 __exports.f
 * ```
 *
 * 这层只做**文本变换**，不碰网络、不碰 fs ⇒ 可以用真实 `lib/cat.js` 做金丝雀测试。
 * 模块正文由引擎/宿主提供（见 `TvBoxEngine` 的 `catvodModuleLoader`）。
 *
 * ## 为什么不用正则一把梭
 * `lib/cat.js` 是 486KB 的一行压缩代码，正文里出现过 `import` 字样（字符串里）。
 * 因此 import 只认「`import … from '<spec>'`」与「`import '<spec>'`」两种完整形态，
 * 并且要求 `from` 前有空白；export 只认行首/语句边界的完整形态。
 * 真跑不通时宁可抛 `catvod 模块转换失败`，也不悄悄把源码改坏。
 */

export interface CatvodModuleInput {
  /** 模块原文 */
  text: string;
  /** import 说明符 → 依赖模块 id（由加载器解析；缺省说明符原样当 id） */
  deps?: Record<string, string>;
}

export interface CatvodBundle {
  code: string;
  /** 入口模块导出对象在脚本里的变量名（固定，便于调用方拼调用代码） */
  entryVar: string;
}

/** 单条 import 解析结果 */
export interface CatvodImport {
  spec: string;
  /** `import` 后、`from` 前的子句；side-effect import 为空串 */
  clause: string;
}

const IDENT = '[A-Za-z_$][\\w$]*';

/** 扫描出模块里的 import（不处理动态 import/import.meta；语料里没有） */
export function collectImports(text: string): CatvodImport[] {
  const out: CatvodImport[] = [];
  // `import … from '…'`：允许 `import{a}from"x"` 这种压缩写法
  const fromRe = new RegExp(`(^|[;\\n\\r}])\\s*import\\s*([^;]*?)\\s*from\\s*(['"])([^'"]+)\\3\\s*;?`, 'g');
  for (const m of text.matchAll(fromRe)) {
    out.push({ spec: m[4] ?? '', clause: (m[2] ?? '').trim() });
  }
  // `import '…'`（副作用导入）
  const sideRe = /(^|[;\n\r}])\s*import\s*(['"])([^'"]+)\2\s*;?/g;
  for (const m of text.matchAll(sideRe)) {
    out.push({ spec: m[3] ?? '', clause: '' });
  }
  return out;
}

function jsStr(s: string): string {
  return JSON.stringify(s);
}

/** 把 import 子句改写成对模块加载器的取值 */
function importBinding(clause: string, idLiteral: string): string {
  const c = clause.trim();
  if (!c) return `__yueduCatvodLoad(${idLiteral});`;

  // `* as ns`
  const ns = new RegExp(`^\\*\\s+as\\s+(${IDENT})$`).exec(c);
  if (ns) return `var ${ns[1]} = __yueduCatvodLoad(${idLiteral});`;

  // `{ a, b as c }`
  if (c.startsWith('{')) {
    const named = c.replace(/\bas\b/g, ':');
    return `var ${named} = __yueduCatvodLoad(${idLiteral});`;
  }

  // `Default, { a, b as c }`
  const combo = /^([A-Za-z_$][\w$]*)\s*,\s*\{([\s\S]*)\}$/.exec(c);
  if (combo) {
    const named = `{${combo[2] ?? ''}}`.replace(/\bas\b/g, ':');
    return `var ${combo[1]} = __yueduCatvodLoad(${idLiteral}).default; var ${named} = __yueduCatvodLoad(${idLiteral});`;
  }

  // `Default`
  const def = new RegExp(`^${IDENT}$`).exec(c);
  if (def) return `var ${c} = __yueduCatvodLoad(${idLiteral}).default;`;

  throw new Error(`catvod 模块转换失败：无法识别的 import 子句「${c.slice(0, 80)}」`);
}

interface Rewritten {
  body: string;
  exports: string[];
}

/** 从 `start` 起找顶层 `;`（忽略字符串/注释/括号），用于截断 export default 表达式 */
function findTopLevelSemicolon(code: string, start: number): number {
  let depth = 0;
  let quote = '';
  let esc = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = start; i < code.length; i++) {
    const ch = code[i] ?? '';
    const nx = code[i + 1] ?? '';
    if (lineComment) {
      if (ch === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (ch === '*' && nx === '/') {
        blockComment = false;
        i++;
      }
      continue;
    }
    if (quote) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '/' && nx === '/') {
      lineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && nx === '*') {
      blockComment = true;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    else if (ch === ';' && depth === 0) return i;
  }
  return -1;
}

/** 改写一个模块：import → 加载器，export → `__exports` 赋值（留在末尾统一追加） */
function rewriteModule(text: string, deps: Record<string, string> | undefined): Rewritten {
  let code = text;
  const exports: string[] = [];

  // import … from '…' → 模块加载器
  const fromRe = new RegExp(`(^|[;\\n\\r}])\\s*import\\s*([^;]*?)\\s*from\\s*(['"])([^'"]+)\\3\\s*;?`, 'g');
  code = code.replace(fromRe, (_all, prefix: string, clause: string, _q: string, spec: string) => {
    const id = deps?.[spec] ?? spec;
    return `${prefix} ${importBinding(clause, jsStr(id))}`;
  });
  // import '…'（副作用导入）
  const sideRe = /(^|[;\n\r}])\s*import\s*(['"])([^'"]+)\2\s*;?/g;
  code = code.replace(sideRe, (_all, prefix: string, _q: string, spec: string) => {
    const id = deps?.[spec] ?? spec;
    return `${prefix} __yueduCatvodLoad(${jsStr(id)});`;
  });

  // export { a, b as c } from 'x'（先处理，避免被后面的普通 export{} 误吃）
  code = code.replace(
    new RegExp(`export\\s*\\{([\\s\\S]*?)\\}\\s*from\\s*(['"])([^'"]+)\\2\\s*;?`, 'g'),
    (_all, _clause: string, _q: string, spec: string) => {
      const id = deps?.[spec] ?? spec;
      const named = `{${_clause}}`.replace(/\bas\b/g, ':');
      const names = _clause
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
        .map((x) => {
          const parts = x.split(/\s+as\s+/);
          return (parts[1] ?? parts[0] ?? '').trim();
        })
        .filter((n) => new RegExp(`^${IDENT}$`).test(n));
      for (const n of names) exports.push(n);
      return `var ${named} = __yueduCatvodLoad(${jsStr(id)});`;
    },
  );

  // export * from 'x'
  code = code.replace(
    new RegExp(`export\\s*\\*\\s*from\\s*(['"])([^'"]+)\\1\\s*;?`, 'g'),
    (_all, _q: string, spec: string) => {
      const id = deps?.[spec] ?? spec;
      return `(function(){var __m=__yueduCatvodLoad(${jsStr(id)});for(var __k in __m){if(!Object.prototype.hasOwnProperty.call(__exports,__k))__exports[__k]=__m[__k];}})();`;
    },
  );

  // export default function name(...) {}
  code = code.replace(
    new RegExp(`export\\s+default\\s+(async\\s+)?function\\s+(${IDENT})`, 'g'),
    (_all, asyncKw: string | undefined, name: string) => {
      exports.push(`${name} as default`);
      return `${asyncKw ?? ''}function ${name}`;
    },
  );
  // export default class name
  code = code.replace(
    new RegExp(`export\\s+default\\s+class\\s+(${IDENT})`, 'g'),
    (_all, name: string) => {
      exports.push(`${name} as default`);
      return `class ${name}`;
    },
  );
  // export default <expr> —— 允许 `export default{…}`（压缩写法）
  const defIdx = code.search(/export\s+default\s*/);
  if (defIdx >= 0) {
    const m = /export\s+default\s*/g;
    m.lastIndex = defIdx;
    const hit = m.exec(code);
    if (!hit) throw new Error('catvod 模块转换失败：export default 定位失败');
    const start = (hit.index ?? 0) + hit[0].length;
    const semi = findTopLevelSemicolon(code, start);
    const end = semi >= 0 ? semi : code.length;
    const expr = code.slice(start, end);
    const after = semi >= 0 ? code.slice(semi + 1) : '';
    if (after.trim()) {
      throw new Error('catvod 模块转换失败：export default 之后还有语句（暂不支持多语句尾部）');
    }
    code = `${code.slice(0, hit.index)}var __catvodDefault = ${expr};`;
    exports.push('default');
  }

  // export function / export async function
  code = code.replace(
    new RegExp(`export\\s+(async\\s+)?function\\s+(${IDENT})`, 'g'),
    (_all, asyncKw: string | undefined, name: string) => {
      exports.push(name);
      return `${asyncKw ?? ''}function ${name}`;
    },
  );
  // export const/let/var（只收第一个标识符；解构导出在语料里没有）
  code = code.replace(
    new RegExp(`export\\s+(const|let|var)\\s+(${IDENT})`, 'g'),
    (_all, kw: string, name: string) => {
      exports.push(name);
      return `${kw} ${name}`;
    },
  );

  // 普通 export { a, b as c }
  code = code.replace(new RegExp(`export\\s*\\{([^}]*)\\}\\s*;?`, 'g'), (_all, clause: string) => {
    for (const part of clause.split(',')) {
      const t = part.trim();
      if (!t) continue;
      const m = new RegExp(`^(${IDENT})(?:\\s+as\\s+(${IDENT}))?$`).exec(t);
      if (!m) throw new Error(`catvod 模块转换失败：无法识别的 export 子句「${t}」`);
      const local = m[1] ?? '';
      const exported = m[2] ?? local;
      exports.push(`${local} as ${exported}`);
    }
    return '';
  });

  // 剩余 export（export default 已处理）一律拒绝，避免把源码改坏后继续跑
  if (/(^|[;\n\r}])\s*export[\s{]/.test(code)) {
    throw new Error('catvod 模块转换失败：仍有未识别的 export 语句');
  }

  return { body: code, exports };
}

/** 导出项 `local as exported` → `__exports.exported = local;` */
function exportAssignments(exports: string[]): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const item of exports) {
    if (seen.has(item)) continue;
    seen.add(item);
    const [local, exported] = item.split(/\s+as\s+/);
    const from = exported ? local : item;
    const to = exported ?? item;
    if (to === 'default') {
      lines.push(`__exports.default = ${from === 'default' ? '__catvodDefault' : from};`);
    } else {
      lines.push(`__exports[${jsStr(to)}] = ${from === 'default' ? '__catvodDefault' : from};`);
    }
  }
  return lines.join('\n');
}

/**
 * 把模块图打包成一段脚本（**纯函数**）。
 *
 * 生成的脚本暴露 `__yueduCatvodEntry`（入口模块的导出对象），调用方随后执行
 * `__jsEvalReturn()` / `default` 并调用具体方法。
 */
export function bundleCatvodModules(entryId: string, modules: Map<string, CatvodModuleInput>): CatvodBundle {
  const defs: string[] = [];
  for (const [id, mod] of modules) {
    if (!mod || typeof mod.text !== 'string') continue;
    const rw = rewriteModule(mod.text, mod.deps);
    const tail = exportAssignments(rw.exports);
    defs.push(
      `__yueduCatvodDefs[${jsStr(id)}] = function(__exports){\n${rw.body}\n${tail}\n};`,
    );
  }
  if (!modules.has(entryId)) throw new Error(`catvod 模块转换失败：入口模块 ${entryId} 不在模块表里`);

  const entryVar = '__yueduCatvodEntry';
  const code = [
    'var __yueduCatvodDefs = {};',
    'var __yueduCatvodCache = {};',
    'function __yueduCatvodLoad(id){',
    '  var hit = __yueduCatvodCache[id];',
    '  if (hit) return hit;',
    '  var def = __yueduCatvodDefs[id];',
    '  if (!def) throw new Error("catvod 模块缺失: " + id);',
    '  var out = {};',
    '  __yueduCatvodCache[id] = out;',
    '  try { def(out); } catch (e) { delete __yueduCatvodCache[id]; throw e; }',
    '  return out;',
    '}',
    ...defs,
    `var ${entryVar} = __yueduCatvodLoad(${jsStr(entryId)});`,
  ].join('\n');
  return { code, entryVar };
}
