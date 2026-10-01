/**
 * ③ 独阅读网「发现页分类 RULE_PARSE」—— 最小复现：
 * 源的 jsLib 里定义了 `function URL(path, searchParams)`，而 explore 选项值形如
 * `{{ URL("/bookcity/get_rank_book_list", { …, "page": page - 1 }) }}`。
 *
 * 本探针回答两个问题（不猜）：
 *   ① 把 jsLib 作为 `lib` 载入求值器后，`URL` 是否可见、是否可调用？
 *   ② 直接跑 `{{ … }}` 的**内层表达式**，看返回值是什么（空？原串？还是真 URL？）。
 *
 * 用法：pnpm exec tsx tmp/probe-URL-fn.mts
 */
import { readFileSync } from 'node:fs';
import { createJsEvaluator } from '../packages/core/src/selector/js';
import { createVariableStore } from '../packages/core/src/index';

const FILE = 'data/sources/book-482/https___app.cddaoyue.cn.json';
const raw = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, unknown>;
const lib = String(raw['jsLib'] ?? '');
console.log('jsLib 长度:', lib.length, '| 含 "function URL":', lib.includes('function URL'));

const ev = createJsEvaluator({ variables: createVariableStore(), lib });
const run = (code: string, bindings: Record<string, unknown> = {}) => {
  try {
    return ev(code, bindings as never);
  } catch (e) {
    return `!!抛错: ${String((e as Error).message).slice(0, 90)}`;
  }
};

console.log('typeof URL          →', run('String(typeof URL)'));
console.log('URL("/x") 调用结果   →', String(run('String(URL("/x", {a: 1}))')).slice(0, 120));
console.log('内层表达式（带 page）→', String(run('String(URL("/bookcity/get_rank_book_list", {"category_index":"0","count":"10","page": page - 1,"order":"fans_value","time_type":"total"}))', { page: 1 })).slice(0, 140));
console.log('内层表达式（无 page）→', String(run('String(URL("/bookcity/get_rank_book_list", {"page": page - 1}))')).slice(0, 140));
