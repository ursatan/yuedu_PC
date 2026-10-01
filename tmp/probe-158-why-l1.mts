/**
 * 定位：Linpx 到底被**哪一条**判定推进 L1。
 *
 * hybrid 求值器有 4 条回 L1 的路径（`createHybridJsEvaluator`）：
 *   ① `needsJavaBridgeL1(lib + code)`（`#158` 后只放行 Packages.java.lang.{Thread,System}）
 *   ② `HOST_DOCUMENT_RE.test(lib + code)` = /\bdocument\s*[.[(]/
 *   ③ `hostDomBound && DOM_ON_BINDING_RE.test(code)`（绑定里 result/$/src 不是字符串）
 *   ④ `pool` 未注入（服务端已注入，理论上不会）
 * 本脚本把「lib 里到底装了什么」和「每个字段命中哪条」都打出来。
 *
 * 用法：pnpm exec tsx tmp/probe-158-why-l1.mts
 */
import { readFileSync } from 'node:fs';

const src = JSON.parse(readFileSync('data/sources/book-482/https___furrynovel.ink.json', 'utf8'));

const HOST_DOCUMENT_RE = /\bdocument\s*[.[(]/;
const DOM_ON_BINDING_RE =
  /(?:\$|result|src|nextChapterUrl)\s*\.\s*(?:toArray|select|attr|html|outerHTML|outerHtml|innerHTML|text|first|last|children|size|getElements|getElement|getStringList|setContent)\s*\(/;
const WORKER_OK = /Packages\s*\.\s*java\s*\.\s*lang\s*\.\s*(?:Thread|System)\b/g;

function needsL1(text: string): boolean {
  if (/\bJavaImporter\b|\bBitmapFactory\b|\bCanvas\b|\bBitmap\b/.test(text)) return true;
  return /\bPackages\s*\./.test(text.replace(WORKER_OK, '__worker_ok__'));
}

function firstHit(re: RegExp, text: string): string {
  const m = re.exec(text);
  if (!m) return '(未命中)';
  const i = m.index;
  return `${JSON.stringify(m[0])} …${text.slice(Math.max(0, i - 60), i + 60).replace(/\n/g, '⏎')}…`;
}

/* 候选 lib：engine 的 resolveLib 到底给什么？两种都算一遍 */
const jsLib = String(src.jsLib ?? '');
const loginCheckJs = String(src.loginCheckJs ?? '');
const callBack = String(src.ruleContent?.callBackJs ?? '');

const codes: Record<string, string> = {
  searchUrl: String(src.searchUrl ?? ''),
  'ruleSearch.bookList': String(src.ruleSearch?.bookList ?? ''),
  'ruleBookInfo.init': String(src.ruleBookInfo?.init ?? ''),
  'ruleToc.chapterList': String(src.ruleToc?.chapterList ?? ''),
  'ruleContent.content': String(src.ruleContent?.content ?? ''),
};

for (const [libName, lib] of [
  ['jsLib 单独', jsLib],
  ['jsLib + loginCheckJs', jsLib + '\n' + loginCheckJs],
  ['jsLib + loginCheckJs + callBackJs', jsLib + '\n' + loginCheckJs + '\n' + callBack],
] as const) {
  console.log(`\n########## lib = ${libName}（${lib.length} 字）`);
  console.log('  needsL1(lib)      =', needsL1(lib));
  console.log('  HOST_DOCUMENT     =', firstHit(HOST_DOCUMENT_RE, lib));
  console.log('  DOM_ON_BINDING_RE =', firstHit(DOM_ON_BINDING_RE, lib));
  for (const [k, code] of Object.entries(codes)) {
    const text = lib + '\n' + code;
    const j = needsL1(text);
    const d = HOST_DOCUMENT_RE.test(text);
    if (j || d) {
      console.log(`  ⚠️ ${k.padEnd(22)} needsL1=${j} HOST_DOCUMENT=${d}`);
      if (j) console.log('        Java 桥命中：', firstHit(/\bJavaImporter\b|\bBitmapFactory\b|\bCanvas\b|\bBitmap\b/, text));
      if (j) console.log('        剩余 Packages.：', firstHit(/\bPackages\s*\./, text.replace(WORKER_OK, '__worker_ok__')));
      if (d) console.log('        document 命中：', firstHit(HOST_DOCUMENT_RE, text));
    }
  }
}
