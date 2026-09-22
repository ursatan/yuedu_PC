/**
 * 回归锁：`java.` **规则桥**的两个缺陷面（2026-09-22，🎨快看漫画「详情通了但目录 0 章」排查中挖出）。
 *
 * 背景：该源跨阶段用 `cache` 传 NUXT JSON，目录规则是
 *   `<js>java.setContent(cache.get('kkmh')); result = java.getElements('$.data[*].comicList[*]')</js>`
 * 链路：详情 `init` 里 `cache.put('kkmh', JSON.stringify(__NUXT__))` → 目录阶段 `cache.get` 读出
 * （`#106`，见 `cache-cross-request.test.ts`）→ `java.setContent` 把它设为当前文档 →
 * `java.getElements('$.data[*].comicList[*]')` 取 26 条章节。
 *
 * 这里锁住后两步暴露的两个**类级**缺陷：
 *
 *  · **类V：JSON 对象数组被 `bridgeDom` 换成空列表。**
 *    `bridgeDom` 对「非空但不是 DOM 节点」的数组一律 `bridgeList([])` → `[{id,…},…]` 变空列表
 *    （`length` 为 undefined、`size()` 返回 0）。对齐 Legado 应原样交给脚本
 *    （`AnalyzeRule.kt:440`：`Mode.Json -> getAnalyzeByJSonPath(result).getList(rule)`）。
 *    引擎内探针实测：`innerLen: 2`（求值正确）→ `bridged: isArr=false, size=0`（被清空）。
 *
 *  · **类W：`java.setContent/getElements/getElement/getStringList` 在 worker 路径下静默失效。**
 *    这四个方法在 `WORKER_SRC` 里没有定义、`hostRpc` 里没有分支 → 落到 java Proxy 的
 *    「未实现 → 返回空串」兜底。同一份源、同一次请求：**L1 = 26 章，worker = 0 章**（实测对照）。
 *    修法：这类脚本必须留 L1（`JAVA_RULE_API_RE` 判定，见 js.ts 的注释；RPC 化挂账 #108）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AnalyzeRule } from '../selector/analyze';
import { createHybridJsEvaluator, createJsEvaluator } from '../selector/js';
import { createWorkerSandboxPool } from '../sandbox/worker-pool';
import { createVariableStore } from '../store';

/** 计数池：worker 用例必须**真的**走池（否则回落 L1 也会通过 → 测试空转） */
function countingPool(raw: ReturnType<typeof createWorkerSandboxPool>) {
  const st = { evals: 0 };
  const pool = new Proxy(raw as unknown as Record<string, unknown>, {
    get(t, p: string) {
      const v = Reflect.get(t, p) as unknown;
      if (p === 'eval') {
        return (...a: unknown[]) => {
          st.evals++;
          return (v as (...x: unknown[]) => unknown).apply(t, a);
        };
      }
      return typeof v === 'function' ? (v as (...x: unknown[]) => unknown).bind(t) : v;
    },
  }) as unknown as ReturnType<typeof createWorkerSandboxPool>;
  return { pool, st };
}

/** 建一套「L1 + javaExtra(ruleApi)」环境，等价于引擎 `makeEnv` 的骨架 */
function makeL1() {
  const variables = createVariableStore();
  const javaExtra: Record<string, unknown> = {};
  const jsEval = createJsEvaluator({ variables, javaExtra });
  const env = { variables, javaExtra, jsEvalSync: jsEval, jsEval };
  const ar = new AnalyzeRule(env as never);
  return { variables, javaExtra, jsEval, ar };
}

const NUXT = JSON.stringify({
  layout: 'default',
  data: [{ id: '3963', topicInfo: { title: '执子之剑' }, comicList: [{ id: 174225, title: '序章 结契之路' }, { id: 174226, title: '第 1 话' }] }],
});

test('类V：java.getElements 对 JSONPath 取出的**对象数组**必须返回数组（不得塌成空列表）', () => {
  const { jsEval, ar } = makeL1();
  ar.setContent('<html><body>page</body></html>');
  const out = jsEval(
    `java.setContent(${JSON.stringify(NUXT)}); ` +
      'var els = java.getElements("$.data[*].comicList[*]"); ' +
      'JSON.stringify({isArr: Array.isArray(els), n: els.length, first: els[0] && els[0].title, ' +
      'size: els.size ? els.size() : -1})',
    { $: '' },
  );
  const r = JSON.parse(String(out)) as { isArr: boolean; n: number; first: string; size: number };
  assert.equal(r.isArr, true, '必须是数组（旧实现被 bridgeDom 换成空列表 → isArr=false）');
  assert.equal(r.n, 2, '必须有 2 条（旧实现 length 为 undefined）');
  assert.equal(r.first, '序章 结契之路', '元素内容必须保留（旧实现 [0] 为 undefined）');
  assert.equal(r.size, 2, 'jsoup Elements 的 size() 必须与真实条数一致');
});

