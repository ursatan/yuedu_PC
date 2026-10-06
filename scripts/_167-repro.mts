/**
 * `#167` 复现器：登录窗口「关窗 → 补读 → 重开」循环，**逐轮打印标签实况**。
 *
 * 为什么要单独写：`login-window.test.ts` 只在**全量跑**时偶发失败（单跑必过），
 * 单次复现概率低。这里把循环跑 N 轮、每轮都把「重开后有几个标签、分别是什么 URL、
 * 以及 `about:blank` 那个是在什么时候消失的」打出来 ⇒ 拿到**因果证据**再改代码，
 * 而不是照着猜测改（本仓铁律：不猜测、不虚构）。
 *
 * 用法：`node_modules/.bin/tsx scripts/_167-repro.mts [轮数]`
 */
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  browserProfileDir,
  closeLoginWindow,
  harvestLoginCookies,
  openLoginWindow,
  setBrowserProfileRoot,
} from '../apps/server/src/browser-login';

interface CdpMsg {
  id?: number;
  result?: {
    targetInfos?: Array<{ targetId: string; type: string; url: string }>;
    sessionId?: string;
    result?: { value?: unknown };
  };
}

/** 读**当前活着的调试端口**上的页面标签（不重试；失败就报错，避免掩盖时序） */
async function tabsOnce(profileDir: string): Promise<Array<{ id: string; href: string }>> {
  const actFile = join(profileDir, 'DevToolsActivePort');
  if (!existsSync(actFile)) return [];
  const lines = readFileSync(actFile, 'utf-8').split(/\r?\n/);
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
      const id = ++seq;
      const t = setTimeout(() => {
        pend.delete(id);
        rej(new Error(`CDP ${method} 超时`));
      }, 3000);
      pend.set(id, (m) => {
        clearTimeout(t);
        res(m);
      });
      ws.send(JSON.stringify({ id, method, params, ...(sid ? { sessionId: sid } : {}) }));
    });
  try {
    await new Promise<void>((res, rej) => {
      const t = setTimeout(() => rej(new Error('CDP 连接超时')), 3000);
      ws.addEventListener('open', () => {
        clearTimeout(t);
        res();
      });
      ws.addEventListener('error', () => {
        clearTimeout(t);
        rej(new Error('CDP 连接失败'));
      });
    });
    const out: Array<{ id: string; href: string }> = [];
    const tg = await call('Target.getTargets');
    for (const t of (tg.result?.targetInfos ?? []).filter((x) => x.type === 'page')) {
      const att = await call('Target.attachToTarget', { targetId: t.targetId, flatten: true });
      const rr = await call('Runtime.evaluate', { expression: 'location.href', returnByValue: true }, att.result?.sessionId ?? '');
      out.push({ id: t.targetId.slice(0, 6), href: String(rr.result?.result?.value ?? '?') });
    }
    return out;
  } finally {
    ws.close();
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function startSite(): Promise<{ server: Server; loginUrl: string }> {
  const server = createServer((req, res) => {
    if (req.url?.startsWith('/login')) {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'set-cookie': ['sid=SESSION-42; Path=/; Max-Age=3600', 'theme=dark; Path=/; Max-Age=3600'],
      });
      res.end('<html><body><h1>登录页</h1></body></html>');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<html><body>ok</body></html>');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return { server, loginUrl: `http://127.0.0.1:${port}/login` };
}

const rounds = Number(process.argv[2] || 4);
const root = mkdtempSync(join(tmpdir(), 'yuedu-167-'));
setBrowserProfileRoot(root);
const { server, loginUrl } = await startSite();
const sourceId = 'e2e-167';
const profileDir = browserProfileDir(sourceId);

try {
  for (let r = 1; r <= rounds; r += 1) {
    const t0 = Date.now();
    const o1 = await openLoginWindow({ sourceId, url: loginUrl, headless: true });
    const tabsA = await tabsOnce(profileDir).catch((e) => [{ id: 'ERR', href: String(e) }]);
    console.log(`\n=== 轮 ${r} ===`);
    console.log(`  ① 首次打开 ok=${o1.ok} reused=${o1.ok ? o1.reused : '-'} 耗时 ${Date.now() - t0}ms`);
    console.log(`     立即读标签(${tabsA.length})：`, JSON.stringify(tabsA));
    await sleep(600);
    const tabsA2 = await tabsOnce(profileDir).catch((e) => [{ id: 'ERR', href: String(e) }]);
    console.log(`     +600ms 再读(${tabsA2.length})：`, JSON.stringify(tabsA2));

    const h1 = await harvestLoginCookies(sourceId, ['127.0.0.1']);
    console.log(`  ② 会话内 harvest ok=${h1.ok} n=${h1.ok ? h1.cookies.length : '-'}`);

    await closeLoginWindow(sourceId);
    const t1 = Date.now();
    const h2 = await harvestLoginCookies(sourceId, ['127.0.0.1']);
    console.log(
      `  ③ 关窗后补读 ok=${h2.ok} fromProfile=${h2.ok ? String(h2.fromProfile) : '-'} n=${h2.ok ? h2.cookies.length : '-'} 耗时 ${Date.now() - t1}ms`,
    );

    const t2 = Date.now();
    const o3 = await openLoginWindow({ sourceId, url: loginUrl, headless: true });
    console.log(`  ④ 重开 ok=${o3.ok} reused=${o3.ok ? o3.reused : '-'} 耗时 ${Date.now() - t2}ms`);
    // ★ 密集轮询：看那个多出来的标签是「一开始就在、之后被我们关掉」还是「后来才冒出来」
    let firstBad = -1;
    for (let i = 0; i < 10; i += 1) {
      const t = await tabsOnce(profileDir).catch((e) => [{ id: 'ERR', href: String(e) }]);
      if (i === 0 || t.length !== 1 || firstBad < 0) {
        console.log(`     +${String(i * 80).padStart(4)}ms (${t.length})：${JSON.stringify(t)}`);
      }
      if (t.length !== 1 && firstBad < 0) firstBad = i;
      await sleep(80);
    }
    const tabsB2 = await tabsOnce(profileDir).catch((e) => [{ id: 'ERR', href: String(e) }]);
    const bad = tabsB2.length !== 1;
    console.log(`     终态(${tabsB2.length})：${JSON.stringify(tabsB2)}${bad ? '  ★★ 复现！' : '  ok'}`);

    await closeLoginWindow(sourceId);
  }
} finally {
  await closeLoginWindow(sourceId).catch(() => undefined);
  server.closeAllConnections?.();
  server.close();
  server.unref();
  await sleep(300);
  try {
    rmSync(root, { recursive: true, force: true });
  } catch {
    /* 句柄占用忽略 */
  }
}
