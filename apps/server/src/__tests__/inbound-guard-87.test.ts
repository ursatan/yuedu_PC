/**
 * R87 `P1-2` 入站来源校验（方案 B）的回归锁。
 *
 * 评审：`docs/ref/R86-auth-review.md`。两道闸：
 *  ① **Host 闸**（所有方法）：`Host` 主机名必须是回环 ⇒ 防 DNS rebinding（它让请求**不带 Origin**）；
 *  ② **同源闸**（POST/PUT/PATCH/DELETE）：带非回环 `Origin` ⇒ 403 ⇒ 防简单 POST（不触发预检）。
 *
 * 四组断言：
 *  ① 纯函数：`hostnameOf` 的端口/IPv6 剥离、两道闸的判据与优先级、5 条例外（E1/E4/E5）；
 *  ② 真 app：`Host: evil.example` 打 GET 也 403（rebinding 的「读」方向）；
 *  ③ 真 app：跨源 `Origin` 打 3 个不同簇的状态变更端点 ⇒ 403 `CROSS_ORIGIN_FORBIDDEN`；
 *  ④ 真 app：无 `Origin`（桌面/curl）与 `Origin: null` + `/api/proxy`（#375）不许误伤。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  hostnameOf,
  inboundVerdict,
  resetInboundWarnThrottle,
  warnInboundReject,
} from '../inbound-guard';
import { startServerApp } from './helpers/ctx';

const OK_HOST = '127.0.0.1:3000';

test('#R87 ① hostnameOf：剥端口 / 保留 IPv6 方括号 / 空值与非法值', () => {
  assert.equal(hostnameOf('127.0.0.1:3000'), '127.0.0.1');
  assert.equal(hostnameOf('localhost:80'), 'localhost');
  assert.equal(hostnameOf('127.0.0.1'), '127.0.0.1');
  assert.equal(hostnameOf('[::1]:3000'), '[::1]', 'IPv6 字面量按 URL 口径带方括号');
  assert.equal(hostnameOf('EVIL.example:3000'), 'evil.example', '统一小写');
  assert.equal(hostnameOf(''), '');
  assert.equal(hostnameOf(undefined), '');
});

test('#R87 ① 两道闸的判据与优先级', () => {
  // Host 闸优先：Host 不合法时，无论方法与 Origin 都拒
  assert.deepEqual(inboundVerdict({ method: 'GET', url: '/api/user/snapshot', host: 'evil.example:3000' }), {
    ok: false,
    error: 'HOST_NOT_ALLOWED',
    message: '该服务只接受 127.0.0.1 / localhost 访问',
  });
  assert.equal(
    inboundVerdict({ method: 'POST', url: '/api/system/flush', host: 'evil.example', origin: 'http://127.0.0.1:3000' }).ok,
    false,
    'Host 不合法时 Origin 再干净也不放行',
  );

  // GET 只受 Host 闸约束：跨源读取由 CORS 管，这里不拒
  assert.equal(inboundVerdict({ method: 'GET', url: '/api/user/snapshot', host: OK_HOST, origin: 'http://evil.example' }).ok, true);

  // 状态变更：无 Origin 放行（E4）、跨源拒、null 拒、回环放行、dev 白名单放行
  assert.equal(inboundVerdict({ method: 'POST', url: '/api/system/flush', host: OK_HOST }).ok, true);
  assert.equal(inboundVerdict({ method: 'POST', url: '/api/system/flush', host: OK_HOST, origin: 'http://evil.example' }).ok, false);
  assert.equal(inboundVerdict({ method: 'POST', url: '/api/system/flush', host: OK_HOST, origin: 'null' }).ok, false);
  assert.equal(inboundVerdict({ method: 'POST', url: '/api/system/flush', host: OK_HOST, origin: 'http://127.0.0.1:3001' }).ok, true);
  assert.equal(inboundVerdict({ method: 'POST', url: '/api/system/flush', host: OK_HOST, origin: 'http://localhost:5173' }).ok, true);
  assert.equal(inboundVerdict({ method: 'POST', url: '/api/system/flush', host: OK_HOST, origin: 'http://127.0.0.1:5173' }).ok, true);
  assert.equal(inboundVerdict({ method: 'POST', url: '/api/system/flush', host: OK_HOST, origin: '不是URL' }).ok, false);

  // E1：`/api/proxy` 的 `Origin: null` 必须放行（#326/#375），子路径同判
  assert.equal(inboundVerdict({ method: 'POST', url: '/api/proxy?u=http%3A%2F%2Fa.test', host: OK_HOST, origin: 'null' }).ok, true);
  assert.equal(inboundVerdict({ method: 'GET', url: '/api/proxy', host: OK_HOST, origin: 'null' }).ok, true);
  assert.equal(
    inboundVerdict({ method: 'POST', url: '/api/proxy-extra', host: OK_HOST, origin: 'null' }).ok,
    false,
    '前缀必须按路径段匹配，不能把 /api/proxy-extra 也放进来',
  );

  // 回退开关：整体失效（不做半开）
  assert.equal(inboundVerdict({ method: 'POST', url: '/api/system/flush', host: 'evil.example', origin: 'http://evil.example', enabled: false }).ok, true);
});

test('#R87 ① 拒绝日志按「错误+host+origin」60s 节流', () => {
  resetInboundWarnThrottle();
  const v = { ok: false as const, error: 'CROSS_ORIGIN_FORBIDDEN' as const, message: 'x' };
  const input = { method: 'POST', url: '/api/system/flush', host: OK_HOST, origin: 'http://evil.example' };
  const first = warnInboundReject(v, input, 1_000);
  const second = warnInboundReject(v, input, 2_000);
  const later = warnInboundReject(v, input, 62_000);
  assert.equal([first, second, later].join(','), 'true,false,true', '同一来源 60s 内只记一条');
  resetInboundWarnThrottle();
});

test('#R87 ②③④ 真 app：Host 闸 / 跨源写闸 / 例外（含 /api/proxy 的 Origin:null）', async () => {
  const h = await startServerApp();
  try {
    // ② rebinding 的「读」方向：GET + 攻击者 Host ⇒ 403
    const rebind = await h.app.inject({ method: 'GET', url: '/api/user/snapshot', headers: { host: 'evil.example:3000' } });
    assert.equal(rebind.statusCode, 403);
    assert.equal((JSON.parse(rebind.body) as { error?: string }).error, 'HOST_NOT_ALLOWED');

    // ③ 三个不同簇的状态变更端点：跨源一律 403（且都在 handler 之前被拦）
    for (const [method, url] of [
      ['POST', '/api/system/flush'],
      ['POST', '/api/user/read-time'],
      ['PUT', '/api/tts/config'],
    ] as const) {
      const r = await h.app.inject({ method, url, headers: { origin: 'http://evil.example' } });
      assert.equal(r.statusCode, 403, `${method} ${url} 必须 403`);
      assert.equal((JSON.parse(r.body) as { error?: string }).error, 'CROSS_ORIGIN_FORBIDDEN');
    }

    // ④ 无 Origin（桌面主进程 / 本机 curl）不许误伤
    const noOrigin = await h.app.inject({ method: 'POST', url: '/api/user/read-time' });
    assert.notEqual(noOrigin.statusCode, 403, '无 Origin 的调用不该被入站闸拒');

    // ④ `/api/proxy` 的预检特例（#375）仍 204，且不受同源闸影响
    const pre = await h.app.inject({
      method: 'OPTIONS',
      url: '/api/proxy?u=http%3A%2F%2Fa.test',
      headers: { origin: 'null', 'access-control-request-headers': 'x-requested-with' },
    });
    assert.equal(pre.statusCode, 204, 'OPTIONS 预检仍 204');
    assert.equal(pre.headers['access-control-allow-origin'], 'null', 'ACAO 回显 null（#326 特例）');

    // 桌面形态：默认 Host（inject 的 localhost:80）+ 无 Origin ⇒ 正常 200
    const identity = await h.app.inject({ method: 'GET', url: '/api/system/identity' });
    assert.equal(identity.statusCode, 200, '桌面/本机调用必须照旧可用');
  } finally {
    await h.stop();
  }
});
