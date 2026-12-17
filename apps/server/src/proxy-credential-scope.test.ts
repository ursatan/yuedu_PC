/**
 * `#R14-P0-2` **源凭据只在同站注入**的回归锁（任务书 §4 的 ①②③④）。
 *
 * 两层：
 *  · **判据层**（纯函数）：键名分类 / 同站放行 / 异站丢弃 / 限流 warn 的格式与频次；
 *  · **路由层**（`createApp()` + `app.inject()`，只连 `127.0.0.1`）：源 A 的站地址就是
 *    本机 collector 时 Cookie 照常注入（①），换成第三方 collector 时 Cookie 被丢、
 *    Referer 仍在（②）。两条都不带 `Origin`，把「私网目标拦截」隔离开，只测凭据作用域。
 *
 * `pan=1`（④）走 `applyPanCookieHeaders`（按平台取，不按 sid）—— 断言它在作用域过滤之后
 * 仍然把网盘 Cookie 写进请求头。
 *
 * 运行：`pnpm --filter @yuedu/server test`
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import {
  createCredentialDropSampler,
  formatCredentialDrop,
  isCredentialHeaderName,
  scopeProxyCredentialHeaders,
} from './proxy-credential-scope';
import { applyPanCookieHeaders } from './routes/proxy/guard';
import { saveTvboxCookies } from './tvbox-cookies';
import type { AppHandle } from './app';

/* ── 判据层 ───────────────────────────────────────────────────────────── */

test('#R14-P0-2 凭据类键的判定：cookie / authorization / token / login 语义（大小写不敏感）', () => {
  for (const k of ['Cookie', 'cookie', 'Authorization', 'X-Token', 'x-login-key', 'LOGIN', 'Set-Cookie']) {
    assert.equal(isCredentialHeaderName(k), true, `${k} 应算凭据类`);
  }
  for (const k of ['Referer', 'User-Agent', 'Accept', 'Accept-Language', 'X-Requested-With']) {
    assert.equal(isCredentialHeaderName(k), false, `${k} 不应算凭据类`);
  }
});

test('#R14-P0-2 同站 ⇒ 原样保留（含 Cookie）；异站 ⇒ 只丢凭据类，Referer/UA 照常', () => {
  const headers = { Cookie: 'SID=secret', 'X-Token': 'tok', Referer: 'https://a.com/list', 'User-Agent': 'A-UA' };
  const lines: string[] = [];

  const same = scopeProxyCredentialHeaders({
    headers, targetUrl: 'https://img.a.com/p.jpg', siteUrl: 'https://a.com/', warn: (l) => lines.push(l),
  });
  assert.equal(same.dropped.length, 0);
  assert.equal(same.headers.Cookie, 'SID=secret', '同站（子域）必须保留 Cookie');

  const cross = scopeProxyCredentialHeaders({
    headers, targetUrl: 'https://cdn.third.test/p.jpg', siteUrl: 'https://a.com/', sid: 'src-a', warn: (l) => lines.push(l),
  });
  assert.deepEqual(cross.dropped.sort(), ['Cookie', 'X-Token']);
  assert.equal(cross.headers.Cookie, undefined, '异站不许带 Cookie');
  assert.equal(cross.headers['X-Token'], undefined, '异站不许带 token 类头');
  assert.equal(cross.headers.Referer, 'https://a.com/list', 'Referer 必须照常（防盗链靠它）');
  assert.equal(cross.headers['User-Agent'], 'A-UA', 'UA 必须照常');
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /^\[proxy-cred\] host=cdn\.third\.test sid=src-a dropped=Cookie,X-Token reason=not-same-site srcSite=a\.com u=https:\/\/cdn\.third\.test\/p\.jpg$/);
});

