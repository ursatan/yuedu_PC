#!/usr/bin/env node
/**
 * 运行期首屏度量：弱网 LCP（R34 / B0 脚本落库）
 *
 * 为什么走 CDP：仓库硬约束零新依赖，不引 Lighthouse / Playwright / web-vitals。
 * 手法同 `apps/server/src/browser-session.ts`：headless Chrome + Node 22 内置 WebSocket，
 * 用 `Network.emulateNetworkConditions` 限速、`PerformanceObserver` 取 LCP。
 *
 * 口径（写死，不在命令行开新口径）：
 *   · 网络：RTT 150 ms / 下行 400 kbps / 上行 400 kbps（≈ 慢速 3G），关缓存；
 *   · 视口：1440×900、DPR 1；`prefers-reduced-motion: reduce`（避免动效拉长 LCP）；
 *   · LCP 取 `largest-contentful-paint` 最后一条的 startTime；页面 load 后再等 2 s 收敛；
 *   · 多次运行取**中位数**（`--runs`，默认 3）。
 *
 * 目标不可达（服务没起）⇒ SKIP exit 0 —— CI 里这一步不是硬门（R34 只落库）。
 * 找不到浏览器 ⇒ 同样 SKIP exit 0；`--strict` 时 exit 3。
 *
 * 用法：
 *   node apps/web/scripts/measure-firstscreen.mjs --url http://127.0.0.1:3000
 *   node apps/web/scripts/measure-firstscreen.mjs --json --runs 5
 */
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { attachPage, disposeChrome, launchChrome } from './lib/cdp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const val = (name, def) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};

const BASE = val('--url', 'http://127.0.0.1:3000').replace(/\/$/, '');
const ROUTE = val('--route', '/');
const RUNS = Math.max(1, Number(val('--runs', '3')));
const STRICT = flag('--strict');
const JSON_OUT = flag('--json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LCP_OBSERVER = `
window.__lcp = [];
try {
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) window.__lcp.push({ t: e.startTime, size: e.size, url: e.url || '' });
  }).observe({ type: 'largest-contentful-paint', buffered: true });
} catch (e) { window.__lcpError = String(e); }
`;

async function reachable(url) {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 2000);
    const r = await fetch(url, { signal: ctl.signal });
    clearTimeout(t);
    return r.status < 500;
  } catch {
    return false;
  }
}

const skip = (reason) => {
  const out = { tool: 'measure-firstscreen', skipped: true, reason, url: BASE };
  if (JSON_OUT) process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
  else console.log(`[skip] ${reason}`);
  return STRICT ? 3 : 0;
};

async function main() {
  if (!(await reachable(BASE))) return skip(`目标不可达：${BASE}（先起服务再跑）`);
  let client;
  try {
    client = await launchChrome({ chrome: val('--chrome'), width: 1440, height: 900 });
  } catch (e) {
    if (e.code === 'NO_CHROME') return skip(e.message);
    throw e;
  }

  const runs = [];
  try {
    const { sessionId } = await attachPage(client);
    await client.send('Page.enable', {}, sessionId);
    await client.send('Runtime.enable', {}, sessionId);
    await client.send('Network.enable', {}, sessionId);
    await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
    await client.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, sessionId);
    await client.send('Network.setCacheDisabled', { cacheDisabled: true }, sessionId);
    await client.send(
      'Network.emulateNetworkConditions',
      { offline: false, latency: 150, downloadThroughput: Math.round((400 * 1024) / 8), uploadThroughput: Math.round((400 * 1024) / 8), connectionType: 'cellular3g' },
      sessionId,
    );
    await client.send('Page.addScriptToEvaluateOnNewDocument', { source: LCP_OBSERVER }, sessionId);

    for (let i = 0; i < RUNS; i += 1) {
      await client.send('Network.clearBrowserCache', {}, sessionId);
      // 先回 about:blank：同一 URL 只改 hash 不会产生新文档，首轮会拿到空白页的 timing
      await client.send('Page.navigate', { url: 'about:blank' }, sessionId);
      await sleep(150);
      await client.send('Page.navigate', { url: `${BASE}/#${ROUTE}` }, sessionId);
      const target = `${BASE}/#${ROUTE}`;
      for (let n = 0; n < 600; n += 1) {
        await sleep(100);
        const r = await client.send(
          'Runtime.evaluate',
          { expression: '({ href: location.href, state: document.readyState })', returnByValue: true },
          sessionId,
        );
        const v = r.result?.value;
        if (v && v.state === 'complete' && String(v.href).startsWith(target)) break;
      }
      await sleep(2000); // LCP 收敛窗口
      const ev = await client.send(
        'Runtime.evaluate',
        {
          expression: `(() => {
            const nav = performance.getEntriesByType('navigation')[0] || {};
            const lcp = (window.__lcp || []).slice(-1)[0] || null;
            const res = performance.getEntriesByType('resource');
            return {
              lcp: lcp ? Math.round(lcp.t) : null,
              lcpSize: lcp ? lcp.size : null,
              lcpUrl: lcp ? lcp.url : '',
              ttfb: Math.round(nav.responseStart || 0),
              dcl: Math.round(nav.domContentLoadedEventEnd || 0),
              load: Math.round(nav.loadEventEnd || 0),
              requests: res.length,
              transferred: res.reduce((s, r) => s + (r.transferSize || 0), 0),
              lcpError: window.__lcpError || null,
            };
          })()`,
          returnByValue: true,
        },
        sessionId,
      );
      runs.push(ev.result.value);
    }
  } finally {
    disposeChrome(client);
  }

  const lcps = runs.map((r) => r.lcp).filter((v) => typeof v === 'number').sort((a, b) => a - b);
  const median = lcps.length ? lcps[Math.floor(lcps.length / 2)] : null;
  const summary = {
    tool: 'measure-firstscreen',
    url: `${BASE}/#${ROUTE}`,
    profile: { latencyMs: 150, downKbps: 400, upKbps: 400, viewport: '1440x900', cacheDisabled: true },
    runs,
    lcpMedianMs: median,
    lcpMaxMs: lcps.length ? lcps[lcps.length - 1] : null,
    lcpMinMs: lcps.length ? lcps[0] : null,
  };
  if (JSON_OUT) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } else {
    console.log(`度量：${summary.url}（RTT 150ms / 400kbps / 1440×900 / 无缓存）`);
    for (const [i, r] of runs.entries()) {
      console.log(`  #${i + 1}  LCP ${r.lcp} ms  TTFB ${r.ttfb} ms  DCL ${r.dcl} ms  load ${r.load} ms  请求 ${r.requests}  传输 ${(r.transferred / 1024).toFixed(1)} kB`);
    }
    console.log(`LCP 中位数 ${median} ms（min ${summary.lcpMinMs} / max ${summary.lcpMaxMs}，n=${lcps.length}）`);
  }
  return lcps.length ? 0 : 1;
}

process.exitCode = await main();
