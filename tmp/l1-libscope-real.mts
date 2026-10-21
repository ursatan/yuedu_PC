/** 用**真七猫 jsLib**（56,733 字节）+ 真 chapterUrl 形态，对照 libscope on/off */
import { performance } from 'node:perf_hooks';
import { readFileSync } from 'node:fs';
import { createHybridJsEvaluator } from '../packages/core/src/selector/js';
import { createVariableStore } from '../packages/core/src/store';

const src = JSON.parse(readFileSync('data/sources/book-482/https___api-bc.wtzw.com_____API.json', 'utf-8'));
const s = Array.isArray(src) ? src[0] : src;
const LIB = String(s.jsLib ?? '');
const RULE = String(s.ruleToc?.chapterUrl ?? '');
console.log('真 jsLib:', LIB.length, 'bytes | chapterUrl 规则:', RULE.length, 'bytes');

const stripJsPrefix = (r: string): string => r.replace(new RegExp('^\\s*@js:\\s*'), '');
const fill = (tpl: string, cid: string, md5: string): string =>
  tpl.split('{{$.id}}').join(cid).split('{{$.content_md5}}').join(md5);

const codeFor = (i: number) => fill(stripJsPrefix(RULE), String(100000 + i), `md5${i.toString(16).padStart(6, '0')}`);

const ev = createHybridJsEvaluator({ variables: createVariableStore(), lib: LIB }) as (
  c: string,
  b: Record<string, unknown>,
) => unknown;
for (let i = 0; i < 10; i++) await Promise.resolve(ev(codeFor(i), {}));
const N = 200;
const t0 = performance.now();
for (let i = 0; i < N; i++) await Promise.resolve(ev(codeFor(i), {}));
const ms = performance.now() - t0;
console.log(
  `${process.env.YUEDU_JS_LIBSCOPE === '0' ? '旧路径（重编译 lib）' : 'libscope（只编译一次）'}: total=${ms.toFixed(0)}ms per=${(ms / N).toFixed(2)}ms`,
);
