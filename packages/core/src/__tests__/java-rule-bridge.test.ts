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

/**
 * 规则桥的**测试替身** —— 与引擎 `makeEnv` 注入的 `ruleBridge` 同构：
 * 用 core 自己的 `AnalyzeRule` 求值，再把结果转成可序列化描述符。
 *
 * 为什么测试要自己造一份而不是直接用引擎的：这一层的职责边界就是「宿主提供求值能力、
 * worker 只做描述符→活列表的重建」，用同构替身能证明**边界契约**本身成立。
 */
function makeRuleBridge(variables: ReturnType<typeof createVariableStore>) {
  return async (op: 'elements' | 'strings', rule: string, content: string) => {
    const ar = new AnalyzeRule({ variables } as never).setContent(content, 'https://t.test');
    if (op === 'strings') return await ar.getStringList(rule);
    const els = (await ar.getElements(rule)) as unknown[];
    const arr = Array.isArray(els) ? els : [els];
    return arr.filter((x) => x != null).map((n) => {
      const el = n as { outerHTML?: string; innerHTML?: string; textContent?: string };
      return {
        outerHTML: String(el.outerHTML ?? JSON.stringify(n)),
        innerHTML: String(el.innerHTML ?? ''),
        text: String(el.textContent ?? JSON.stringify(n)),
        attrs: {},
      };
    });
  };
}