test('#R14-P0-2 反向子域：a.com 的图在 img.a.com 站下也算同站（镜像语义是对称的）', () => {
  const r = scopeProxyCredentialHeaders({
    headers: { Cookie: 'k=v' }, targetUrl: 'https://a.com/p.jpg', siteUrl: 'https://img.a.com/', warn: () => {},
  });
  assert.deepEqual(r.dropped, [], '互为子域 ⇒ 同站（与 web 侧 sameSite 同一语义）');
});

test('#R14-P0-2 没有凭据类键 ⇒ 不判不打印（源没登录时零噪声）', () => {
  const lines: string[] = [];
  const r = scopeProxyCredentialHeaders({
    headers: { Referer: 'https://a.com/' }, targetUrl: 'https://third.test/x', siteUrl: 'https://a.com/', warn: (l) => lines.push(l),
  });
  assert.deepEqual(r.dropped, []);
  assert.deepEqual(lines, []);
});

test('#R14-P0-2 限流 warn：每 host 每 60s 最多 5 条，超出的丢弃', () => {
  let t = 1_000_000;
  const sampler = createCredentialDropSampler({ now: () => t });
  const input = { host: 'img.third.test', sid: 's', keys: ['Cookie'], siteHost: 'a.com', url: 'https://img.third.test/x' };
  const got = Array.from({ length: 8 }, () => sampler.note(input));
  assert.equal(got.filter(Boolean).length, 5, '窗口内只放 5 条');
  assert.equal(got[0], formatCredentialDrop(input), '第 1 条就是标准格式');
  // 另一个 host 有自己的额度
  assert.ok(sampler.note({ ...input, host: 'other.third.test' }), '按 host 分别计数');
  // 61s 后额度恢复
  t += 61_000;
  assert.ok(sampler.note(input), '窗口滑过之后重新允许');
});

/* ── 路由层（本机 collector，两个 host 角色） ─────────────────────────── */

interface Seen {
  cookie: string;
  referer: string;
  ua: string;
}

let handle: AppHandle;
let dataDir = '';
let siteServer: http.Server;
let thirdServer: http.Server;
let siteOrigin = '';
let thirdOrigin = '';
let siteSid = '';
const seenSite: Seen[] = [];
const seenThird: Seen[] = [];

function collector(store: Seen[]): http.Server {
  return http.createServer((req, res) => {
    store.push({
      cookie: String(req.headers.cookie ?? ''),
      referer: String(req.headers.referer ?? ''),
      ua: String(req.headers['user-agent'] ?? ''),
    });
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('ok');
  });
}

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('没拿到端口');
  return `http://127.0.0.1:${addr.port}`;
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r14-cred-'));
  process.env.YUEDU_DATA_DIR = dataDir;
  process.env.YUEDU_STALL_WATCH = '0';
  process.env.YUEDU_LOG_SINK = '0';
  process.env.YUEDU_BATCH_PROCESS = '0';
  process.env.YUEDU_DOCTOR_PATROL = '0';
  process.env.YUEDU_PATROL = '0';
  const { createApp } = await import('./app');
  handle = createApp();
  await handle.app.ready();

  siteServer = collector(seenSite);
  thirdServer = collector(seenThird);
  siteOrigin = await listen(siteServer);
  thirdOrigin = await listen(thirdServer);

  /**
   * 源 A：站地址 = 本机 collector 的 origin（`http://127.0.0.1:<port>`）。
   * 这样「同站」是**真的同站**（host:port 一致），路由层才能证明「同站保留 Cookie」。
   */
  const res = await handle.app.inject({
    method: 'POST',
    url: '/api/sources',
    payload: {
      bookSourceName: 'R14 凭据源',
      bookSourceUrl: siteOrigin,
      bookSourceType: 0,
      enabled: true,
      header: JSON.stringify({
        Cookie: 'SID=R14-COOKIE',
        'X-Token': 'tok-r14',
        Referer: `${siteOrigin}/list`,
        'User-Agent': 'R14-Source-UA',
      }),
      searchUrl: `${siteOrigin}/search?kw={{key}}`,
      ruleSearch: { bookList: '//div', name: '//a/text()', bookUrl: '//a/@href' },
      ruleBookInfo: {},
      ruleToc: {},
      ruleContent: {},
    },
  });
  const body = res.json() as { id?: string };
  siteSid = String(body.id ?? '');
  assert.ok(siteSid, `源导入失败：${res.statusCode} ${res.body}`);
});

