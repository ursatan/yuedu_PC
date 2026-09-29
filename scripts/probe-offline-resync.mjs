/**
 * 阶段 1.5（`#143`）**离线可见 + 服务端恢复后自动重传**的浏览器级验收。
 *
 * 为什么必须浏览器级：这两件事的触发点都在**页面里**（`main.ts` 的 `sync.start()`、
 * `MainLayout` 的底部指示、`reader.ts` 的推送热路径）。纯 Node 单测
 * （`apps/web/tests/sync-state.test.ts`）只能验规约。
 *
 * ## 怎么模拟「服务端不可达」而不去动服务端
 * 用 CDP 的 `Network.setBlockedURLs` 只挡 `/api/user/*` —— 页面里那几个 fetch 会直接失败
 * （`req()` 捕获后抛 `UserDataError(status=0)`，即「不可达」），而**服务端进程照常在跑**，
 * 探针自己（Node 侧）也照样能读写它。比「杀掉服务端再重启」可控得多：
 * 不用管端口占用、不用等启动、失败时状态也干净。
 *
 * ## 断言链（缺一条就不是完整的「断网可用」）
 *  ① 正常时**没有**指示器（别一直挂着东西占地方）；
 *  ② 断网后页面里改数据 ⇒ 指示器出现且写明「离线」+「待同步」+ 本地留了 `pendingSync` 标记；
 *  ③ 恢复网络 ⇒ **不用刷新页面**，指示器自己消失（自动重传，≤1 个心跳周期）；
 *  ④ ★ **服务端真的收到了那次改动** —— 否则「指示器消失」可能只是标记被清掉了。
 *     （这条是防空转断言：只有 ①③ 的话，把重传整个删掉也能过。）
 *
 * 用法（服务端必须用**临时 `YUEDU_DATA_DIR`**）：
 *   PORT=3407 YUEDU_DATA_DIR=tmp/e2e-xxx YUEDU_BOOK_DIR=data/sources/book-482 … node server-bundle.mjs
 *   APP=http://127.0.0.1:3407 node scripts/probe-offline-resync.mjs
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9245;
const APP = process.env.APP ?? 'http://127.0.0.1:3407';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const check = (ok, msg) => {
  if (ok) { pass++; console.log('  ✅', msg); } else { fail++; console.log('  ❌', msg); }
};

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws;
let msgId = 0;
const pending = new Map();
function send(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result?.value;
}
const nav = async (hash, ms = 5000) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};
async function waitFor(fn, ms = 20_000, step = 300) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}

const getJson = async (p) => (await fetch(`${APP}${p}`)).json();
const serverBooks = async () => (await getJson('/api/user/books')) ?? []; // /books 是**裸数组**

const K = 'https://s1.example.com\u0000https://s1.example.com/book/1';
const localBook = (extra = {}) => ({
  key: K,
  sourceId: 'https://s1.example.com',
  payload: { bookUrl: 'https://s1.example.com/book/1' },
  title: '离线测试书',
  author: '作者甲',
  kind: 'book',
  group: 0,
  lastIdx: 0,
  updatedAt: 1700000000000,
  canUpdate: true,
  ...extra,
});

/** 底部指示器（`navMode=wide` 才渲染；默认就是 wide） */
const TAG = `(() => {
  const t = document.querySelector('.nav-footer .sync-tag');
  return t ? (t.textContent || '').replace(/\\s+/g, ' ').trim() : null;
})()`;
const DOT_BAD = `!!document.querySelector('.nav-footer .dot.bad')`;
const PENDING_FLAG = `localStorage.getItem('yuedu-bookshelf-pending')`;
/** 管理模式「⛔ 禁止更新」——一个真实的页面写入路径（改 book.canUpdate） */
const writeStep = (what) => {
  if (what === 'manage') return `(() => {
    const b = [...document.querySelectorAll('.bm-btn')].find((x) => /管理/.test(x.textContent || ''));
    if (!b) return 'no-manage-btn'; b.click(); return 'ok';
  })()`;
  if (what === 'all') return `(() => {
    const cb = document.querySelector('.bs-all input[type=checkbox]');
    if (!cb) return 'no-checkbox'; cb.click(); return 'ok';
  })()`;
  return `(() => {
    const b = [...document.querySelectorAll('.bs-bbtn')].find((x) => (x.textContent || '').includes('禁止更新'));
    if (!b) return 'no-btn'; if (b.disabled) return 'disabled'; b.click(); return 'ok';
  })()`;
};

