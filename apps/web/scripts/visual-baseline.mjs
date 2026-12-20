#!/usr/bin/env node
/**
 * 视觉基线采集 / 回归（R34 / B0 脚本落库；基线图本体在 R36 / B12 建）
 *
 * 为什么先有脚本：PP-01 把「视觉基线」排到 R36，但 R34 必须先把**度量手段**落库并证明稳定，
 * 否则 R36 的第一版基线没有可信的采集器。这里只做三件事：
 *   1. CDP 起 headless Chrome（零新依赖，Node 22 内置 WebSocket）；
 *   2. 按 页面 × 视口 截图 PNG（默认 3 × 3 = 9 张）；
 *   3. 与基线逐像素比对（自研 PNG 解码，见 lib/png.mjs），给不同像素数与占比。
 *
 * 判据：同机连跑两次 0 差异（R34 实测见 REPORT）；R36 才把基线图入库。
 * 找不到浏览器 ⇒ SKIP exit 0（风险登记册「CDP 度量在 CI 不可用」）；
 * `--strict` 时改为 exit 3，供 R36 之后按需收紧。
 *
 * 用法：
 *   node apps/web/scripts/visual-baseline.mjs --url http://127.0.0.1:3000 --update
 *   node apps/web/scripts/visual-baseline.mjs --url http://127.0.0.1:3000 --json
 * 参数：--chrome <path> --pages /,/discover,/settings --viewports 1440x900,1024x768,768x900
 *       --out <dir> --update --threshold 0.001 --settle 400 --json --strict
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachPage, disposeChrome, launchChrome } from './lib/cdp.mjs';
import { decodePng, diffPng } from './lib/png.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const val = (name, def) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};

const BASE = val('--url', 'http://127.0.0.1:3000').replace(/\/$/, '');
const OUT = path.resolve(val('--out', path.join(ROOT, 'apps', 'web', 'tests', 'visual', 'baseline')));
const PAGES = val('--pages', '/,/discover,/settings').split(',').map((s) => s.trim()).filter(Boolean);
const VIEWPORTS = val('--viewports', '1440x900,1024x768,768x900').split(',').map((s) => {
  const [w, h] = s.split('x').map(Number);
  return { width: w, height: h };
});
const THRESHOLD = Number(val('--threshold', '0.001'));
const SETTLE = Number(val('--settle', '400'));
const UPDATE = flag('--update');
const JSON_OUT = flag('--json');
const STRICT = flag('--strict');

const NAME = { '/': 'shelf', '/discover': 'discover', '/settings': 'settings', '/search': 'search', '/live': 'live' };
const pageName = (route) => NAME[route] ?? route.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') ?? 'page';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 截图前压掉动效与光标：动画帧会让「同一构建两次截图」出现几十像素差 */
const FREEZE_CSS = `*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}`;
const FREEZE_SCRIPT = `
document.addEventListener('DOMContentLoaded', () => {
  const s = document.createElement('style');
  s.textContent = ${JSON.stringify(FREEZE_CSS)};
  document.documentElement.appendChild(s);
});
`;

/** 连拍到相邻两帧逐像素相同为止（最多 tries 次）；返回稳定的 PNG */
async function stableShot(client, sessionId, tries = 4) {
  let prev = null;
  for (let i = 0; i < tries; i += 1) {
    const shot = await client.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, sessionId);
    const png = Buffer.from(shot.data, 'base64');
    if (prev && diffPng(decodePng(prev), decodePng(png)).differentPixels === 0) return png;
    prev = png;
    await sleep(250);
  }
  return prev;
}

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

async function main() {
  if (!(await reachable(BASE))) {
    const out = { tool: 'visual-baseline', skipped: true, reason: `目标不可达：${BASE}（先起服务再跑）`, base: BASE };
    if (JSON_OUT) process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
    else console.log(`[skip] ${out.reason}`);
    return 0;
  }
  let client;
  try {
    client = await launchChrome({ chrome: val('--chrome') });
  } catch (e) {
    if (e.code === 'NO_CHROME') {
      const out = { tool: 'visual-baseline', skipped: true, reason: e.message };
      if (JSON_OUT) process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
      else console.log(`[skip] ${e.message}`);
      return STRICT ? 3 : 0;
    }
    throw e;
  }

  const shots = [];
  try {
    for (const vp of VIEWPORTS) {
      const { sessionId } = await attachPage(client);
      await client.send('Page.enable', {}, sessionId);
      await client.send('Runtime.enable', {}, sessionId);
      await client.send('Emulation.setDeviceMetricsOverride', { width: vp.width, height: vp.height, deviceScaleFactor: 1, mobile: false }, sessionId);
      // 动效会让两次截图不一致；基线口径固定为「减少动效」
      await client.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, sessionId);
      await client.send('Page.addScriptToEvaluateOnNewDocument', { source: FREEZE_SCRIPT }, sessionId);
      for (const route of PAGES) {
        const url = `${BASE}${route.startsWith('#') ? route : `/#${route}`}`;
        await client.send('Page.navigate', { url }, sessionId);
        for (let i = 0; i < 40; i += 1) {
          await sleep(100);
          const r = await client.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, sessionId);
          if (r.result?.value === 'complete') break;
        }
        await sleep(SETTLE);
        const png = await stableShot(client, sessionId);
        const name = `${pageName(route)}-${vp.width}x${vp.height}.png`;
        const file = path.join(OUT, name);
        if (UPDATE) {
          fs.mkdirSync(OUT, { recursive: true });
          fs.writeFileSync(file, png);
          shots.push({ name, width: vp.width, height: vp.height, bytes: png.length, status: 'updated' });
          continue;
        }
        if (!fs.existsSync(file)) {
          shots.push({ name, width: vp.width, height: vp.height, bytes: png.length, status: 'missing' });
          continue;
        }
        const diff = diffPng(decodePng(fs.readFileSync(file)), decodePng(png));
        shots.push({
          name,
          width: vp.width,
          height: vp.height,
          bytes: png.length,
          status: diff.differentPixels === 0 ? 'same' : diff.ratio > THRESHOLD ? 'changed' : 'noise',
          diff,
        });
      }
    }
  } finally {
    disposeChrome(client);
  }

  const summary = {
    tool: 'visual-baseline',
    base: BASE,
    out: path.relative(ROOT, OUT).split(path.sep).join('/'),
    update: UPDATE,
    threshold: THRESHOLD,
    shots,
    counts: shots.reduce((acc, s) => ((acc[s.status] = (acc[s.status] ?? 0) + 1), acc), {}),
  };
  if (JSON_OUT) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } else {
    console.log(`基线目录：${summary.out}${UPDATE ? '（已更新）' : ''}`);
    for (const s of shots) {
      const d = s.diff ? `  不同 ${s.diff.differentPixels}/${s.diff.totalPixels}（${(s.diff.ratio * 100).toFixed(3)}%，maxΔ ${s.diff.maxDelta}）` : '';
      console.log(`  ${s.status.padEnd(8)} ${s.name}  ${s.bytes} B${d}`);
    }
    console.log(`合计 ${shots.length} 张：${JSON.stringify(summary.counts)}；阈值 ${(THRESHOLD * 100).toFixed(3)}%`);
  }
  const bad = shots.filter((s) => s.status === 'changed' || s.status === 'missing');
  return bad.length ? 1 : 0;
}

process.exitCode = await main();
