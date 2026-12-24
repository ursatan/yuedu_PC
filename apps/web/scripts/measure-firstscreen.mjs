#!/usr/bin/env node
/**
 * 运行期首屏度量：弱网 LCP（R34 / B0 脚本落库）
 *
 * 为什么走 CDP：仓库硬约束零新依赖，不引 Lighthouse / Playwright / web-vitals。
 * 手法同 `apps/server/src/browser-session.ts`：headless Chrome + Node 22 内置 WebSocket，
 * 用 `Network.emulateNetworkConditions` 限速、`PerformanceObserver` 取 LCP。
 *
 * 口径（写死，不在命令行开新口径）：
 *   · 网络：**两档固定档位**（R96）：`slow` = RTT 150 ms / 下行 400 kbps / 上行 400 kbps（≈ 慢速 3G，**压力档**，
 *     默认值、与 R92–R95 的所有历史数字可比）；`fast` = RTT 40 ms / 1.6 Mbps（≈ 一般家用宽带，**判决档**，
 *     「用户到底能不能在 4 s 内看到首屏」按这一档判）。档位表在 `PROFILES`，不提供任意数值入参 ——
 *     口径一旦能随手改，跨轮数字就不再可比。
 *   · 视口：1440×900、DPR 1；`prefers-reduced-motion: reduce`（避免动效拉长 LCP）；
 *   · LCP 取 `largest-contentful-paint` 最后一条的 startTime；**稳定窗口**收敛（条数连续 3 s 不增，
 *     硬上限 60 s —— R92 改：原来的「load 后 2 s」在慢档下永远采不到值）；
 *   · 多次运行取**中位数**（`--runs`，默认 3）。
 *
 * 目标不可达（服务没起）⇒ SKIP exit 0 —— CI 里这一步不是硬门（R34 只落库）。
 * 找不到浏览器 ⇒ 同样 SKIP exit 0；`--strict` 时 exit 3。
 *
 * 用法：
 *   node apps/web/scripts/measure-firstscreen.mjs --url http://127.0.0.1:3000
 *   node apps/web/scripts/measure-firstscreen.mjs --json --runs 5 --profile fast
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

/**
 * R96：**双档口径**（O4）。
 *
 * 400 kbps 那一档是 R92 定的「压力档」——它把「瓶颈在字节」这件事逼了出来（R92→R95 的
 * 25.9 s → 8.5 s 全靠它），但**不能**拿来判「用户能不能用」：真实家用宽带比它快一个数量级。
 * 所以两档各自负责一件事：
 *   · `slow`（默认）：**压力档**，只用于「上一轮比这一轮」的回归对照，数字必须与 R92–R95 可比；
 *   · `fast`：**判决档**（RTT 40 ms / 1.6 Mbps ≈ 一般宽带），§7 的「≤4,000 ms」按这一档判。
 * 两档的物理含义写进产物（`summary.profile.name`），避免下次再出现「拿压力档数字去对目标」。
 */
const PROFILES = {
  slow: { name: 'slow', label: '压力档（慢速 3G）', latencyMs: 150, downKbps: 400, upKbps: 400, connectionType: 'cellular3g' },
  fast: { name: 'fast', label: '判决档（一般家用宽带）', latencyMs: 40, downKbps: 1600, upKbps: 1600, connectionType: 'wifi' },
};
const PROFILE_NAME = val('--profile', 'slow');
const PROFILE = PROFILES[PROFILE_NAME];
if (!PROFILE) {
  console.error(`[error] 未知档位 --profile ${PROFILE_NAME}；可选：${Object.keys(PROFILES).join(' / ')}`);
  process.exit(2);
}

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

/**
 * R96：SKIP 产物也要带档位 —— 否则「这条没跑成的记录」看不出它本该跑哪一档，
 * 事后拼台账只能靠猜（用例 ③ 锁的就是这个字段）。
 */
