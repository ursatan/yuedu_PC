/**
 * 登录窗口行为探针（源码模块，排除 bundle 差异）：
 *   ① 打开 → 页面必须是**登录页**（不是 about:blank）
 *   ② 再打开一次（复用）→ **标签数不增加**（用户实测「打开时会有多个标签页」）
 *   ③ 关窗后再打开 → 仍复用 profile，标签数仍是 1
 */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  browserProfileDir,
  closeLoginWindow,
  openLoginWindow,
  setBrowserProfileRoot,
} from '../apps/server/src/browser-login';

const root = mkdtempSync(join(tmpdir(), 'probe-lw-'));
setBrowserProfileRoot(root);
const headless = process.argv[3] === 'headless';
const url = process.argv[2] ?? 'https://ac.qq.com/login.shtml?redir=https://ac.qq.com/Home';
const sourceId = 'probe-lw';

interface Msg {
  id?: number;
  result?: {
    targetInfos?: Array<{ targetId: string; type: string; url: string }>;
    sessionId?: string;
    result?: { value?: unknown; description?: string };
  };
}

/** 连上浏览器的 browser WS（端口从 profile 的 DevToolsActivePort 读） */
async function inspector(): Promise<{ pages: () => Promise<Array<{ id: string; url: string; href: string }>>; close: () => void }> {
  const lines = readFileSync(join(browserProfileDir(sourceId), 'DevToolsActivePort'), 'utf-8').split(/\r?\n/);
  const ws = new WebSocket(`ws://127.0.0.1:${lines[0]}${lines[1]?.trim() ?? ''}`);
  let seq = 0;
  const pend = new Map<number, (m: Msg) => void>();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(String(ev.data)) as Msg;
    if (m.id && pend.has(m.id)) {
      pend.get(m.id)?.(m);
      pend.delete(m.id);
    }
  });
  const call = (method: string, params: Record<string, unknown> = {}, sid?: string): Promise<Msg> =>
    new Promise((res) => {
      const id = ++seq;
      pend.set(id, res);
      ws.send(JSON.stringify({ id, method, params, ...(sid ? { sessionId: sid } : {}) }));
    });
  await new Promise((r) => ws.addEventListener('open', () => r(undefined)));
  return {
    async pages() {
      const tg = await call('Target.getTargets');
      const out: Array<{ id: string; url: string; href: string }> = [];
      for (const t of (tg.result?.targetInfos ?? []).filter((x) => x.type === 'page')) {
        const att = await call('Target.attachToTarget', { targetId: t.targetId, flatten: true });
        const rr = await call('Runtime.evaluate', { expression: 'location.href', returnByValue: true }, att.result?.sessionId ?? '');
        out.push({ id: t.targetId.slice(0, 8), url: t.url, href: String(rr.result?.result?.value ?? '?') });
      }
      return out;
    },
    close() {
      ws.close();
    },
  };
}

const show = async (label: string): Promise<void> => {
  const insp = await inspector();
  const pages = await insp.pages();
  insp.close();
  console.log(`[${label}] page 标签数 = ${pages.length}`);
  for (const p of pages) console.log(`    ${p.id}  href=${p.href.slice(0, 62)}`);
};

const o1 = await openLoginWindow({ sourceId, url, headless });
console.log('open#1 →', JSON.stringify(o1).slice(0, 90));
await new Promise((r) => setTimeout(r, 6000));
await show('open#1 之后');

const o2 = await openLoginWindow({ sourceId, url, headless });
console.log('open#2 →', JSON.stringify(o2).slice(0, 90));
await new Promise((r) => setTimeout(r, 4000));
await show('open#2 之后（必须仍是 1 个，且是登录页）');

await closeLoginWindow(sourceId);
await new Promise((r) => setTimeout(r, 1500));
const o3 = await openLoginWindow({ sourceId, url, headless });
console.log('open#3（关窗后重开）→', JSON.stringify(o3).slice(0, 90));
await new Promise((r) => setTimeout(r, 6000));
await show('open#3 之后（必须仍是 1 个，且是登录页）');

await closeLoginWindow(sourceId);
console.log('done');