test('类V：java.getElement / java.getStringList 同样不得把 JSON 对象数组清空', () => {
  const { jsEval, ar } = makeL1();
  ar.setContent(NUXT);
  const out = jsEval(
    'var se = java.getElement("$.data[*].comicList[*]"); ' +
      'var sl = java.getStringList("$.data[*].comicList[*].title"); ' +
      'JSON.stringify({seIsArr: Array.isArray(se), seN: se.length, slN: sl.length, sl0: sl[0]})',
    { $: '' },
  );
  const r = JSON.parse(String(out)) as { seIsArr: boolean; seN: number; slN: number; sl0: string };
  assert.equal(r.seIsArr, true, 'getElement 也必须返回数组（旧实现 filter(isNode) 把 JSON 对象全滤掉）');
  assert.equal(r.seN, 2);
  assert.equal(r.slN, 2, 'getStringList 同样不能被清空');
  assert.equal(r.sl0, '序章 结契之路');
});

test('类V：`java.getElements` 与 TS 侧直接求值必须一致（防再次单路径回归）', () => {
  const { jsEval, ar } = makeL1();
  ar.setContent(NUXT);
  const viaJava = jsEval('JSON.stringify(java.getElements("$.data[*].comicList[*]"))', { $: '' });
  const direct = JSON.stringify(ar.syncGetElements('$.data[*].comicList[*]'));
  assert.equal(String(viaJava), direct, 'java 桥与直接求值必须给出同一结果（此前 java 桥多了一层把数组清空）');
});

test('类W：含 `java.setContent` 的脚本必须留 L1（worker 侧没有这些方法实现）', async () => {
  const { pool, st } = countingPool(createWorkerSandboxPool({ size: 1 }));
  const variables = createVariableStore();
  const javaExtra: Record<string, unknown> = {};
  // 规则桥（`java.setContent/getElements`）由 AnalyzeRule 注入 javaExtra —— 与引擎 makeEnv 同构
  createJsEvaluator({ variables, javaExtra });
  new AnalyzeRule({ variables, javaExtra } as never);
  const ev = createHybridJsEvaluator({
    variables,
    javaExtra,
    pool,
    http: async () => ({ status: 200, headers: {}, body: 'x' }),
  });
  try {
    // ⚠️ 传的是**纯 JS 代码**（`<js>` 是规则语法，由 splitSourceRule 剥掉后才到手）。
    //    这个脚本不含 java.ajax，只有规则桥调用 —— 若路由判定漏了，它会进 worker 并静默失效。
    const code =
      `java.setContent(${JSON.stringify(NUXT)}); ` +
      'JSON.stringify({n: java.getElements("$.data[*].comicList[*]").length})';
    const out = await Promise.resolve(ev(code, { $: '' }));
    assert.equal(String(out), '{"n":2}', `java 规则桥必须生效：${String(out)}`);
    assert.equal(st.evals, 0, '`java.setContent/getElements` 的脚本**不得**进 worker（worker 无实现 → 静默空）');
  } finally {
    await (pool as unknown as { destroy?: () => Promise<void> }).destroy?.();
  }
});

test('类W：不含规则桥调用的脚本仍走 worker（兜底判定不得把 worker 全关掉）', async () => {
  const { pool, st } = countingPool(createWorkerSandboxPool({ size: 1 }));
  const variables = createVariableStore();
  const ev = createHybridJsEvaluator({
    variables,
    pool,
    http: async () => ({ status: 200, headers: {}, body: 'x' }),
  });
  try {
    const out = await Promise.resolve(ev('java.ajax("https://h.test/a"); "ok"', {}));
    assert.equal(String(out), 'ok');
    assert.ok(st.evals > 0, '纯 java.ajax 脚本必须仍走 worker（否则是过度回退，会重新引入事件循环阻塞）');
  } finally {
    await (pool as unknown as { destroy?: () => Promise<void> }).destroy?.();
  }
});

test('#109：`java.getString(rule, mContent)` 的第二参必须生效（此前被 base 的单参数签名丢掉）', () => {
  const { jsEval } = makeL1();
  const out = jsEval(
    'String(java.getString("$.a", JSON.stringify({a: "FROM-MCONTENT"})))',
    { $: '' },
  );
  assert.equal(String(out), 'FROM-MCONTENT', '第二参给了就必须拿它当文档求值（Legado 语义）');
});

test('#109：`java.getString(rule)`（无第二参）仍走宿主 evalRule —— 保持历史路径不变', () => {
  const variables = createVariableStore();
  const javaExtra: Record<string, unknown> = {};
  const seen: Array<[string, unknown]> = [];
  const jsEval = createJsEvaluator({
    variables,
    javaExtra,
    evalRule: (r, v) => {
      seen.push([r, v]);
      return 'EVALRULE';
    },
  });
  new AnalyzeRule({ variables, javaExtra, jsEvalSync: jsEval, jsEval } as never);
  assert.equal(String(jsEval('String(java.getString("$.x"))', { $: 'DOC' })), 'EVALRULE');
  assert.equal(seen.length, 1, '无第二参时必须走 evalRule（而不是规则桥）');
  assert.equal(seen[0]?.[0], '$.x');
  // contextValue 由求值器内部提供（= 当前 `$` 绑定），不是可注入项
  assert.equal(seen[0]?.[1], 'DOC');
});