after(async () => {
  await new Promise<void>((r) => siteServer.close(() => r()));
  await new Promise<void>((r) => thirdServer.close(() => r()));
  await handle?.app.close();
  handle?.dispose();
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* Windows 句柄未释放 ⇒ 交系统临时目录清理 */
  }
});

async function proxyGet(u: string, extra = ''): Promise<number> {
  const res = await handle.app.inject({ method: 'GET', url: `/api/proxy?u=${encodeURIComponent(u)}&sid=${encodeURIComponent(siteSid)}${extra}` });
  return res.statusCode;
}

test('#R14-P0-2 ① sid + 同站图（本机源站）⇒ 带 Cookie（现状保持）', async () => {
  const code = await proxyGet(`${siteOrigin}/cover.jpg`);
  assert.equal(code, 200);
  const got = seenSite.at(-1);
  assert.equal(got?.cookie, 'SID=R14-COOKIE', '同站必须带源 Cookie');
  assert.equal(got?.referer, `${siteOrigin}/list`, '源 header 的 Referer 照常');
});

test('#R14-P0-2 ② sid + 第三方 host ⇒ 不带 Cookie / X-Token，但仍带 Referer 与 UA', async () => {
  const code = await proxyGet(`${thirdOrigin}/x.jpg`);
  assert.equal(code, 200, '丢凭据不改请求成败，只是不带凭据');
  const got = seenThird.at(-1);
  assert.equal(got?.cookie, '', '异站绝不许带源 Cookie');
  assert.equal(got?.referer, `${siteOrigin}/list`, 'Referer 必须照常（防盗链）');
  assert.equal(got?.ua, 'R14-Source-UA', '源自定义 UA 照常');
});

test('#R14-P0-2 ④ pan=1 分支不受影响：作用域过滤之后仍注入网盘 Cookie', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r14-pan-'));
  try {
    fs.writeFileSync(path.join(dir, 'tvbox-cookies.json'), JSON.stringify({
      global: '', bySite: {}, byPan: { quark: 'QUARK-PAN-COOKIE' },
    }));
    // 作用域过滤：这里没有凭据键（源没登录），结果原样
    const scoped = scopeProxyCredentialHeaders({
      headers: { Referer: 'https://a.com/' },
      targetUrl: 'https://dl-c-zb-u.drive.quark.cn/x.mkv',
      siteUrl: 'https://a.com/',
      warn: () => {},
    });
    const headers: Record<string, string> = { ...scoped.headers };
    applyPanCookieHeaders(headers, 'https://dl-c-zb-u.drive.quark.cn/x.mkv', dir);
    assert.equal(headers.Cookie, 'QUARK-PAN-COOKIE', 'pan=1 的网盘 Cookie 由平台决定，不受 sid 作用域影响');
    assert.ok(headers.Referer, '网盘 CDN 的兜底 Referer 照常');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('#R14-P0-2 存档位：saveTvboxCookies 写出的文件可被 applyPanCookieHeaders 读回', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r14-pan2-'));
  try {
    saveTvboxCookies(dir, { global: '', bySite: {}, byPan: { baidu: 'BD-PAN' } });
    const headers: Record<string, string> = {};
    // `d.pcs.baidu.com` 是 pan-cdn 认的「媒体 CDN 主机形态」（`pan.baidu.com` 是网页，不认）
    applyPanCookieHeaders(headers, 'https://d.pcs.baidu.com/file/x.mkv', dir);
    assert.equal(headers.Cookie, 'BD-PAN');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
