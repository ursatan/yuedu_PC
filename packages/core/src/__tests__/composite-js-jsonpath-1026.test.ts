/**
 * 回归锁：**组合式规则「JS 段 + 尾部 JSONPath」**（2026-12-11，`#1026`）。
 *
 * 用户报：订阅源「软件库-岚揍云」列表 0 条 / `SELECTOR_MISS@parse`。
 * 其 `ruleArticles` 是组合式规则 `<js>…</js>$.[*]`（段 1 跑脚本返回 JSON 字符串，
 * 段 2 对该返回值求 JSONPath）。实测取证（`docs/rounds/2026-12-11-11-lanzou-online-params.md`）：
 * 页面抓到了、`java.ajax` 也拿到 200 + 8311 字真 JSON（36 条），但 `getElements` 仍 **0 个元素**。
 *
 * 结论分两层，这里各锁一条：
 *  ① **拆分/串联本身是对的** —— `<js>…</js>` + `$.[*]` 会被切成 `Js` + `Json` 两段，
 *     段间把 JS 的返回值当文档继续求值（`$.[*]` → 归一成 `$[*]`）；
 *  ② **真因在「JS 段返回了什么」** —— 源脚本在 `else` 块里既写了
 *     `function $(reg) {…}`，又把 `$` 当中间变量赋值。Rhino（Legado）没有块级函数作用域
 *     ⇒ `$` 被赋成数组；V8 把它当**块作用域**绑定 ⇒ 块外 `JSON.stringify($)` 读到的还是那个函数
 *     ⇒ 返回 `undefined` ⇒ 尾部 `$.[*]` 对 `null` 求值 ⇒ 0 条。
 *     修法见 `selector/js-compat.ts` 的 `relaxBlockFunctionScope`（切分处统一改写，L1/worker 同语义）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AnalyzeRule } from '../selector/analyze';
import { createJsEvaluator } from '../selector/js';
import { createVariableStore } from '../store';

const ITEMS = [
  { name_all: 'a', url: 'https://x/1' },
  { name_all: 'b', url: 'https://x/2' },
];

function makeRule(): AnalyzeRule {
  const variables = createVariableStore();
  const jsEval = createJsEvaluator({ variables });
  return new AnalyzeRule({ variables, jsEvalSync: jsEval, jsEval } as never).setContent('x', 'https://x.test/');
}

test('#1026 `getElements`：`<js>…</js>$.[*]` 必须对 JS 返回值继续求 JSONPath（2 条）', async () => {
  const rule = `<js>JSON.stringify(${JSON.stringify(ITEMS)})</js>$.[*]`;
  const out = await makeRule().getElements(rule);
  assert.equal(out.length, 2);
  assert.deepEqual(
    out.map((x) => (x as { name_all: string }).name_all),
    ['a', 'b'],
  );
});

test('#1026 对照：`<js>…</js>$[*]`（无点，51 漫画目录形态）同样出 2 条', async () => {
  const rule = `<js>JSON.stringify(${JSON.stringify(ITEMS)})</js>$[*]`;
  assert.equal((await makeRule().getElements(rule)).length, 2);
});

test('#1026 零回归：`<js>…</js>`（无尾部）仍返回脚本自身的结果', async () => {
  const out = await makeRule().getElements(`<js>JSON.stringify(${JSON.stringify(ITEMS)})</js>`);
  assert.equal(out.length, 1);
  assert.deepEqual(JSON.parse(String(out[0])), ITEMS);
});

test('#1026 `getString` 同形态：`<js>…</js>$.content` 对返回值继续求值', async () => {
  assert.equal(await makeRule().getString('<js>JSON.stringify({content:"FROM-JS"})</js>$.content'), 'FROM-JS');
});

test('#1026 真因：块内 `function $(…)` + `$` 被赋值 ⇒ 脚本返回值不得被 V8 块作用域吞掉', async () => {
  /**
   * 与源脚本同形（岚揍云第 56~95 行）：`try` 里抛错 → `else` 块里声明 `function $(reg)`
   * 并给 `$` 赋值 → 块外 `JSON.stringify($)` 才是规则返回值。
   * 修前：V8 读到的是函数 ⇒ `JSON.stringify(函数)` = `undefined` ⇒ 0 条。
   */
  const js = [
    '$ = [];',
    'try {',
    "  JSON.parse('');", // 抛错，进 catch（与源一致）
    '} catch (err) {',
    '  if (false) {',
    '    $ = [];',
    '  } else {',
    '    function $(reg) { return uri.match(reg) ? true : false; }',
    `    $ = ${JSON.stringify(ITEMS)};`,
    '  }',
    '}',
    'JSON.stringify($);',
  ].join('\n');
  const out = await makeRule().getElements(`<js>${js}</js>$.[*]`);
  assert.equal(out.length, 2, '脚本必须返回 JSON 数组，尾部 $.[*] 才能取到 2 条');
});
