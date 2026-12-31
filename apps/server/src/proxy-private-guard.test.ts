/**
 * `#R14-P0-1` **私网/回环目标判定表的回归锁**（纯函数，逐条钉住任务书 §3 的绕过清单）。
 *
 * 两条纪律：
 *  1. 表驱动：每一行 = 一个真实攻击形态（`new URL()` 规范化后的形态，不是我们臆想的字符串）；
 *  2. DNS 复核用**注入的 lookup**，不依赖本机 DNS/网络 —— 任何平台都能跑出同一结果
 *     （`*.localtest.me` 这类「公网域名 ⇒ 127.0.0.1」必须在解析后拦下）。
 *
 * 运行：`pnpm --filter @yuedu/server test`
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  clearPrivateTargetDnsCache,
  crossOriginPrivateTarget,
  isCrossOriginRequest,
  privateHostVerdict,
  proxyTargetVerdict,
} from './proxy-private-guard';

test('#R14-P0-1 私网目标判定表（URL → 是否私网）', () => {
  /** [URL, 期望私网, 说明] —— 前 12 行是任务书点名的绕过形态 */
  const rows: Array<[string, boolean, string]> = [
    ['http://127.0.0.1/cover.jpg', true, '127.0.0.0/8'],
    ['http://127.1/', true, '简写 IPv4（WHATWG 规范化成 127.0.0.1）'],
    ['http://0x7f.0.0.1/', true, '十六进制 IPv4'],
    ['http://2130706433/', true, '十进制整数 IPv4'],
    ['http://0177.0.0.1/', true, '八进制 IPv4'],
    ['http://[::1]/', true, 'IPv6 回环'],
    ['http://[::ffff:127.0.0.1]/', true, 'IPv4-mapped IPv6'],
    ['http://[0:0:0:0:0:ffff:127.0.0.1]/', true, 'IPv4-mapped 完整写法'],
    ['http://localhost/', true, 'localhost'],
    ['http://localhost./', true, 'localhost 尾点（FQDN 绝对形式）'],
    ['http://LOCALHOST/', true, '大小写变体'],
    ['http://127.0.0.1:3000/api/user/snapshot', true, '带端口与路径'],
    ['http://foo.localhost/', true, '*.localhost（RFC 6761）'],
    ['http://router.local/', true, '.local（mDNS）'],
    ['http://10.1.2.3/', true, '10.0.0.0/8'],
    ['http://172.16.0.1/', true, '172.16.0.0/12 下界'],
    ['http://172.31.255.254/', true, '172.16.0.0/12 上界'],
    ['http://172.15.0.1/', false, '172.15 不在 /12 内'],
    ['http://172.32.0.1/', false, '172.32 不在 /12 内'],
    ['http://192.168.0.1/', true, '192.168.0.0/16'],
    ['http://169.254.169.254/latest/meta-data/', true, '云元数据地址（169.254/16）'],
    ['http://100.64.0.1/', true, 'CGNAT 100.64/10 下界'],
    ['http://100.127.255.254/', true, 'CGNAT 100.64/10 上界'],
    ['http://100.128.0.1/', false, 'CGNAT 之外'],
    ['http://0.0.0.0/', true, '0.0.0.0'],
    ['http://[fc00::1]/', true, 'fc00::/7（唯一本地）'],
    ['http://[fd12:3456:789a::1]/', true, 'fc00::/7 的 fd 段'],
    ['http://[fe80::1]/', true, 'fe80::/10（链路本地）'],
    ['http://[fe80::1]/x', true, 'fe80::/10 带路径'],
    ['http://[2001:4860:4860::8888]/', false, '公网 IPv6'],
    ['https://img.example.com/a.jpg', false, '公网域名（放行）'],
    ['https://img.example.com:8443/a.jpg?x=1', false, '公网域名带端口与查询串'],
  ];
  for (const [url, want, why] of rows) {
    const got = proxyTargetVerdict(url);
    assert.equal(got.parseable, true, `${url} 必须能解析`);
    assert.equal(got.private, want, `${url}（${why}）应 private=${want}`);
    if (want) assert.ok(got.reason, `${url} 命中私网时必须给出原因`);
  }
});

test('#R14-P0-1 不可解析 / 非 http(s) 不表态（交给既有 400 分支）', () => {
  for (const raw of ['', '   ', 'ftp://127.0.0.1/x', 'not a url', 'javascript:alert(1)', 'http://']) {
    const v = proxyTargetVerdict(raw);
    assert.equal(v.parseable, false, `${JSON.stringify(raw)} 不该被判成可代理`);
    assert.equal(v.private, false, `${JSON.stringify(raw)} 不该由本判据回 403（由 400 分支处理）`);
  }
});

