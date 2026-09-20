/**
 * 探针：CDP 读 Cookie 的可行路径（browser 级 / page 会话级 / 是否需先 Network.enable）
 *
 * 背景：登录窗口 harvest 实测 total=0（一条都读不到）→ 必须查清 CDP 到底怎么读。
 * 用法：tsx tmp/probe-cdp-cookies.mts [url] [headless]
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findFullChromium } from '../packages/core/src/net/render';

const exe = findFullChromium();
if (!exe) throw new Error('没有完整 Chromium');
const url = process.argv[2] ?? 'https://ac.qq.com/login.shtml';
const headless = process.argv[3] === 'headless';

const profile = mkdtempSync(join(tmpdir(), 'probe-cdp-'));
const args = [
  '--remote-debugging-port=0',
  `--user-data-dir=${profile}`,
  '--no-first-run',
  '--no-default-browser-check',
];
if (headless) args.push('--headless=new', '--disable-gpu');
else args.push('--new-window');
args.push(url);

const child = spawn(exe, args, { stdio: 'ignore' });
console.log('spawn', headless ? '(headless)' : '(headed)', '→', url);

async function diskPort(): Promise<{ port: number; wsPath: string }> {
  const f = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 80; i++) {
    if (existsSync(f)) {
      const [p, w] = readFileSync(f, 'utf-8').split(/\r?\n/);
      const n = Number(p);
      if (n > 0) {
        try {
          const r = await fetch(`http://127.0.0.1:${n}/json/version`, { signal: AbortSignal.timeout(500) });
          if (r.ok) return { port: n, wsPath: (w ?? '').trim() || '/devtools/browser/' };
        } catch { /* 端口还没起 */ }
      }
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('端口未就绪');
}

class Cdp {
  private ws: WebSocket;
  private seq = 0;
  private pending = new Map<number, { res: (v: unknown) => void; rej: (e: Error) => void }>();
  constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener('message', (ev: MessageEvent) => {
      const m = JSON.parse(String(ev.data)) as { id?: number; result?: unknown; error?: { message?: string } };
      if (m.id == null) return;
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.error) p.rej(new Error(m.error.message ?? 'cdp'));
      else p.res(m.result);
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
  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((res, rej) => {
      this.pending.set(id, { res: res as (v: unknown) => void, rej });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  close() { try { this.ws.close(); } catch { /* */ } }
}

const { port, wsPath } = await diskPort();
const cdp = await Cdp.connect(`ws://127.0.0.1:${port}${wsPath}`);
console.log('CDP 已连上，端口', port, '路径', wsPath);

const targets = await cdp.send<{ targetInfos?: Array<{ targetId: string; type: string; url: string }> }>('Target.getTargets');
const pages = (targets.targetInfos ?? []).filter((t) => t.type === 'page');
console.log('page targets:', pages.map((p) => `${p.targetId.slice(0, 8)} ${p.url.slice(0, 60)}`));

const report = async (label: string, sess?: string) => {
  for (const m of ['Network.getAllCookies', 'Storage.getCookies']) {
    try {
      const r = await cdp.send<{ cookies?: unknown[] }>(m, {}, sess);
      console.log(`  [${label}] ${m} → ${(r.cookies ?? []).length} 条`);
    } catch (e) {
      console.log(`  [${label}] ${m} → 报错 ${(e as Error).message.slice(0, 70)}`);
    }
  }
};

await report('browser 级(未 enable)');
console.log('等 8s 让页面落地…');
await new Promise((r) => setTimeout(r, 8000));

if (pages[0]) {
  const att = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId: pages[0].targetId, flatten: true });
  const sid = att.sessionId;
  await report('page 会话(未 enable)', sid);
  try {
    await cdp.send('Network.enable', {}, sid);
    console.log('  Network.enable 成功');
  } catch (e) {
    console.log('  Network.enable 失败:', (e as Error).message.slice(0, 60));
  }
  await report('page 会话(enable 后)', sid);
  try {
    const ev = await cdp.send<{ result?: { value?: unknown } }>('Runtime.evaluate', { expression: 'location.href + " | doc.cookie=" + document.cookie.slice(0,120)', returnByValue: true }, sid);
    console.log('  页面自述:', String(ev.result?.value).slice(0, 160));
  } catch (e) {
    console.log('  Runtime.evaluate 失败:', (e as Error).message.slice(0, 60));
  }
  await report('page 会话(再等 8s 后)', sid);
}

cdp.close();
try { child.kill(); } catch { /* */ }
await new Promise((r) => setTimeout(r, 400));
try { rmSync(profile, { recursive: true, force: true }); } catch { /* */ }
console.log('done');
