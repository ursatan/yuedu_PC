import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { JsSandboxPool } from '@yuedu/core';

import { bundleCatvodModules, collectImports, type CatvodModuleInput } from './esm';
import { runCatvod } from './run';

function mods(entries: Record<string, string>, deps?: Record<string, Record<string, string>>): Map<string, CatvodModuleInput> {
  const out = new Map<string, CatvodModuleInput>();
  for (const [id, text] of Object.entries(entries)) out.set(id, { text, ...(deps?.[id] ? { deps: deps[id] } : {}) });
  return out;
}

/** 在 Node 里直接执行生成的脚本（只给不依赖沙箱特性的用例） */
function fakeSandbox(calls: Array<{ url: string; options?: unknown }> = []): JsSandboxPool {
  const java = {
    ajax(url: string) {
      calls.push({ url });
      const s = new String('<html>ok</html>');
      return Object.assign(s, {
        body: () => String(s),
        code: () => 200,
        raw: () => ({ headersObj: () => ({}) }),
      });
    },
    post(url: string, body: string) {
      calls.push({ url, options: body });
      const s = new String('{"ok":true}');
      return Object.assign(s, {
        body: () => String(s),
        code: () => 200,
        raw: () => ({ headersObj: () => ({}) }),
      });
    },
  };
  return {
    async eval<T>(opts: { code: string }): Promise<T> {
      const fn = new Function('java', `return (${opts.code})`) as (java: unknown) => Promise<T>;
      return fn(java);
    },
  };
}

test('collectImports：识别具名 / 默认 / 副作用导入，不误吃字符串里的 import', () => {
  const text = `
    import { load, _ } from './lib/cat.js';
    import Default from "./def.js";
    import * as NS from 'https://x/ns.js';
    import './side.js';
    var s = "import not-a-statement from 'x'";
    export function __jsEvalReturn(){ return {}; }
  `;
  const got = collectImports(text).map((x) => `${x.spec}|${x.clause}`);
  assert.deepEqual(got, [
    './lib/cat.js|{ load, _ }',
    './def.js|Default',
    'https://x/ns.js|* as NS',
    './side.js|',
  ]);
});

test('bundle：具名导入 + 多形式导出（含 export{} 重命名）可执行', () => {
  const modules = mods(
    {
      entry: `
        import { a, b as bb } from './dep.js';
        export function __jsEvalReturn(){ return { sum: a + bb }; }
        export const flag = 1;
      `,
      dep: `var a = 2; var b = 3; export { a, b as b };`,
    },
    { entry: { './dep.js': 'dep' } },
  );
  const b = bundleCatvodModules('entry', modules);
  const fn = new Function(`${b.code}\nreturn ${b.entryVar};`) as () => Record<string, unknown>;
  const out = fn();
  assert.equal(out['flag'], 1);
  const spider = (out['__jsEvalReturn'] as () => { sum: number })();
  assert.equal(spider.sum, 5);
});

test('bundle：export default 对象 + default 函数两种形态', () => {
  const objMod = mods({ entry: `export default { home: function(){ return '{"list":[]}'; } };` });
  const b1 = bundleCatvodModules('entry', objMod);
  const fn1 = new Function(`${b1.code}\nreturn ${b1.entryVar};`) as () => Record<string, unknown>;
  assert.equal(typeof (fn1().default as Record<string, unknown>)['home'], 'function');

  const fnMod = mods({ entry: `export default function home(){ return 'ok'; }` });
  const b2 = bundleCatvodModules('entry', fnMod);
  const fn2 = new Function(`${b2.code}\nreturn ${b2.entryVar};`) as () => Record<string, unknown>;
  assert.equal((fn2().default as () => string)(), 'ok');
});

test('bundle：真实 mini-cat 的 `export{a as B,…}` 压缩写法', () => {
  const modules = mods({
    entry: `var x=1,y=2;export{x as Crypto,y as _,x as load};`,
  });
  const b = bundleCatvodModules('entry', modules);
  const fn = new Function(`${b.code}\nreturn ${b.entryVar};`) as () => Record<string, unknown>;
  const out = fn();
  assert.deepEqual(out, { Crypto: 1, _: 2, load: 1 });
});

test('bundle：无空格压缩写法 `import{a}from"./x"` + `export default{…}`（alist.min.js）', () => {
  const modules = mods(
    {
      entry: `import{helper as h}from"./dep.js";export default{home:function(){return h()},value:1};`,
      dep: `export function helper(){return '压缩也认'}`,
    },
    { entry: { './dep.js': 'dep' } },
  );
  const b = bundleCatvodModules('entry', modules);
  const fn = new Function(`${b.code}\nreturn ${b.entryVar};`) as () => Record<string, unknown>;
  const def = fn().default as { home: () => string; value: number };
  assert.equal(def.home(), '压缩也认');
  assert.equal(def.value, 1);
});

