/**
 * 探针 v3：把**所有** page target 逐个 attach，打印 location.href / readyState / 标题 / cookie 数，
 * 定位「可见登录窗口」到底是哪个 target、以及 cookie 到底存不存在。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findFullChromium } from '../packages/core/src/net/render';

const exe = findFullChromium();
if (!exe) throw new Error('没有完整 Chromium');
const target = process.argv[2] ?? 'https://www.baidu.com';
const headless = process.argv[3] === 'headless';
const profile = mkdtempSync(join(tmpdir(), 'probe-cdp3-'));
const args = ['--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check'];
if (headless) args.push('--headless=new', '--disable-gpu');
else args.push('--new-window');
args.push(target);
const child = spawn(exe, args, { stdio: 'ignore' });
console.log('spawn', headless ? 'headless' : 'headed');

class Cdp {
  private ws: WebSocket;
  private seq = 0;
  private pending = new Map<number, (m: Record<string, unknown>) => void>();
  constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener('message', (ev: MessageEvent) => {
      const m = JSON.parse(String(ev.data)) as { id?: number };
      if (m.id == null) return;
      const cb = this.pending.get(m.id);
      if (cb) { this.pending.delete(m.id); cb(m as Record<string, unknown>); }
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
  async call<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    const id = ++this.seq;
    const m = await new Promise<Record<string, unknown>>((res) => {
      this.pending.set(id, res);
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
    if (m.error) throw new Error(String((m.error as { message?: string }).message));
    return (m.result ?? {}) as T;
  }
  close() { try { this.ws.close(); } catch { /* */ } }
}

const waitPort = async (): Promise<{ port: number; wsPath: string }> => {
  const f = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 80; i++) {
    if (existsSync(f)) {
      const [p, w] = readFileSync(f, 'utf-8').split(/\r?\n/);
      const n = Number(p);
      if (n > 0) {
        try { const r = await fetch(`http://127.0.0.1:${n}/json/version`, { signal: AbortSignal.timeout(500) }); if (r.ok) return { port: n, wsPath: (w ?? '').trim() }; } catch { /* */ }
      }
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('端口未就绪');
};

const { port, wsPath } = await waitPort();
console.log('devtools', port, '| 等 10s 让页面落地');
await new Promise((r) => setTimeout(r, 10_000));

const cdp = await Cdp.connect(`ws://127.0.0.1:${port}${wsPath || '/devtools/browser/'}`);
const { targetInfos = [] } = await cdp.call<{ targetInfos?: Array<{ targetId: string; type: string; url: string }> }>('Target.getTargets');
const pages = targetInfos.filter((t) => t.type === 'page');
console.log('page target 数:', pages.length);
for (const p of pages) {
  console.log('---', p.targetId.slice(0, 8), p.url.slice(0, 60));
  try {
    const att = await cdp.call<{ sessionId: string }>('Target.attachToTarget', { targetId: p.targetId, flatten: true });
    const sid = att.sessionId;
    const ev = async (expr: string) => {
      const r = await cdp.call<{ result?: { value?: unknown; description?: string } }>('Runtime.evaluate', { expression: expr, returnByValue: true }, sid);
      return String(r.result?.value ?? r.result?.description ?? '?');
    };
    console.log('    href =', (await ev('location.href')).slice(0, 70));
    console.log('    ready =', await ev('document.readyState'), '| title =', (await ev('document.title')).slice(0, 40));
    console.log('    body =', (await ev('(document.body&&document.body.innerText||"").slice(0,60)')).replace(/\s+/g, ' '));
    await cdp.call('Network.enable', {}, sid);
    const c = await cdp.call<{ cookies?: unknown[] }>('Network.getAllCookies', {}, sid);
    console.log('    cookies =', (c.cookies ?? []).length);
    const s = await cdp.call<{ cookies?: unknown[] }>('Storage.getCookies', {}, sid);
    console.log('    storage.getCookies =', (s.cookies ?? []).length);
  } catch (e) {
    console.log('    失败:', (e as Error).message.slice(0, 80));
  }
}

cdp.close();
try { child.kill(); } catch { /* */ }
await new Promise((r) => setTimeout(r, 400));
try { rmSync(profile, { recursive: true, force: true }); } catch { /* */ }
console.log('done');
