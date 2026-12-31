/**
 * `#R35` Task 3：三个破坏性端点的**来源校验**（P1-04）。
 *
 * 缺陷现场：全局 CORS hook 只设响应头、不拒请求 ⇒ 本机任意网页用 `text/plain` 简单 POST
 * （不触发预检）就能 `POST /api/system/shutdown` 把服务停掉。
 *
 * 三条断言（任务书 §3 判据）：
 *  ① 带 `Origin: http://evil.example` ⇒ **403**，且服务仍在（这里用 inject，不真退进程）；
 *  ② 无 `Origin`（桌面主进程 / 本机 curl）⇒ 仍按原行为工作（用 `/api/system/flush` 验，不停服务）；
 *  ③ 同源 `Origin`（= 本机 `Host`）⇒ 放行（桌面端 `http://127.0.0.1:<port>` 加载页走这条）。
 *
 * `/shutdown`、`/restart` 只用「evil Origin」探 403：无 Origin 的真调用会退出/拉起进程，
 * 在本机的验证留给报告里的临时端口 curl（3000 端口一次都不碰）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';

import { crossOriginBlocked, registerOpsRoutes } from '../routes/system/ops';

const deps = {
  dataDir: '/tmp/r35-ops',
  port: 3999,
  sourceDbFile: '/tmp/r35-ops/yuedu.db',
  kvStore: { flush: async () => {}, stats: () => ({ pending: 0 }) } as never,
  batchRunner: { stop: async () => {} } as never,
  crashLogDir: '/tmp/r35-ops',
  clearPidFile: () => {},
};

function makeApp() {
  const app = Fastify({ logger: false });
  registerOpsRoutes(app, deps);
  return app;
}

const EVIL = { origin: 'http://evil.example' };

test('#R35 crossOriginBlocked：无 Origin / 同源放行，跨源与 null 拒绝', () => {
  assert.equal(crossOriginBlocked({ headers: {} } as never), false, '无 Origin = 本机调用');
  assert.equal(
    crossOriginBlocked({ headers: { origin: 'http://127.0.0.1:3000', host: '127.0.0.1:3000' } } as never),
    false,
    '同源（桌面端加载页）放行',
  );
  assert.equal(
    crossOriginBlocked({ headers: { origin: 'http://evil.example', host: '127.0.0.1:3000' } } as never),
    true,
    '跨源拒绝',
  );
  assert.equal(crossOriginBlocked({ headers: { origin: 'null', host: '127.0.0.1:3000' } } as never), true, '不透明 origin 拒绝');
});

test('#R35 三个破坏性端点：evil Origin ⇒ 403 且服务仍在', async () => {
  const app = makeApp();
  try {
    for (const url of ['/api/system/shutdown', '/api/system/restart', '/api/system/flush']) {
      const r = await app.inject({ method: 'POST', url, headers: EVIL });
      assert.equal(r.statusCode, 403, `${url} 必须 403`);
      assert.equal((JSON.parse(r.body) as { error?: string }).error, 'CROSS_ORIGIN_FORBIDDEN');
    }
    // 三条都 403 之后进程还活着（inject 没有 process.exit 的机会，这里再确认新请求仍能响应）
    const alive = await app.inject({ method: 'GET', url: '/api/system/identity' });
    assert.equal(alive.statusCode, 200, '服务必须仍在');
  } finally {
    await app.close();
  }
});

test('#R35 flush：无 Origin 照旧 200；同源 Origin 也 200（只拒跨源）', async () => {
  const app = makeApp();
  try {
    const noOrigin = await app.inject({ method: 'POST', url: '/api/system/flush' });
    assert.equal(noOrigin.statusCode, 200, '本机/桌面调用不许误伤');
    assert.equal((JSON.parse(noOrigin.body) as { ok?: boolean }).ok, true);

    const same = await app.inject({
      method: 'POST',
      url: '/api/system/flush',
      headers: { origin: 'http://127.0.0.1:3999', host: '127.0.0.1:3999' },
    });
    assert.equal(same.statusCode, 200, '同源不许误伤');
  } finally {
    await app.close();
  }
});
