/**
 * `#387b` 回归锁：`@js:` / `<js>` 段内的 `{{expr}}` 插值**不得**把非原始值拼进 JS 源码。
 *
 * ## 用户报障原文（RSS 订阅源 `˃̶͈ ꇴ ˂̶͈`）
 * ```
 * Invalid or unexpected token｜出现在 yuedu-rule.js:1
 * | let uri=getUrl();💔访问出错💔;; | ^
 * | 片段=let uri=getUrl();💔访问出错💔;; ()=>{ var url=`http://${this.getUrl()}.uaa.cn.mt/miyao.html`;
 *        java.startBrowser(url,'密钥') }; let start=start(); let ml=getKey(); …
 * ```
 *
 * ## 真因
 * 该源 `ruleArticles`（**整段 `@js:`**）：
 * ```
 * let uri=getUrl();{{TD()}};{{setzt()}};
 * {{eval(String(source.loginUrl))}};
 * let start=start(); … let list = [ … ]; list
 * ```
 * 三处 `{{}}` 的**完成值**分别是：`TD()` → 字符串（无害）、`setzt()` → `''`、
 * `eval(String(source.loginUrl))` → **箭头函数**（`loginUrl` 的最后一条语句是 `my=()=>{…}` 赋值）。
 * 而拼值走的是 `String(v)` ⇒ 函数源码 `()=>{…}` 被拼进语句位 ⇒ **语法错**，整条规则连脚本都跑不到。
 *
 * 作者本意是「跑副作用」（同一作者家族的 📂alicesw 在 `@js:` 里就是**裸写** `eval(String(source.loginUrl));`，
 * 只有 URL 模板里才套 `{{…;GetUL();}}` 并以**调用收尾**拿文本值）。
 *
 * ## 判据（对齐 Legado `makeUpRule` 的 `null -> Unit`）
 * 函数 `String()` 出来是函数源码、对象是 `[object Object]` —— **都不可能是一段合法 JS**
 * ⇒ JS 源码位一律**不拼**（`PlaceholderOpts.nonPrimitive='drop'`）。
 * ⚠️ 这是**严格改进**：这两类值在 JS 源码位当前也 100% 是语法错 ⇒ drop 只可能把「死」变「活」。
 * ⚠️ 语料面：`@js:`/`<js>` 段内含 `{{}}` 的规则 **183 处 / 109 源** —— 是类别，不是单源。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AnalyzeRule } from '../selector/analyze';
import { resolveUrl } from '../net';
import { createVariableStore } from '../store';

/**
 * 桩求值器：**记录**每次收到的代码，并按表达式返回指定类型（模拟真实完成值）。
 * - `fn()` → 箭头函数（复刻 `eval(String(source.loginUrl))`）
 * - `obj()` → 普通对象
 * - `n` → 数字 7（对偶：原始值必须照常拼入，不能被一起丢掉）
 */
function makeEnv(seen: string[]) {
  const evalFn = (code: string): unknown => {
    seen.push(code);
    if (/^\s*fn\(\)\s*$/.test(code)) return () => 1;
    if (/^\s*obj\(\)\s*$/.test(code)) return { a: 1 };
    if (/^\s*n\s*$/.test(code)) return 7;
    return `OUT:${code}`; // 脚本本体：回一个可识别的标记值
  };
  return {
    baseUrl: 'https://api.test/',
    variables: createVariableStore(),
    jsEval: async (code: string) => evalFn(code),
    jsEvalSync: (code: string) => evalFn(code),
    toAbsolute: (u: string) => resolveUrl('https://api.test/', u),
  } as never;
}

