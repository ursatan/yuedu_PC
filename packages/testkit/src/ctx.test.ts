import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createEngineCtx } from './ctx';
import { withTempDir, makeTempScript } from './temp';
import { fakeHttp } from './fake-http';

describe('testkit · createEngineCtx', () => {
  it('默认值：不发真请求、不跑脚本、storage 未命中给 null', async () => {
    const ctx = createEngineCtx();
    await assert.rejects(() => ctx.http.request('https://x.test'), /未注入 http/);
    await assert.rejects(() => ctx.sandbox.eval({ code: '1+1' }) as Promise<unknown>, /未注入 sandbox/);
    assert.deepEqual(ctx.trace.tail(0), []);
    assert.equal(await ctx.storage.get('nope'), null);
    assert.equal(ctx.sourceId, 'src-1');
  });

  it('overrides：http / sourceId / storage 初值可覆盖', async () => {
    const http = fakeHttp([{ match: 'ok', body: 'hi' }]);
    const ctx = createEngineCtx({ sourceId: 'src-9', http, storage: { k: 'v' } });
    assert.equal(ctx.sourceId, 'src-9');
    assert.equal(await ctx.storage.get('k'), 'v');
    const res = await ctx.http.request('https://x.test/ok');
    assert.equal((res as { body: string }).body, 'hi');
    assert.equal((http.seen ?? []).length, 1);
  });
});

describe('testkit · 契约完整替身（R44）', () => {
  it('trace 有 push/begin/tail/all —— 引擎内部那三处调用不会 TypeError', () => {
    const ctx = createEngineCtx();
    const timer = ctx.trace.begin('parse', 'rule-x', { a: 1 });
    timer.end('out');
    ctx.trace.push({ stage: 'parse', msg: 'hello' });
    const tail = ctx.trace.tail(1);
    assert.equal(tail.length, 1);
    assert.equal(tail[0]?.msg, 'hello');
    assert.equal(ctx.trace.all().length, 2);
    assert.deepEqual(ctx.trace.tail(0), []);
  });

  it('trace 单值超 2000 字符被截断（与 core/trace 同口径）', () => {
    const ctx = createEngineCtx();
    ctx.trace.push({ stage: 'parse', output: 'x'.repeat(2100) });
    const out = ctx.trace.tail(1)[0]?.output as string;
    assert.ok(out.endsWith('…(截断 2100 字符)'));
    assert.equal(out.indexOf('…'), 2000);
  });

  it('variables 是完整 VariableStore：has/dump/load 都在', () => {
    const ctx = createEngineCtx({ variables: [['k', 1]] });
    assert.equal(ctx.variables.get('k'), 1);
    assert.equal(ctx.variables.has('k'), true);
    ctx.variables.set('j', 2);
    assert.deepEqual(ctx.variables.dump(), { k: 1, j: 2 });
    ctx.variables.load({ m: 3 });
    assert.equal(ctx.variables.has('m'), true);
    ctx.variables.delete('k');
    assert.equal(ctx.variables.has('k'), false);
  });

  it('cookies 不传时字段不存在（与 hub 未挂 cookie 的分支一致）', () => {
    assert.equal('cookies' in createEngineCtx(), false);
    const jar: Record<string, string> = {};
    const ctx = createEngineCtx({
      cookies: {
        get: (k) => jar[k] ?? '',
        set: (k, v) => void (jar[k] = v),
        header: () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '),
      },
    });
    ctx.cookies?.set('a', '1');
    assert.equal(ctx.cookies?.header(), 'a=1');
  });
});

describe('testkit · fakeHttp', () => {
  it('未命中路由返回 404 且不抛错，并记录 URL', async () => {
    const http = fakeHttp([{ match: /a\.test/ }]);
    const miss = await http.request('https://b.test/x');
    assert.equal((miss as { status: number }).status, 404);
    assert.deepEqual(http.seen, ['https://b.test/x']);
  });
});

describe('testkit · withTempDir', () => {
  it('跑完删目录（含抛错路径），并可写临时脚本', () => {
    let dirSeen = '';
    assert.throws(() =>
      withTempDir('yuedu-testkit-', (dir) => {
        dirSeen = dir;
        const entry = makeTempScript(dir, 'child.mjs', 'console.log(1)');
        assert.ok(existsSync(entry));
        throw new Error('boom');
      }),
    );
    assert.equal(existsSync(dirSeen), false);
  });
});