const skip = (reason) => {
  const out = {
    tool: 'measure-firstscreen',
    skipped: true,
    reason,
    url: BASE,
    profile: { name: PROFILE.name, label: PROFILE.label, latencyMs: PROFILE.latencyMs, downKbps: PROFILE.downKbps },
  };
  if (JSON_OUT) process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
  else console.log(`[skip] ${reason}（${PROFILE.label}）`);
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
      {
        offline: false,
        latency: PROFILE.latencyMs,
        downloadThroughput: Math.round((PROFILE.downKbps * 1024) / 8),
        uploadThroughput: Math.round((PROFILE.upKbps * 1024) / 8),
        connectionType: PROFILE.connectionType,
      },
      sessionId,
    );
    await client.send('Page.addScriptToEvaluateOnNewDocument', { source: LCP_OBSERVER }, sessionId);
    /**
     * R92：**必须先给页焦点模拟 + 置前**，否则 headless 下 LCP 观察者一条 entry 都收不到
     * （`document.visibilityState` 仍是 `visible`，但 Chrome 认为该 target 未被聚焦 ⇒ 不派发 LCP）。
     * 本轮实测：不加这两行 ⇒ 3 次运行 `lcp` 全是 `null`；加上 ⇒ 立即有值。
     */
    await client.send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId);
    try {
      await client.send('Page.bringToFront', {}, sessionId);
    } catch {
      /* 老版本 CDP 没有该方法时不致命（focus 模拟已经够了） */
    }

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
      /**
       * R92：**等 LCP 稳定，而不是「load + 2 s」**。
       *
       * 本轮实测：400 kbps 档下 load 在 ~17.8 s，但首屏内容（侧栏 + 1059 条源的状态）要等
       * API 回来才画，LCP 落在 **26–36 s**；原来「load 后 2 s」取值，得到的永远是 `null`
       * （paint 里只有 `first-paint`，连 FCP 都没有）。判据改成：LCP 条数连续 3 s 不再增长即视为收敛，
       * 硬上限 60 s（超过就带着已有值退出，并在 `settle` 里记录实际等待）。
       */
      const STABLE_MS = 3000;
      const MAX_SETTLE_MS = 60_000;
      const settleStart = Date.now();
      let lastCount = -1;
      let lastChangeAt = settleStart;
      let seen = 0;
      while (Date.now() - settleStart < MAX_SETTLE_MS) {
        const probe = await client.send(
          'Runtime.evaluate',
          { expression: '(window.__lcp||[]).length', returnByValue: true },
          sessionId,
        );
        seen = Number(probe.result?.value ?? 0);
        if (seen !== lastCount) {
          lastCount = seen;
          lastChangeAt = Date.now();
        } else if (seen > 0 && Date.now() - lastChangeAt >= STABLE_MS) {
          break;
        }
        await sleep(500);
      }
      const settleMs = Date.now() - settleStart;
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
              fcp: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0) || null,
              /** 诊断用（R92）：LCP 为空时先看「可见性 / paint entry 数」，别猜 */
              vis: document.visibilityState,
              paintEntries: performance.getEntriesByType('paint').length,
              lcpBuffer: Array.isArray(window.__lcp) ? window.__lcp.length : -1,
              /** R92：本次采样实际等了多久（load 之后），便于判断有没有等够 */
              settleMs: ${settleMs},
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
    profile: {
      name: PROFILE.name,
      label: PROFILE.label,
      latencyMs: PROFILE.latencyMs,
      downKbps: PROFILE.downKbps,
      upKbps: PROFILE.upKbps,
      viewport: '1440x900',
      cacheDisabled: true,
    },
    runs,
    lcpMedianMs: median,
    lcpMaxMs: lcps.length ? lcps[lcps.length - 1] : null,
    lcpMinMs: lcps.length ? lcps[0] : null,
    ...(lcps.length
      ? {}
      : { lcpMissing: true, warn: 'LCP 采样为空（headless 焦点/可见性）⇒ 数字不可用；已给每轮 fcp 兜底' }),
  };
  if (JSON_OUT) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } else {
    console.log(`度量：${summary.url}（${PROFILE.label}：RTT ${PROFILE.latencyMs}ms / ${PROFILE.downKbps}kbps / 1440×900 / 无缓存）`);
    for (const [i, r] of runs.entries()) {
      console.log(`  #${i + 1}  LCP ${r.lcp} ms  FCP ${r.fcp ?? '-'} ms  TTFB ${r.ttfb} ms  DCL ${r.dcl} ms  load ${r.load} ms  请求 ${r.requests}  传输 ${(r.transferred / 1024).toFixed(1)} kB`);
    }
    console.log(`LCP 中位数 ${median} ms（min ${summary.lcpMinMs} / max ${summary.lcpMaxMs}，n=${lcps.length}）`);
    if (!lcps.length) console.warn(`[warn] ${summary.warn}`);
  }
  return lcps.length ? 0 : 1;
}

process.exitCode = await main();
