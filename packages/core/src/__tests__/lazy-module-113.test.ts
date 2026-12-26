/**
 * R113（F-21 二期）：`jsdom` / `opencc-js` 的**惰性装载**（`lazy-require.ts`）。
 *
 * 锁三件事：
 *  ① 两种运行形态都能真装上 —— 桌面 bundle 走 esbuild 的静态解析，dev/测试（tsx ESM）里
 *     `typeof require === 'undefined'`，只能退回 `createRequire(import.meta.url)`；
 *  ② 惰性装载之后 `parseHtml` 仍然可用，预热函数给出可解释的耗时；
 *  ③ 静态锁：`dom/index.ts` 不许再值导入 `jsdom`、`opencc` 不许退回裸 `require`——
 *     这两条任何一条破了，启动就又把 7.31 MB / 2.16 MB 编译回来（R110 已吃过一次）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lazyModule } from '../lazy-require';
import { parseHtml, prewarmDomModule } from '../dom/index';
import { createJsEvaluator } from '../selector/js';
import { createVariableStore } from '../store';

const here = path.dirname(fileURLToPath(import.meta.url));

test('lazyModule：ESM 作用域里没有 require，也要真装上（退回 createRequire）', () => {
  // js-beautify 是纯 CJS 小包，用它验证装载路径本身（不用 jsdom：那是 7 MB 的活）
  const get = lazyModule<Record<string, unknown>>(() => require('js-beautify') as Record<string, unknown>, 'js-beautify');
  const mod = get();
  assert.ok(mod, '装不上 ⇒ createRequire 那条兜底断了（R110 的裸 require 就是死在这）');
  assert.equal(typeof mod['js'], 'function');
});

test('lazyModule：同一个取用函数只装载一次（重复调用拿到同一份）', () => {
  let calls = 0;
  const get = lazyModule(() => {
    calls += 1;
    return { v: 1 };
  }, 'js-beautify');
  const a = get();
  const b = get();
  assert.equal(calls, 1);
  assert.equal(a, b);
});

test('java.t2s 在 dev（tsx ESM）下真的转换 —— R110 的裸 require 在这里是静默降级', () => {
  const ev = createJsEvaluator({ variables: createVariableStore() });
  assert.equal(ev('java.t2s("記憶體")', {}), '记忆体');
  assert.equal(ev('java.s2t("记忆体")', {}), '記憶體');
});

test('懒装载之后 parseHtml 仍然可用，prewarmDomModule 返回可解释的耗时', () => {
  const ms = prewarmDomModule();
  assert.ok(ms >= 0, `预热返回 ${ms}，说明 jsdom 装不上`);
  const h = parseHtml('<div id="a"><p>正文</p></div>');
  assert.equal(h.document.querySelector('#a')?.tagName, 'DIV');
  assert.equal(h.document.querySelector('#a p')?.textContent, '正文');
});

test('静态锁：dom/index.ts 只留 `import type` 的 jsdom，opencc 必须经 lazyModule', () => {
  const domSrc = fs.readFileSync(path.join(here, '../dom/index.ts'), 'utf8');
  assert.ok(
    !/^import\s*\{[^}]*\}\s*from\s*'jsdom'/m.test(domSrc),
    "dom/index.ts 不许值导入 jsdom（启动会把 7.31 MB 编译回来，F-21 就白做了）",
  );
  assert.match(domSrc, /^import type \{[^}]*\} from 'jsdom'/m, '类型导入必须保留，否则丢掉构造器类型');

  const jsSrc = fs.readFileSync(path.join(here, '../selector/js.ts'), 'utf8');
  assert.match(
    jsSrc,
    /lazyModule<Record<string, any>>\(\(\) => require\('opencc-js'\)/,
    'opencc 必须经 lazyModule 装载（裸 require 在 tsx ESM 下取不到，且不会报错）',
  );
  assert.ok(!/let openccTried/.test(jsSrc), 'R110 的手写一次性标志已被 lazyModule 取代');
});
