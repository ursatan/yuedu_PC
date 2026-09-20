/**
 * 探针 v2：直连 **page target 自己的 WS**（/json/list → webSocketDebuggerUrl）读 Cookie。
 * 上一版用 browser WS + Target.attachToTarget(flatten) 拿到 0 条且 Runtime.evaluate 返回 undefined，
 * 需要区分「命令没路由到页面」还是「真的没有 cookie」。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findFullChromium } from '../packages/core/src/net/render';

const exe = findFullChromium();
if (!exe) throw new Error('没有完整 Chromium');
const url = process.argv[2] ?? 'https://www.baidu.com';
const profile = mkdtempSync(join(tmpdir(), 'probe-cdp2-'));
const child = spawn(exe, [
  '--remote-debugging-port=0',
  `--user-data-dir=${profile}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--new-window',
  url,
], { stdio: 'ignore' });

class Cdp {
  private ws: WebSocket;
  private seq = 0;
  private pending = new Map<number, (m: { result?: unknown; error?: { message?: string } }) => void>();
  constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener('message', (ev: MessageEvent) => {
      const m = JSON.parse(String(ev.data)) as { id?: number; result?: unknown; error?: { message?: string } };
      if (m.id == null) return;
      const cb = this.pending.get(m.id);
      if (cb) { this.pending.delete(m.id); cb(m); }
    });
  }
  static async connect(u: string) {
    const ws = new WebSocket(u);
    await new Promise<void>((res, rej) => {
      ws.addEventListener('open', () => res());
      ws.addEventListener('error', () => rej(new Error('ws error')));
      setTimeout(() => rej(new Error('ws timeout')), 5000);
    });
    return new Cdp(ws);
  }
  raw(method: string, params: Record<string, unknown> = {}) {
    const id = ++this.seq;
    return new Promise<{ result?: unknown; error?: { message?: string } }>((res) => {
      this.pending.set(id, res);
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { try { this.ws.close(); } catch { /* */ } }
}

const waitPort = async (): Promise<number> => {
  const f = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 80; i++) {
    if (existsSync(f)) {
      const [p] = readFileSync(f, 'utf-8').split(/\r?\n/);
      const n = Number(p);
      if (n > 0) {
        try { const r = await fetch(`http://127.0.0.1:${n}/json/version`, { signal: AbortSignal.timeout(500) }); if (r.ok) return n; } catch { /* */ }
      }
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('端口未就绪');
};

const port = await waitPort();
console.log('devtools 端口', port);
await new Promise((r) => setTimeout(r, 5000));

const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{ type: string; url: string; webSocketDebuggerUrl?: string }>;
console.log('/json/list:', list.map((t) => `${t.type} ${t.url.slice(0, 50)}`));
const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
if (!page?.webSocketDebuggerUrl) throw new Error('没有 page target');

const cdp = await Cdp.connect(page.webSocketDebuggerUrl);
console.log('=== 直连 page WS ===');
console.log('Runtime.evaluate(1+1) →', JSON.stringify(await cdp.raw('Runtime.evaluate', { expression: '1+1', returnByValue: true })).slice(0, 160));
console.log('Runtime.evaluate(href) →', JSON.stringify(await cdp.raw('Runtime.evaluate', { expression: 'location.href', returnByValue: true })).slice(0, 160));
console.log('Runtime.evaluate(doc.cookie) →', JSON.stringify(await cdp.raw('Runtime.evaluate', { expression: 'document.cookie', returnByValue: true })).slice(0, 200));
console.log('Network.enable →', JSON.stringify(await cdp.raw('Network.enable')).slice(0, 100));
const ac = await cdp.raw('Network.getAllCookies');
console.log('Network.getAllCookies →', JSON.stringify(ac).slice(0, 260));
const sc = await cdp.raw('Storage.getCookies');
console.log('Storage.getCookies →', JSON.stringify(sc).slice(0, 260));

cdp.close();
try { child.kill(); } catch { /* */ }
await new Promise((r) => setTimeout(r, 400));
try { rmSync(profile, { recursive: true, force: true }); } catch { /* */ }
console.log('done');