/** 池销毁（测试收尾，避免 worker 泄漏） */
function destroyPool(pool: unknown): Promise<void> {
  return (pool as { destroy?: () => Promise<void> }).destroy?.() ?? Promise.resolve();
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

/**
 * `#313`（2026-10-07 登记）：**已知偏离上游，故意保留** —— 这条锁把偏离摆在明面上。
 *
 * 上游事实（逐行核实）：`AnalyzeRule.kt:895` `bindings["java"] = this` ⇒ 源脚本里的 `java`
 * 就是 `AnalyzeRule` 本体，`java.getElement(rule)` == `AnalyzeRule.getElement(rule)`（`:384`）
 * → Json 走 **`getObject`**（`ctx.read` 原文，对象也算命中）。
 *
 * 本仓现状：`java.getElement` 桥走 `syncGetElements`（= `getList`，**只认数组**）⇒ 目标不是数组时返回空。
 * 为什么不就地改对：**worker 路径**（`worker-pool.ts` 的 `rpc('rule', {op:'elements'})`）也只有
 * `elements`／`strings` 两个 op ⇒ 单改同步侧会让 **L1 与 worker 分岔**。
 *
 * 影响面（179 源扫描）：真正的 `java.getElement(` 共 14 处 / 12 源，Json 目标**全是数组**
 * ⇒ 两种语义结果相同，现语料**零可观测差异**。
 *
 * ⚠️ 哪天把 `#313` 修了（加 `op:'element'` 并在两侧都走 getObject），**这条锁必须反过来改**
 * （旧锁反转是 `#108` 的先例：类W 的「必须留 L1」在 RPC 化后改成「必须真进 worker」）。
 */
test('#313（已知偏离）：`java.getElement` 对「非数组」JSON 目标目前返回空 —— L1 与 worker 一致', () => {
  const { jsEval, ar } = makeL1();
  ar.setContent(JSON.stringify({ data: { bookInfo: { name: '书名A' } }, list: [{ t: 'a' }] }));
  // ⚠️ 判据必须用 `size()`：`bridgeDom` 对空数组返回的是 `bridgeList([])`，
  //    它的 `length` 是 **undefined**（不是 0）—— 拿 `.length` 断言会得到 NaN 的假失败。
  const probe = (rule: string) => JSON.parse(String(jsEval(
    `var g = java.getElement(${JSON.stringify(rule)}); ` +
      'JSON.stringify({size: g && g.size ? g.size() : -2, ' +
      'len: g && g.length === undefined ? -1 : g.length, ' +
      'first: g && g[0] ? g[0].t : null})',
    { $: '' },
  ))) as { size: number; len: number; first: string | null };
  // 对偶之一：**非数组**目标 —— 现状为空（上游 `getObject` 会命中原样对象）
  assert.equal(probe('$.data').size, 0, '对象目标现状为空列表（#313：上游 getObject 会返回该对象）');
  // 对偶之二：**数组**目标 —— 现状正常，这正是 13/14 处真实用法落在的形态
  const arr = probe('$.list');
  assert.equal(arr.size, 1, '数组目标必须正常（真实语料全在这一形态）');
  assert.equal(arr.first, 'a', '数组元素内容必须保留');
  // 与 TS 侧 `getElements` 逐字一致（= 桥就是 getList 语义，保证 L1/worker 不分岔）
  assert.equal(
    jsEval('JSON.stringify(java.getElement("$.list"))', { $: '' }),
    JSON.stringify(ar.syncGetElements('$.list')),
    '桥必须与 syncGetElements 一致（保证 L1/worker 不分岔）',
  );
});

/**
 * `#108`（2026-09-25）：四个规则桥方法**已 RPC 化** —— 不再把这类脚本推回 L1。
 *
 * 旧锁（类W）断言的是「必须留 L1」，那是当时的兜底；代价是语料里 18 个**同时用 `java.ajax`**
 * 的源也跟着回 L1，而 L1 的同步 HTTP（execFileSync）会阻塞进程事件循环。
 * 现在断言反过来：**必须真的进 worker，且结果与 L1 一致**。
 */
test('#108：java.setContent/getElements 在 worker 路径下经 RPC 生效（不再静默空）', async () => {
  const { pool, st } = countingPool(createWorkerSandboxPool({ size: 1 }));
  const variables = createVariableStore();
  const ev = createHybridJsEvaluator({
    variables,
    pool,
    ruleBridge: makeRuleBridge(variables),
    http: async () => ({ status: 200, headers: {}, body: 'x' }),
  });
  try {
    // setContent 之后**不带 mContent** 的 getElements 必须能读到刚设的内容（#108 的核心语义）
    const code =
      `java.setContent(${JSON.stringify(NUXT)}); ` +
      'String(java.getElements("$.data[*].comicList[*]").size())';
    const out = await Promise.resolve(ev(code, { $: '' }));
    assert.equal(String(out), '2', `规则桥必须经 RPC 生效，实际：${String(out)}`);
    assert.ok(st.evals > 0, '必须真的走 worker（兜底正则已撤；若为 0 说明仍在 L1）');
  } finally {
    await destroyPool(pool);
  }
});

test('#108：java.getStringList 经 RPC 返回字符串数组（与 L1 结果一致）', async () => {
  const { pool, st } = countingPool(createWorkerSandboxPool({ size: 1 }));
  const variables = createVariableStore();
  const ev = createHybridJsEvaluator({
    variables,
    pool,
    ruleBridge: makeRuleBridge(variables),
    http: async () => ({ status: 200, headers: {}, body: 'x' }),
  });
  try {
    const code =
      `java.setContent(${JSON.stringify(NUXT)}); ` +
      'JSON.stringify(java.getStringList("$.data[*].comicList[*].title"))';
    const out = await Promise.resolve(ev(code, { $: '' }));
    assert.deepEqual(JSON.parse(String(out)), ['序章 结契之路', '第 1 话']);
    assert.ok(st.evals > 0, '必须走 worker');
  } finally {
    await destroyPool(pool);
  }
});

test('#108：java.getElement 在 worker 里也返回**可迭代的列表**（Legado 语义，不是单个）', async () => {
  const { pool } = countingPool(createWorkerSandboxPool({ size: 1 }));
  const variables = createVariableStore();
  const ev = createHybridJsEvaluator({
    variables,
    pool,
    ruleBridge: makeRuleBridge(variables),
    http: async () => ({ status: 200, headers: {}, body: 'x' }),
  });
  try {
    const code =
      `java.setContent(${JSON.stringify(NUXT)}); ` +
      'var se = java.getElement("$.data[*].comicList[*]"); ' +
      'JSON.stringify({isArr: Array.isArray(se), n: se.length, size: se.size()})';
    const out = await Promise.resolve(ev(code, { $: '' }));
    const r = JSON.parse(String(out)) as { isArr: boolean; n: number; size: number };
    assert.equal(r.isArr, true, 'getElement 返回的必须是数组（脚本 Array.from(...) 依赖）');
    assert.equal(r.n, 2);
    assert.equal(r.size, 2);
  } finally {
    await destroyPool(pool);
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