test('#R14-P0-1 纯主机判定：空主机算私网（保守），公网主机不算', () => {
  assert.equal(privateHostVerdict('').private, true);
  assert.equal(privateHostVerdict('   ').private, true);
  assert.equal(privateHostVerdict('localhost.').private, true);
  assert.equal(privateHostVerdict('example.com').private, false);
  assert.equal(privateHostVerdict('203.0.113.10').private, false, 'TEST-NET-3 不在本判据的私网表里');
});

test('#R14-P0-1 DNS 复核：公网域名解析到私网 ⇒ 跨源拦截（localtest.me 形态）', async () => {
  clearPrivateTargetDnsCache();
  let calls = 0;
  const lookup = async (host: string): Promise<Array<{ address: string }>> => {
    calls += 1;
    assert.equal(host, 'r14.localtest.me');
    return [{ address: '127.0.0.1' }];
  };
  const v = await crossOriginPrivateTarget('http://r14.localtest.me/cover.jpg', undefined, { lookup });
  assert.equal(v.blocked, true, '解析到 127.0.0.1 必须拦');
  assert.match(v.reason, /127\.0\.0\.1/);
  assert.equal(calls, 1);

  // 同 host 第二次走缓存（60s 内不再打 DNS）
  const again = await crossOriginPrivateTarget('http://r14.localtest.me/other.jpg', undefined, { lookup });
  assert.equal(again.blocked, true);
  assert.equal(calls, 1, '同一 host 在 TTL 内只解析一次');
});

test('#R14-P0-1 DNS 复核：解析到公网 ⇒ 放行；解析失败 ⇒ 不替网络层下结论', async () => {
  clearPrivateTargetDnsCache();
  const pub = await crossOriginPrivateTarget('http://img.example.com/a.jpg', undefined, {
    lookup: async () => [{ address: '93.184.216.34' }],
  });
  assert.equal(pub.blocked, false);

  clearPrivateTargetDnsCache();
  const broke = await crossOriginPrivateTarget('http://img.example.com/a.jpg', undefined, {
    lookup: async () => {
      throw new Error('ENOTFOUND');
    },
  });
  assert.equal(broke.blocked, false, 'DNS 失败不该回 403（请求自己会失败成 502）');
});

test('#R14-P0-1 DNS 复核：解析到 IPv6 私网（fe80::/10）同样拦', async () => {
  clearPrivateTargetDnsCache();
  const v = await crossOriginPrivateTarget('http://img.example.com/a.jpg', undefined, {
    lookup: async () => [{ address: 'fe80::1' }],
  });
  assert.equal(v.blocked, true);
});

test('#R14-P0-1 `?dnsIp=` 是实际连接地址：指向私网 ⇒ 拦，且不必打 DNS', async () => {
  clearPrivateTargetDnsCache();
  let calls = 0;
  const lookup = async (): Promise<Array<{ address: string }>> => {
    calls += 1;
    return [{ address: '93.184.216.34' }];
  };
  const v = await crossOriginPrivateTarget('http://img.example.com/a.jpg', '127.0.0.1', { lookup });
  assert.equal(v.blocked, true, 'dnsIp=127.0.0.1 与直接写回环等价');
  assert.match(v.reason, /dnsIp/);
  assert.equal(calls, 0);

  const ok = await crossOriginPrivateTarget('http://img.example.com/a.jpg', '93.184.216.34', { lookup });
  assert.equal(ok.blocked, false, 'dnsIp 是公网地址时不影响放行');
});

test('#R14-P0-1 字符串层已判私网 ⇒ 直接拦，连 DNS 都不发', async () => {
  clearPrivateTargetDnsCache();
  let calls = 0;
  const v = await crossOriginPrivateTarget('http://127.0.0.1:3000/api/user/snapshot', undefined, {
    lookup: async () => {
      calls += 1;
      return [];
    },
  });
  assert.equal(v.blocked, true);
  assert.equal(calls, 0);
});

test('#R14-P0-1 跨源判据只看 Origin 头有没有（含 `null`）', () => {
  assert.equal(isCrossOriginRequest({ origin: 'null' }), true);
  assert.equal(isCrossOriginRequest({ origin: 'https://evil.example' }), true);
  assert.equal(isCrossOriginRequest({ origin: '' }), true, '畸形空值也当跨源（保守）');
  assert.equal(isCrossOriginRequest({}), false, '同源页面 / 服务端自调不带 Origin');
  assert.equal(isCrossOriginRequest({ origin: undefined }), false);
});
