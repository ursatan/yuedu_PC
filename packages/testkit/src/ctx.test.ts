import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createEngineCtx } from './ctx.ts';
import { withTempDir, makeTempScript } from './temp.ts';
import { fakeHttp } from './fake-http.ts';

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
