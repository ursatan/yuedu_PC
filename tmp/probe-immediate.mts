/** 探针：open 之后**立刻**（不等待）连 CDP 做 Runtime.evaluate 会不会超时 —— 定位测试挂住的真因 */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserProfileDir, closeLoginWindow, openLoginWindow, setBrowserProfileRoot } from '../apps/server/src/browser-login';

setBrowserProfileRoot(mkdtempSync(join(tmpdir(), 'probe-imm-')));
const sourceId = 'probe-imm';
const o = await openLoginWindow({ sourceId, url: process.argv[2] ?? 'https://ac.qq.com/login.shtml', headless: true });
console.log('open →', o.ok);

async function inspect(label: string): Promise<void> {
  const t0 = Date.now();
  const lines = readFileSync(join(browserProfileDir(sourceId), 'DevToolsActivePort'), 'utf-8').split(/\r?\n/);
  const ws = new WebSocket(`ws://127.0.0.1:${lines[0]}${lines[1]?.trim() ?? ''}`);
  const pend = new Map<number, (m: { result?: { targetInfos?: Array<{ targetId: string; type: string; url: string }>; sessionId?: string; result?: { value?: unknown; description?: string } } }) => void>();
  let seq = 0;
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(String(ev.data)) as { id?: number };
    if (m.id && pend.has(m.id)) {
      pend.get(m.id)?.(m as never);
      pend.delete(m.id);
    }
  });
  const call = (method: string, params: Record<string, unknown> = {}, sid?: string): Promise<{ result?: never }> =>
    new Promise((res, rej) => {
      const id = ++seq;
      const timer = setTimeout(() => { pend.delete(id); rej(new Error(`${method} 超时`)); }, 5000);
      pend.set(id, (m) => { clearTimeout(timer); res(m as never); });
      ws.send(JSON.stringify({ id, method, params, ...(sid ? { sessionId: sid } : {}) }));
    });
  await new Promise<void>((res, rej) => {
    const timer = setTimeout(() => rej(new Error('open 超时')), 5000);
    ws.addEventListener('open', () => { clearTimeout(timer); res(); });
    ws.addEventListener('error', () => { clearTimeout(timer); rej(new Error('ws error')); });
  });
  try {
    const tg = (await call('Target.getTargets')) as unknown as { result: { targetInfos: Array<{ targetId: string; type: string; url: string }> } };
    const pages = tg.result.targetInfos.filter((x) => x.type === 'page');
    const att = (await call('Target.attachToTarget', { targetId: pages[0]!.targetId, flatten: true })) as unknown as { result: { sessionId: string } };
    const rr = (await call('Runtime.evaluate', { expression: 'location.href', returnByValue: true }, att.result.sessionId)) as unknown as { result: { result: { value: string } } };
    console.log(`[${label}] ${Date.now() - t0}ms → 标签 ${pages.length} 个 | href=${rr.result.result.value.slice(0, 55)}`);
  } catch (e) {
    console.log(`[${label}] ${Date.now() - t0}ms → 失败/超时：${(e as Error).message}`);
  } finally {
    ws.close();
  }
}

await inspect('open 后立刻');
await new Promise((r) => setTimeout(r, 3000));
await inspect('再等 3s');
await closeLoginWindow(sourceId);
console.log('done');