try {
  let info;
  for (let i = 0; i < 40; i += 1) {
    try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  if (!info) throw new Error('chrome 未就绪');
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');

  /* 干净起点：服务端清空 + 页面只放一本本地书（触发一次性搬迁） */
  for (const b of await serverBooks()) {
    await fetch(`${APP}/api/user/books?bookUrl=${encodeURIComponent(b.bookUrl)}`, { method: 'DELETE' });
  }
  await nav('#/shelf');
  await evaluate(`localStorage.setItem('yuedu-bookshelf', ${JSON.stringify(JSON.stringify([localBook()]))})`);
  await nav('#/shelf', 5000);
  const seeded = await waitFor(async () => ((await serverBooks()).length === 1 ? true : null));
  check(!!seeded, '前置：搬迁完成（服务端 1 本）');

  /* ---------- ① 正常时不该有指示器 ---------- */
  console.log('\n【① 服务端可达且无待同步：不该出现指示器】');
  const tag0 = await evaluate(TAG);
  check(tag0 === null, `指示器不存在（实得 ${JSON.stringify(tag0)}）`);
  check(!(await evaluate(DOT_BAD)), '底部状态点是「在线」');

  /* ---------- ② 断网 → 页面写入 ⇒ 离线 + 待同步 ---------- */
  console.log('\n【② 挡掉 /api/user/* 后写入：指示器要出现并写明「离线 + 待同步」】');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['*api/user*'] });
  // 让页面确实感知到「不可达」：先手动触发一次写入
  const s1 = await evaluate(writeStep('manage'));
  await sleep(500);
  const s2 = await evaluate(writeStep('all'));
  await sleep(400);
  check(s1 === 'ok' && s2 === 'ok', `进入管理模式并全选（${s1}/${s2}）`);
  const s3 = await evaluate(writeStep('push'));
  await sleep(1500);
  check(s3 === 'ok', `点「⛔ 禁止更新」触发一次真实写入（${s3}）`);

  const tagBad = await waitFor(async () => (await evaluate(TAG)) ?? null, 12_000, 300);
  check(!!tagBad, `★ 指示器出现了（实得 ${JSON.stringify(tagBad)}）`);
  check(!!tagBad && /离线/.test(tagBad), `★ 文案写明「离线」（实得「${tagBad}」）`);
  check(!!tagBad && /待同步/.test(tagBad), `★ 并且说明有待同步的数据（实得「${tagBad}」）`);
  check(!!tagBad && /书架/.test(tagBad), `★ 指出是哪个实体（实得「${tagBad}」）`);
  check(await evaluate(DOT_BAD), '底部状态点变成「离线」');
  check((await evaluate(PENDING_FLAG)) === '1', '本地留下了 pendingSync 标记（重启页面也能续传）');
  const offlineServer = (await serverBooks())[0];
  check(offlineServer?.canUpdate === true, `此刻服务端还是旧值（canUpdate=${offlineServer?.canUpdate}，说明确实没推上去）`);

  /* ---------- ③ 恢复 ⇒ 自动重传（不刷新页面） ---------- */
  console.log('\n【③ 恢复网络：不用刷新页面，指示器应自己消失（自动重传）】');
  await send('Network.setBlockedURLs', { urls: [] });
  const t0 = Date.now();
  const cleared = await waitFor(async () => ((await evaluate(TAG)) === null ? true : null), 35_000, 500);
  check(!!cleared, `★ 指示器自动消失（耗时 ${Math.round((Date.now() - t0) / 1000)}s，≤1 个心跳周期 15s 左右）`);

  /* ---------- ④ ★ 防空转：服务端必须真的收到了那次改动 ---------- */
  const after = await waitFor(async () => {
    const b = (await serverBooks())[0];
    return b && b.canUpdate === false ? b : null;
  }, 15_000, 400);
  check(
    !!after,
    `★★ 服务端已收到离线期间的那次改动（canUpdate=${(await serverBooks())[0]?.canUpdate}，期望 false）` +
      ' —— 这条才是「真的重传了」，否则把重传删掉也能通过 ①③',
  );
  check((await evaluate(PENDING_FLAG)) === null, 'pendingSync 标记已清除');
  check(!(await evaluate(DOT_BAD)), '底部状态点回到「在线」');
} catch (e) {
  fail++;
  console.log('  ❌ 探针异常：', e.message);
} finally {
  console.log(`\n===== ${pass} 通过 / ${fail} 失败 =====`);
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
  process.exit(fail ? 1 : 0);
}
