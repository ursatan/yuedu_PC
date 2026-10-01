/**
 * 书架分组「localStorage → 服务端」同步策略的**浏览器级验收**（Phase 1.4 / #66）。
 *
 * 为什么要浏览器级：策略的两条主路径都由**页面启动时**触发（`main.ts` 调 `hydrateGroups()`），
 * 纯 Node 单测只能验规约（见 `apps/web/src/utils/server-sync.test.ts`），验不到「真的跑在页面里」。
 *
 * 本探针覆盖：
 *   ① **一次性搬迁** —— 服务端为空 + 本地有数据 ⇒ 本地推上服务端，且**本地保留**；
 *   ② **服务端为准** —— 服务端有数据（探针直接 PUT 一条）⇒ 刷新后**本地缓存被服务端覆盖**；
 *   （③ 离线保持本地 / ④ pendingSync 重传 由 Node 单测覆盖，见上面的 test 文件）
 *
 * 用法（服务端必须是**临时数据目录**起的，别打用户那份）：
 *   APP=http://127.0.0.1:3407 node tmp/probe-groups-sync.mjs
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9239;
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
const nav = async (hash, ms = 4000) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};

/** 读服务端分组（走信封：路由返回 `{total, groups}`） */
const serverGroups = async () => {
  const r = await fetch(`${APP}/api/user/groups`);
  const j = await r.json();
  return j.groups ?? [];
};
/** 轮询到条件满足（页面 hydrate 是异步的，必须等落定） */
async function waitFor(fn, ms = 12_000, step = 300) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}

const SEED = [
  { groupId: 1, groupName: '在看', order: 1, show: true, bookSort: 2 },
  { groupId: 2, groupName: '网文', order: 2, show: true, bookSort: -1 },
];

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

  // ---- 前置：确认服务端是**空的**（临时数据目录）----
  const before = await serverGroups();
  check(before.length === 0, `前置：服务端分组为空（实得 ${before.length}）——请用临时 YUEDU_DATA_DIR 起服务端`);

  // ---- ① 一次性搬迁 ----
  console.log('\n【① 一次性搬迁】服务端空 + 本地有数据');
  await nav('#/shelf', 3500);
  await evaluate(`localStorage.setItem('yuedu-shelf-groups', ${JSON.stringify(JSON.stringify(SEED))})`);
  await nav('#/shelf', 3500); // reload ⇒ store 从 localStorage 初始化，main.ts 再触发 hydrate

  const migrated = await waitFor(async () => {
    const g = await serverGroups();
    return g.length === 2 ? g : null;
  });
  check(!!migrated, `服务端收到 2 个分组（实得 ${(await serverGroups()).length}）`);
  check(
    !!migrated && migrated.some((g) => g.groupId === 1 && g.groupName === '在看') &&
      migrated.some((g) => g.groupId === 2 && g.groupName === '网文'),
    `搬迁内容正确：${JSON.stringify((migrated ?? []).map((g) => [g.groupId, g.groupName]))}`,
  );
  check(
    !!migrated && migrated.every((g) => g.groupId === 1 || g.groupId === 2),
    '搬迁是「按 groupId upsert」，没有多出别的分组',
  );
  const localAfterMigrate = await evaluate(`JSON.parse(localStorage.getItem('yuedu-shelf-groups')||'[]')`);
  check(localAfterMigrate.length === 2, `搬迁后**本地保留**（实得 ${localAfterMigrate.length} 个）`);

  // ---- ② 服务端为准 ----
  console.log('\n【② 服务端为准】服务端有数据 ⇒ 刷新后本地被覆盖');
  const put = await fetch(`${APP}/api/user/groups`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ groupId: 4, groupName: '服务端新增' }),
  });
  check(put.ok, `探针直接 PUT 一条服务端分组（HTTP ${put.status}）`);
  await nav('#/shelf', 3500);

  const localAfterServer = await waitFor(async () => {
    const l = await evaluate(`JSON.parse(localStorage.getItem('yuedu-shelf-groups')||'[]')`);
    return l.some((g) => g.groupId === 4) ? l : null;
  });
  check(!!localAfterServer, `刷新后本地缓存出现服务端那条（id=4）：${JSON.stringify((localAfterServer ?? []).map((g) => g.groupId))}`);
  check(
    !!localAfterServer && localAfterServer.length === 3,
    `本地被服务端**整体覆盖**（服务端 3 条 ⇒ 本地 3 条，实得 ${(localAfterServer ?? []).length}）`,
  );
} catch (e) {
  fail++;
  console.log('  ❌ 探针异常：', e.message);
} finally {
  console.log(`\n===== ${pass} 通过 / ${fail} 失败 =====`);
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
  process.exit(fail ? 1 : 0);
}
