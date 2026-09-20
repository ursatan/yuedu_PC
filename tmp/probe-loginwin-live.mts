/**
 * 登录窗口实测（对**服务端 API**，即用户真实路径）：
 *   ① 打开 → 标签数必须 = 1，且是登录页（不是 about:blank）
 *   ② 3 次 harvest → 窗口必须还在（旧实现第 1 次就关）
 *   ③ 关窗后重开 → 复用（reused=true）、标签数仍 = 1
 *   ④ 关窗后 harvest → fromProfile，持久 cookie 仍能补读
 * 用法：tsx tmp/probe-loginwin-live.mts "<源名片段>"
 */
const API = 'http://127.0.0.1:3000';
const frag = process.argv[2] ?? '腾讯漫画';

const all = (await (await fetch(`${API}/api/sources?kind=legado`)).json()).sources as Array<{ id: string; name: string }>;
const src = all.find((s) => (s.name || '').includes(frag));
if (!src) throw new Error(`找不到源：${frag}`);
const id = encodeURIComponent(src.id);
const j = async (p: string, init?: RequestInit): Promise<Record<string, unknown>> =>
  (await (await fetch(`${API}/api/sources/${id}${p}`, init)).json()) as Record<string, unknown>;
const post = (p: string, body: unknown = {}): Promise<Record<string, unknown>> =>
  j(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

interface CdpMsg {
  id?: number;
  result?: {
    targetInfos?: Array<{ targetId: string; type: string; url: string }>;
    sessionId?: string;
    result?: { value?: unknown };
  };
}

/** 从源专属 profile 读页面实况（标签数 + href），带重试 */
async function tabs(): Promise<Array<{ id: string; listUrl: string; href: string }>> {
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const dir = join('data/browser-profiles', String(src.id).replace(/[^A-Za-z0-9._-]/g, '_'));
  const lines = readFileSync(join(dir, 'DevToolsActivePort'), 'utf-8').split(/\r?\n/);
  const ws = new WebSocket(`ws://127.0.0.1:${lines[0]}${lines[1]?.trim() ?? ''}`);
  let seq = 0;
  const pend = new Map<number, (m: CdpMsg) => void>();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(String(ev.data)) as CdpMsg;
    if (m.id && pend.has(m.id)) {
      pend.get(m.id)?.(m);
      pend.delete(m.id);
    }
  });
  const call = (method: string, params: Record<string, unknown> = {}, sid?: string): Promise<CdpMsg> =>
    new Promise((res, rej) => {
      const n = ++seq;
      const t = setTimeout(() => {
        pend.delete(n);
        rej(new Error(`${method} 超时`));
      }, 5000);
      pend.set(n, (m) => {
        clearTimeout(t);
        res(m);
      });
      ws.send(JSON.stringify({ id: n, method, params, ...(sid ? { sessionId: sid } : {}) }));
    });
  try {
    await new Promise<void>((res, rej) => {
      const t = setTimeout(() => rej(new Error('ws 超时')), 5000);
      ws.addEventListener('open', () => {
        clearTimeout(t);
        res();
      });
      ws.addEventListener('error', () => rej(new Error('ws 失败')));
    });
    const out: Array<{ id: string; listUrl: string; href: string }> = [];
    const tg = await call('Target.getTargets');
    for (const t of (tg.result?.targetInfos ?? []).filter((x) => x.type === 'page')) {
      const att = await call('Target.attachToTarget', { targetId: t.targetId, flatten: true });
      const rr = await call('Runtime.evaluate', { expression: 'location.href', returnByValue: true }, att.result?.sessionId ?? '');
      out.push({ id: t.targetId.slice(0, 8), listUrl: t.url, href: String(rr.result?.result?.value ?? '?') });
    }
    return out;
  } finally {
    ws.close();
  }
}

/** 等到页面真正落地（href 不再是 about:blank），最多 30s；返回 [标签, 用时ms] */
async function waitLanded(label: string): Promise<[Array<{ id: string; listUrl: string; href: string }>, number]> {
  const t0 = Date.now();
  for (let i = 0; i < 15; i++) {
    const t = await tabsRetry(label);
    if (t.length && t.every((x) => !/^about:blank$/i.test(x.href))) return [t, Date.now() - t0];
    await new Promise((r) => setTimeout(r, 2000));
  }
  return [await tabsRetry(label), Date.now() - t0];
}

async function tabsRetry(label: string): Promise<Array<{ id: string; listUrl: string; href: string }>> {
  let last: Error | null = null;
  for (let i = 0; i < 6; i++) {
    try {
      return await tabs();
    } catch (e) {
      last = e as Error;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  console.log(`  [${label}] 读取标签失败：${last?.message}`);
  return [];
}

console.log('源:', src.name, '| id:', src.id);
console.log('① 清除旧浏览器数据 →', JSON.stringify(await j('/login/browser-data', { method: 'DELETE' })).slice(0, 80));

const o1 = await post('/login/window');
console.log('   打开 →', JSON.stringify(o1).slice(0, 100));
const [t1, ms1] = await waitLanded('open#1');
console.log(`① 打开后 ${ms1}ms 落地：标签数=${t1.length}`, t1.map((x) => `list=${x.listUrl.slice(0, 40)} href=${x.href.slice(0, 40)}`).join(' | '));

for (let i = 1; i <= 3; i++) {
  const h = await post('/login/harvest');
  const st = (await j('/login/window')) as { open?: boolean };
  console.log(`② harvest#${i} → total=${h.total} count=${h.count} fromProfile=${h.fromProfile} | 窗口 open=${st.open}`);
  await new Promise((r) => setTimeout(r, 2000));
}

const t2 = await tabsRetry('after harvest');
console.log(`   标签数=${t2.length}（harvest 不该改标签）`);

const o2 = await post('/login/window');
console.log('③ 再打开 →', JSON.stringify(o2).slice(0, 100));
await new Promise((r) => setTimeout(r, 4000));
const t3 = await tabsRetry('open#2');
console.log(`   标签数=${t3.length}（必须仍是 1）`, t3.map((x) => x.href.slice(0, 50)).join(' | '));

await j('/login/window', { method: 'DELETE' });
await new Promise((r) => setTimeout(r, 2000));
const h3 = await post('/login/harvest');
const st3 = (await j('/login/window')) as { open?: boolean; hasProfile?: boolean };
console.log(`④ 关窗后 harvest → ok=${h3.ok} fromProfile=${h3.fromProfile} total=${h3.total} | 窗口 open=${st3.open} hasProfile=${st3.hasProfile}`);
const o4 = await post('/login/window');
console.log('   关窗后重开 →', JSON.stringify(o4).slice(0, 100));
await new Promise((r) => setTimeout(r, 6000));
const t4 = await tabsRetry('open#3');
console.log(`   标签数=${t4.length}（必须仍是 1）`, t4.map((x) => x.href.slice(0, 50)).join(' | '));
console.log('done');
