/**
 * 极简 CDP 客户端（R34 度量脚本共用，零新依赖）
 *
 * 手法与 `apps/server/src/browser-session.ts` 同源：起一个 headless Chrome，
 * 从 stderr 拿 `DevTools listening on ws://…`，再用 Node 22 内置的 `WebSocket` 发 CDP 帧。
 * 只覆盖本仓库需要的子集：Page / Runtime / Network / Emulation。
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_ARGS = [
  '--headless=new',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-gpu',
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-sync',
  '--metrics-recording-only',
  '--hide-scrollbars',
  '--force-device-scale-factor=1',
  '--no-sandbox',
];

/** 找 Chrome/Chromium；找不到返回 null（调用方按 SKIP 处理） */
export function findChrome(explicit) {
  const cands = [];
  if (explicit) cands.push(explicit);
  if (process.env['CHROME_PATH']) cands.push(process.env['CHROME_PATH']);
  if (process.platform === 'win32') {
    cands.push('C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe');
  } else if (process.platform === 'darwin') {
    cands.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  } else {
    cands.push('/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser');
  }
  for (const c of cands) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {
      /* 继续 */
    }
  }
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome']) {
    const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], { encoding: 'utf8' });
    if (r.status === 0) return r.stdout.split('\n')[0].trim();
  }
  return null;
}

/** 起浏览器并连到它的 browser 级 WebSocket */
export async function launchChrome({ chrome, width = 1440, height = 900, extraArgs = [], timeoutMs = 20_000 } = {}) {
  const exe = findChrome(chrome);
  if (!exe) throw Object.assign(new Error('找不到 Chrome/Chromium（可用 --chrome <path> 指定）'), { code: 'NO_CHROME' });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-cdp-'));
  const proc = spawn(exe, [...DEFAULT_ARGS, `--user-data-dir=${profile}`, `--window-size=${width},${height}`, '--remote-debugging-port=0', 'about:blank', ...extraArgs], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error(`Chrome 未在 ${timeoutMs}ms 内就绪：${buf.slice(-400)}`)), timeoutMs);
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (d) => {
      buf += d;
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome 提前退出（${code}）：${buf.slice(-400)}`));
    });
  });
  const client = await connect(wsUrl);
  client.proc = proc;
  client.profile = profile;
  return client;
}

/** 连 WebSocket 并返回带 send() 的客户端 */
export function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let seq = 0;
    const pending = new Map();
    const events = [];
    ws.addEventListener('open', () => {
      resolve({
        ws,
        events,
        send(method, params = {}, sessionId) {
          const id = ++seq;
          return new Promise((res, rej) => {
            pending.set(id, { res, rej, method });
            ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
          });
        },
        on(method, fn) {
          events.push({ method, fn });
        },
        close() {
          try {
            ws.close();
          } catch {
            /* 已关闭 */
          }
        },
      });
    });
    ws.addEventListener('error', (e) => reject(new Error(`WebSocket 连接失败：${e?.message ?? e}`)));
    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
      } catch {
        return;
      }
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.rej(new Error(`${p.method} 失败：${msg.error.message}`));
        else p.res(msg.result);
        return;
      }
      for (const { method, fn } of events) if (msg.method === method) fn(msg.params);
    });
  });
}

/** 拿一个 page target 的 sessionId（browser 级连接上 attach） */
export async function attachPage(client) {
  const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true });
  return { targetId, sessionId };
}

export function disposeChrome(client) {
  try {
    client.close();
  } catch {
    /* ignore */
  }
  try {
    client.proc?.kill('SIGKILL');
  } catch {
    /* ignore */
  }
  try {
    if (client.profile) fs.rmSync(client.profile, { recursive: true, force: true });
  } catch {
    /* Windows 上偶发占用，忽略 */
  }
}
