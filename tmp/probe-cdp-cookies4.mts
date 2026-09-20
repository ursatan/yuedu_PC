/**
 * 探针 v4：CDP 驱动导航（不用命令行 URL）——launch about:blank → Target.createTarget(url)
 * 目的：确认“页面到底有没有真的打开”、以及 cookie 用什么命令能读到。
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
const profile = mkdtempSync(join(tmpdir(), 'probe-cdp4-'));
const args = ['--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check'];
if (headless) args.push('--headless=new', '--disable-gpu');
else args.push('--new-window');
args.push('about:blank');
const child = spawn(exe, args, { stdio: 'ignore' });
console.log('spawn', headless ? 'headless' : 'headed', '（about:blank，稍后 CDP 导航）');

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
const cdp = await Cdp.connect(`ws://127.0.0.1:${port}${wsPath || '/devtools/browser/'}`);
console.log('closing 初始 about:blank 无关紧要，直接 createTarget');
const created = await cdp.call<{ targetId: string }>('Target.createTarget', { url: target });
console.log('createTarget →', created.targetId.slice(0, 10));
const att = await cdp.call<{ sessionId: string }>('Target.attachToTarget', { targetId: created.targetId, flatten: true });
const sid = att.sessionId;

const ev = async (expr: string): Promise<string> => {
  const r = await cdp.call<{ result?: { value?: unknown; description?: string } }>('Runtime.evaluate', { expression: expr, returnByValue: true }, sid);
  return String(r.result?.value ?? r.result?.description ?? '?');
};

for (let i = 1; i <= 4; i++) {
  await new Promise((r) => setTimeout(r, 3000));
  console.log(`  [${i * 3}s] href=${(await ev('location.href')).slice(0, 60)} ready=${await ev('document.readyState')} title=${(await ev('document.title')).slice(0, 30)} body=${(await ev('(document.body&&document.body.innerText||"").replace(/\\s+/g," ").slice(0,50)'))}`);
}

await cdp.call('Network.enable', {}, sid);
console.log('Network.getAllCookies →', ((await cdp.call<{ cookies?: unknown[] }>('Network.getAllCookies', {}, sid)).cookies ?? []).length, '条');
const all = await cdp.call<{ cookies?: Array<{ name: string; domain: string }> }>('Storage.getCookies', {}, sid);
console.log('Storage.getCookies →', (all.cookies ?? []).length, '条', (all.cookies ?? []).slice(0, 5).map((c) => `${c.name}@${c.domain}`).join(','));
console.log('document.cookie →', (await ev('document.cookie')).slice(0, 150));

cdp.close();
try { child.kill(); } catch { /* */ }
await new Promise((r) => setTimeout(r, 400));
try { rmSync(profile, { recursive: true, force: true }); } catch { /* */ }
console.log('done');