test('runCatvod：home 合并 home + homeVod，并给 init 传 skey/stype', async () => {
  const modules = mods({
    entry: `
      var seen = '';
      var spider = {
        init: function(cfg){ seen = cfg.skey + '|' + cfg.stype; },
        home: function(){ return JSON.stringify({ class: [{ type_id: '1', type_name: '电影' }], seen: seen }); },
        homeVod: function(){ return JSON.stringify({ list: [{ vod_id: 'v1', vod_name: '片' }] }); },
      };
      export function __jsEvalReturn(){ return spider; }
    `,
  });
  const raw = await runCatvod({
    sandbox: fakeSandbox(),
    site: { key: 'site-a', name: '甲', type: 3 },
    action: 'home',
    entryId: 'entry',
    modules,
    filter: true,
  });
  const j = JSON.parse(raw);
  assert.equal(j.seen, 'site-a|3');
  assert.equal(j.class[0].type_name, '电影');
  assert.equal(j.list[0].vod_id, 'v1');
});

test('runCatvod：hiker req 走 java.ajax（同步）并按 hiker 形状返回 content', async () => {
  const calls: Array<{ url: string; options?: unknown }> = [];
  const modules = mods({
    entry: `
      var spider = {
        homeVod: function(){ var r = req('https://example.test/list'); return JSON.stringify({ list: [{ vod_id: r.content }] }); }
      };
      export default spider;
    `,
  });
  const raw = await runCatvod({
    sandbox: fakeSandbox(calls),
    site: { key: 'k', type: 3 },
    action: 'home',
    entryId: 'entry',
    modules,
  });
  assert.equal(calls[0]?.url, 'https://example.test/list');
  assert.equal(JSON.parse(raw).list[0].vod_id, '<html>ok</html>');
});

/**
 * `#913` 回归锁：GET 的 UA/Referer 必须**真的带到请求上**。
 *
 * 旧实现只有 POST 把 headers 交给 `java.post`，GET 直接 `java.ajax(url)` ⇒ 头的整份丢掉。
 * 实测（ikanbot）：详情页与接口都依赖 UA/Referer，丢了就被 Cloudflare 挡成 403。
 * `java.ajax` 只收 URL，所以走 Legado UrlOption 尾巴 `,{"headers":{…}}`。
 */
test('runCatvod：hiker req 的 GET 也会把 headers 带出去（UrlOption 尾巴）', async () => {
  const calls: Array<{ url: string; options?: unknown }> = [];
  const modules = mods({
    entry: `
      var spider = {
        homeVod: function(){
          var r = req('https://example.test/api', { method: 'get', headers: { 'User-Agent': 'UA-1', Referer: 'https://ref/' } });
          return JSON.stringify({ list: [{ vod_id: r.content }] });
        }
      };
      export default spider;
    `,
  });
  await runCatvod({
    sandbox: fakeSandbox(calls),
    site: { key: 'k', type: 3 },
    action: 'home',
    entryId: 'entry',
    modules,
  });
  const seen = String(calls[0]?.url ?? '');
  assert.match(seen, /^https:\/\/example\.test\/api,\{"headers":\{/);
  const opt = JSON.parse(seen.slice(seen.indexOf(',{') + 1)) as { headers: Record<string, string> };
  assert.equal(opt.headers['User-Agent'], 'UA-1');
  assert.equal(opt.headers['Referer'], 'https://ref/');
});

test('runCatvod：GET 无 headers 时不拼接 URL 选项（保持原样）', async () => {
  const calls: Array<{ url: string; options?: unknown }> = [];
  const modules = mods({
    entry: `export default { homeVod: function(){ req('https://example.test/plain'); return '{}'; } };`,
  });
  await runCatvod({
    sandbox: fakeSandbox(calls),
    site: { key: 'k', type: 3 },
    action: 'home',
    entryId: 'entry',
    modules,
  });
  assert.equal(calls[0]?.url, 'https://example.test/plain');
});

test('runCatvod：category/details/search/play 参数映射', async () => {
  const modules = mods({
    entry: `
      var spider = {
        category: function(tid, pg, filter, extend){ return JSON.stringify({ tid: tid, pg: pg, filter: filter, extend: extend }); },
        detail: function(id){ return JSON.stringify({ id: id }); },
        search: function(wd, quick, pg){ return JSON.stringify({ wd: wd, quick: quick, pg: pg }); },
        play: function(flag, url, flags){ return JSON.stringify({ flag: flag, url: url, flags: flags }); },
      };
      export default spider;
    `,
  });
  const base = { sandbox: fakeSandbox(), site: { key: 'k', type: 3 }, entryId: 'entry', modules } as const;

  const cat = JSON.parse(await runCatvod({ ...base, action: 'category', tid: '9', page: 2, filter: true, extend: { year: '2024' } }));
  assert.deepEqual(cat, { tid: '9', pg: 2, filter: true, extend: { year: '2024' } });

  assert.deepEqual(JSON.parse(await runCatvod({ ...base, action: 'detail', id: 'abc' })), { id: 'abc' });
  assert.deepEqual(JSON.parse(await runCatvod({ ...base, action: 'search', keyword: '片名', page: 3 })), { wd: '片名', quick: false, pg: 3 });
  assert.deepEqual(
    JSON.parse(await runCatvod({ ...base, action: 'play', flag: '线1', url: 'u1' })),
    { flag: '线1', url: 'u1', flags: [] },
  );
});

test('buildCatvodCallCode：缺方法时抛出可读错误', async () => {
  const modules = mods({ entry: `export default {};` });
  await assert.rejects(
    runCatvod({ sandbox: fakeSandbox(), site: { key: 'k', type: 3 }, action: 'play', entryId: 'entry', modules }),
    /没有 play 方法/,
  );
});