test('#387b：@js: 段内 {{}} 求值为函数/对象时不得拼进脚本（旧实现 ⇒ Invalid or unexpected token）', async () => {
  const seen: string[] = [];
  // 复刻真源形态：副作用式插值（值本身没用）+ 脚本尾部返回列表
  const rule = '@js:\nstart();{{fn()}};{{obj()}};\nlet list=[1,2];\nlist';
  const out = await new AnalyzeRule(makeEnv(seen))
    .setContent('<html></html>', 'https://api.test/')
    .getString(rule);

  const script = seen.find((c) => c.includes('let list'));
  assert.ok(script, `脚本必须被执行；实际 jsEval 收到 ${JSON.stringify(seen)}`);
  assert.ok(
    !script.includes('=>'),
    `函数源码不得被拼进脚本（拼进去就是语法错）：${JSON.stringify(script)}`,
  );
  assert.ok(
    !script.includes('[object Object]'),
    `对象不得被拼成 [object Object]（同样非法）：${JSON.stringify(script)}`,
  );
  // 副作用调用本身仍必须发生（drop 的是**拼接**，不是求值）
  assert.ok(seen.some((c) => /^\s*fn\(\)\s*$/.test(c)), 'fn() 仍必须被求值（只丢弃拼接）');
  assert.ok(seen.some((c) => /^\s*obj\(\)\s*$/.test(c)), 'obj() 仍必须被求值');
  assert.equal(out, 'OUT:' + script, '脚本的返回值必须原样透出（整段规则没被语法错打断）');
});

test('#387b 对偶：原始值（数字/字符串）照常拼入 —— 不能把该拼的一起丢掉', async () => {  const seen: string[] = [];
  const out = await new AnalyzeRule(makeEnv(seen))
    .setContent('<html></html>', 'https://api.test/')
    .getString('@js:\nlet k={{n}};k');
  const script = seen.find((c) => c.includes('let k'));
  assert.ok(script, '脚本必须被执行');
  assert.ok(script.includes('let k=7;'), `数字必须原样拼入：${JSON.stringify(script)}`);
  assert.equal(out, 'OUT:' + script);
});

test('#387b 既有语义不回归：{{$.x}} 这类值仍按原文拼入（走默认 stringify，不受 drop 影响）', async () => {
  // 非 JS 段（CSS/URL 模板）走默认策略 —— 这里用 URL 模板形态验证「drop 不外溢」
  const seen: string[] = [];
  const env = makeEnv(seen) as unknown as Record<string, unknown>;
  env['jsEval'] = async (code: string) => {
    seen.push(code);
    return 'V';
  };
  env['jsEvalSync'] = (code: string) => {
    seen.push(code);
    return 'V';
  };
  const out = await new AnalyzeRule(env as never)
    .setContent('<html></html>', 'https://api.test/')
    .getString('https://x.test/p?q={{vv}}', true);
  assert.ok(out.includes('q=V'), `非 JS 段仍须拼值：${out}`);
});

/**
 * ⚠️ 这一条锁的是**真实报障路径**（`getElements`）。
 *
 * `getElementsInner` **没有** pre-pass（`getStringInner` 有），所以第一次拼值发生在
 * `const resolved = resolvePlaceholders(seg.rawRule, …)` —— 那次调用**必须**同样带 drop；
 * 只改后面 `prepared` 那次是空转（改完仍报同一个语法错，实测踩过）。
 * 真源 `ruleArticles` 走的正是 `AnalyzeRule.getElements`（`parseRssByRule`）。
 */
test('#387b getElements 路径：JS 段的首次 {{}} 拼值也必须 drop（只改 prepared 那次是空转）', async () => {
  const seen: string[] = [];
  const out = await new AnalyzeRule(makeEnv(seen))
    // 复刻真源：`{{eval(String(source.loginUrl))}}` 的完成值 = 箭头函数 + 脚本尾部返回列表
    .setContent('<html></html>', 'https://api.test/')
    .getElements('@js:\nstart();{{fn()}};{{obj()}};\nlet list=[{a:1}];\nlist');
  const script = seen.find((c) => c.includes('let list'));
  assert.ok(script, `脚本必须被执行；实际 jsEval 收到 ${JSON.stringify(seen)}`);
  assert.ok(!script.includes('=>'), `函数源码不得被拼进脚本：${JSON.stringify(script)}`);
  assert.ok(!script.includes('[object Object]'), `对象不得被拼成 [object Object]：${JSON.stringify(script)}`);
  // 桩对脚本本体回 `OUT:<code>` ⇒ 能原样透出就证明「整段规则跑到了、没被语法错打断」
  assert.deepEqual(out, ['OUT:' + script], '脚本的返回值必须原样透出');
});
