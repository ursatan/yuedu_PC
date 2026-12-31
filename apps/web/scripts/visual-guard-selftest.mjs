#!/usr/bin/env node
/**
 * R57（B12 接线）**视觉检测器的自证**：改一个 CSS 变量，必须被逐像素比对看见。
 *
 * 为什么需要它：`visual-baseline.mjs --compare` 至今是「软门」，而且它的结论只在
 * **有服务、有基线、有 Chrome** 三者同时成立时才有意义。于是存在一个没人验证过的假设：
 * 「如果真有人改了样式，这个脚本会红吗？」——一个永远绿的检测器与没有检测器等价。
 * 这里把 R36 判据「故意改一个 CSS 变量被拦（>0.1%）」变成**可自动执行**的负例自证：
 *
 *   A 截图 → 注入 `--bg-1` 覆盖 → B 截图 → 撤销覆盖 → C 截图
 *   ① A vs B：差异必须 ≥ `--min-change`（默认 2%，即 CI 宽松档的同一量级）；
 *   ② A vs C：差异必须 ≤ `--max-noise`（默认 0.1%，证明「没改就是没改」，不是噪声驱动的假阳性）。
 *
 * 两条都过 ⇒ 检测器对「一处变量级改动」敏感、对「同屏重截」不敏感。
 *
 * 为什么自己起静态服务：CI 里没有 `pnpm dev` 常驻；本脚本用 Node 内置 `http` 把
 * `apps/web/dist` 挂起来（hash 路由 ⇒ 只需回 `index.html`），零新依赖、零端口占用（listen 0 随机端口）。
 * 没构建（无 `dist/index.html`）或找不到 Chrome ⇒ `[skip]` exit 0（与 `visual-baseline.mjs` 同一套 SKIP 纪律）。
 *
 * 用法：
 *   node apps/web/scripts/visual-guard-selftest.mjs
 *   node apps/web/scripts/visual-guard-selftest.mjs --json --route /settings --chrome "<path>"
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachPage, disposeChrome, launchChrome } from './lib/cdp.mjs';
import { decodePng, diffPng } from './lib/png.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const DIST = path.join(ROOT, 'apps', 'web', 'dist');
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const val = (n, d) => {
  const i = argv.indexOf(n);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};

const JSON_OUT = flag('--json');
const ROUTE = val('--route', '/settings');
const VAR_NAME = val('--var', '--bg-1');
const VAR_VALUE = val('--value', '#7a1f5c');
/** A vs B 至少差这么多（默认 2%：与 CI 宽松档 0.02 同量级 ⇒ 证明真实改动连宽松档都能拦） */
const MIN_CHANGE = Number(val('--min-change', '0.02'));
/** A vs C 至多差这么多（默认 0.1%：同屏重截的抖动上限） */
const MAX_NOISE = Number(val('--max-noise', '0.001'));
const [VW, VH] = val('--viewport', '1280x900').split('x').map(Number);
const SETTLE = Number(val('--settle', '1200'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

/** 把 dist 挂到 127.0.0.1 的随机端口（hash 路由 ⇒ 未命中的路径一律回 index.html） */
function serveDist(dir) {
  const server = http.createServer((req, res) => {
    let rel = decodeURIComponent(String(req.url ?? '/').split('?')[0]);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.join(dir, rel);
    // 目录穿越防护：解析后必须仍在 dist 里
    const safe = path.resolve(file).startsWith(path.resolve(dir));
    const target = safe && fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(dir, 'index.html');
    if (!fs.existsSync(target)) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(target).toLowerCase()] ?? 'application/octet-stream' });
    fs.createReadStream(target).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

/** 连拍到相邻两帧逐像素相同为止（与 visual-baseline 同一手法：压掉动画帧的抖动） */
async function stableShot(client, sessionId, tries = 5) {
  let prev = null;
  for (let i = 0; i < tries; i += 1) {
    const shot = await client.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, sessionId);
    const png = Buffer.from(shot.data, 'base64');
    if (prev && diffPng(decodePng(prev), decodePng(png)).differentPixels === 0) return png;
    prev = png;
    await sleep(220);
  }
  return prev;
}

const FREEZE_CSS = `*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}`;
const FREEZE_SCRIPT = `
document.addEventListener('DOMContentLoaded', () => {
  const s = document.createElement('style');
  s.textContent = ${JSON.stringify(FREEZE_CSS)};
  document.documentElement.appendChild(s);
});
`;

async function main() {
  const out = { tool: 'visual-guard-selftest', route: ROUTE, varName: VAR_NAME, minChange: MIN_CHANGE, maxNoise: MAX_NOISE };
  const done = (result) => {
    if (JSON_OUT) process.stdout.write(`${JSON.stringify({ ...out, ...result }, null, 2)}\n`);
    else {
      if (result.skipped) console.log(`[skip] ${result.reason}`);
      else {
        console.log(`[visual-guard] 路由 ${ROUTE} · 变量 ${VAR_NAME} → ${VAR_VALUE}`);
        console.log(`  A vs B（改了变量）：${(result.changedRatio * 100).toFixed(3)}%（要求 ≥ ${(MIN_CHANGE * 100).toFixed(2)}%）`);
        console.log(`  A vs C（撤销后）    ：${(result.noiseRatio * 100).toFixed(3)}%（要求 ≤ ${(MAX_NOISE * 100).toFixed(3)}%）`);
        console.log(result.ok ? '  ✓ 检测器对变量级改动敏感、对同屏重截不敏感' : `  ✗ ${result.reason}`);
      }
    }
    return result.skipped ? 0 : result.ok ? 0 : 1;
  };

  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    return done({ skipped: true, reason: `未构建：${path.relative(ROOT, DIST)}/index.html 不存在（先 pnpm --filter @yuedu/web build）` });
  }

  let client;
  try {
    client = await launchChrome({ chrome: val('--chrome'), width: VW, height: VH });
  } catch (e) {
    if (e.code === 'NO_CHROME') return done({ skipped: true, reason: e.message });
    throw e;
  }

  const { server, port } = await serveDist(DIST);
  try {
    const { sessionId } = await attachPage(client);
    await client.send('Page.enable', {}, sessionId);
    await client.send('Runtime.enable', {}, sessionId);
    await client.send('Emulation.setDeviceMetricsOverride', { width: VW, height: VH, deviceScaleFactor: 1, mobile: false }, sessionId);
    await client.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, sessionId);
    await client.send('Page.addScriptToEvaluateOnNewDocument', { source: FREEZE_SCRIPT }, sessionId);
    await client.send('Page.navigate', { url: `http://127.0.0.1:${port}/#${ROUTE}` }, sessionId);
    for (let i = 0; i < 60; i += 1) {
      await sleep(100);
      const r = await client.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, sessionId);
      if (r.result?.value === 'complete') break;
    }
    // 首屏 SSR 之后还有一次数据拉取（失败也要等它落定，否则 A/C 会在「加载中」与「空态」之间抖）
    await sleep(SETTLE);

    const a = await stableShot(client, sessionId);
    await client.send(
      'Runtime.evaluate',
      { expression: `document.documentElement.style.setProperty(${JSON.stringify(VAR_NAME)}, ${JSON.stringify(VAR_VALUE)})` },
      sessionId,
    );
    await sleep(240);
    const b = await stableShot(client, sessionId);
    await client.send(
      'Runtime.evaluate',
      { expression: `document.documentElement.style.removeProperty(${JSON.stringify(VAR_NAME)})` },
      sessionId,
    );
    await sleep(240);
    const c = await stableShot(client, sessionId);

    const changed = diffPng(decodePng(a), decodePng(b));
    const noise = diffPng(decodePng(a), decodePng(c));
    const ok = changed.ratio >= MIN_CHANGE && noise.ratio <= MAX_NOISE;
    const reason = ok
      ? ''
      : changed.ratio < MIN_CHANGE
        ? `变量改动只影响 ${(changed.ratio * 100).toFixed(3)}% 像素（< ${(MIN_CHANGE * 100).toFixed(2)}%）：换一个更外围的变量（如 --bg-0 / --fg-primary）再试`
        : `同屏重截差异 ${(noise.ratio * 100).toFixed(3)}%（> ${(MAX_NOISE * 100).toFixed(3)}%）：该页面还在自更新，自证结论不可信`;
    return done({ ok, reason, changedRatio: changed.ratio, noiseRatio: noise.ratio, changedPixels: changed.differentPixels, noisePixels: noise.differentPixels });
  } finally {
    server.close();
    disposeChrome(client);
  }
}

process.exitCode = await main();
