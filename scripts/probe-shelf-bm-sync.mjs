/**
 * 书架 / 书签「localStorage → 服务端」同步策略的**浏览器级验收**（Phase 1.4 / `#66`）。
 *
 * 为什么必须浏览器级：这几条都由**页面启动时**触发（`main.ts` 的 `hydrateX()` 顺序、
 * `reader.ts` 的本地回填与 `mergeLocalExtras`），纯 Node 单测（`apps/web/tests/server-sync.test.ts`）
 * 只能验规约，验不到「真的跑在页面里」。
 *
 * 覆盖：
 *   ① **一次性搬迁**（服务端空 + 本地有）⇒ 书架与书签都推上服务端，且本地保留；
 *   ② **服务端为准 + 本地扩展字段回填**：契约里**没有**的三项
 *      （`lastChapter.payload` / `progressSec` / `durationSec`）必须从本地缓存回填 ——
 *      不回填的话「继续阅读」会从「精确命中章节」降级、影视续播进度归零，而界面上看不出来；
 *   ③ **「未对齐前不许推送」的闸门**：本地有一条**遗留条目**（没有 `key`，启动时会触发补算并
 *      `saveShelf()`）而服务端另有数据 ⇒ 那次写入必须被拦下，**服务端不能被覆盖**；
 *   ④ 书签同理：8 个契约字段上服务端，本仓扩展的 `sourceId` 由本地缓存回填。
 *
 * ⚠️ 服务端必须用**临时 `YUEDU_DATA_DIR`** 起（探针会往里面写数据，别打用户那份）：
 *   PORT=3407 YUEDU_DATA_DIR=tmp/e2e-xxx ... node apps/desktop/server-bundle.mjs &
 *   APP=http://127.0.0.1:3407 node scripts/probe-shelf-bm-sync.mjs
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9241;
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
const nav = async (hash, ms = 4500) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};

const getJson = async (p) => (await fetch(`${APP}${p}`)).json();
const serverBooks = async () => (await getJson('/api/user/books')) ?? []; // /books 是**裸数组**
const serverBookmarks = async () => (await getJson('/api/user/bookmarks')).bookmarks ?? [];

/** 清空服务端两份数据（探针要在干净状态上跑；临时数据目录，安全） */
async function wipeServer() {
  for (const b of await serverBooks()) {
    await fetch(`${APP}/api/user/books?bookUrl=${encodeURIComponent(b.bookUrl)}`, { method: 'DELETE' });
  }
  for (const m of await serverBookmarks()) {
    await fetch(`${APP}/api/user/bookmarks?time=${m.time}`, { method: 'DELETE' });
  }
}
async function waitFor(fn, ms = 15_000, step = 300) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}

/* ---------------- 造数据 ---------------- */

const K = 'https://s1.example.com\u0000https://s1.example.com/book/1';
/**
 * 契约里的主键形态 = `encodeItemKey(K)`：本仓 `itemKey` 的分隔符是 `\u0000`，
 * 而 `node:sqlite` **读回时在第一个 NUL 处截断**（实测见 `utils/user-map.ts` 的 `encodeItemKey`）
 * ⇒ 上服务端前必须转义成 `%00`。探针按「转义后的形态」与服务端对话。
 */
const K_URL = K.replace(/\u0000/g, '%00');
const localBook = (key, extra = {}) => ({
  key,
  sourceId: 'https://s1.example.com',
  payload: { bookUrl: 'https://s1.example.com/book/1' },
  title: '本地书',
  author: '作者甲',
  kind: 'book',
  group: 4,
  lastIdx: 2,
  updatedAt: 1700000000000,
  latestChapterTime: 1690000000000,
  totalChapterNum: 100,
  canUpdate: true,
  lastCheckCount: 2,
  ...extra,
});
/** 遗留形态：**没有 `key`** ⇒ 页面启动时会触发「补算 key」并 `saveShelf()`（= 闸门必须拦下的那次写入） */
const legacyBook = (key, extra = {}) => {
  const { key: _drop, ...rest } = localBook(key, extra);
  return rest;
};

const SEED_BOOKMARK = {
  time: 1700000000123,
  sourceId: 'https://s1.example.com',
  bookName: '本地书',
  bookAuthor: '作者甲',
  chapterIndex: 2,
  chapterPos: 120,
  chapterName: '第 3 章',
  bookText: '第 3 章',
  content: '选中一句话',
};

const put = (p, body, method = 'PUT') =>
  fetch(`${APP}${p}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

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

  await wipeServer();
  check((await serverBooks()).length === 0, '前置：服务端书架为空（请用临时 YUEDU_DATA_DIR 起服务端）');

  /* ================= ① 一次性搬迁（书架 + 书签） ================= */
  console.log('\n【① 一次性搬迁】服务端空 + 本地有数据');
  await nav('#/shelf', 3500);
  await evaluate(`localStorage.setItem('yuedu-bookshelf', ${JSON.stringify(JSON.stringify([localBook(K)]))})`);
  await evaluate(`localStorage.setItem('yuedu-bookmarks', ${JSON.stringify(JSON.stringify([SEED_BOOKMARK]))})`);
  await nav('#/shelf', 4500);

  const bMigrated = await waitFor(async () => {
    const b = await serverBooks();
    return b.length === 1 ? b : null;
  });
  check(!!bMigrated, `服务端收到 1 本书（实得 ${(await serverBooks()).length}）`);
  check(!!bMigrated && bMigrated[0].bookUrl === K_URL, `bookUrl = itemKey 转义后（实得 ${bMigrated?.[0]?.bookUrl?.slice(0, 48)}）`);
  check(!!bMigrated && bMigrated[0].name === '本地书', `name 映射正确（实得 ${bMigrated?.[0]?.name}）`);
  check(
    bMigrated?.[0]?.durChapterTitle == null,
    '未读过的书 durChapterTitle 为 null（不拿 lastChapter/latestChapterTitle 顶）',
  );
  const localAfter = await evaluate(`JSON.parse(localStorage.getItem('yuedu-bookshelf')||'[]')`);
  check(localAfter.length === 1, `搬迁后**本地保留**（实得 ${localAfter.length} 本）`);

  const mMigrated = await waitFor(async () => {
    const m = await serverBookmarks();
    return m.length === 1 ? m : null;
  });
  check(!!mMigrated, `服务端收到 1 条书签（实得 ${(await serverBookmarks()).length}）`);
  check(
    !!mMigrated && Object.keys(mMigrated[0]).length === 8,
    `书签恰好 8 个契约字段（实得 ${mMigrated ? Object.keys(mMigrated[0]).length : 0}：${mMigrated ? Object.keys(mMigrated[0]).join(',') : ''}）`,
  );
  check(
    !!mMigrated && !('sourceId' in mMigrated[0]),
    '本仓扩展字段 sourceId **没有**被塞进契约（塞了就是造第二份真相源）',
  );

  /* ================= ② 服务端为准 + 本地扩展字段回填 ================= */
  console.log('\n【② 服务端为准 + 回填契约里没有的字段】');
  // 本地缓存：同一本书，带**契约里没有**的章节 payload 与影视播放进度
  const withExtras = localBook(K, {
    lastChapter: { title: '第 3 章', payload: { chapterUrl: 'https://s1.example.com/c/3' } },
    progressSec: 42,
    durationSec: 100,
  });
  await nav('#/shelf', 3000);
  await evaluate(`localStorage.setItem('yuedu-bookshelf', ${JSON.stringify(JSON.stringify([withExtras]))})`);
  // 服务端：同一本书（章节标题一致）+ 另一本只存在于服务端的书
  await put('/api/user/books', {
    bookUrl: K_URL, origin: 'https://s1.example.com', name: '服务端书', type: 8,
    durChapterTitle: '第 3 章', durChapterIndex: 2, durChapterTime: 1700000000000,
  });
  await put('/api/user/books', {
    bookUrl: 'https://s2.example.com/book/9', origin: 'https://s2.example.com', name: '只在服务端', type: 8,
  });
  await nav('#/shelf', 4500);

  const localMerged = await waitFor(async () => {
    const l = await evaluate(`JSON.parse(localStorage.getItem('yuedu-bookshelf')||'[]')`);
    return l.length === 2 ? l : null;
  });
  check(!!localMerged, `刷新后本地被服务端**整体覆盖**（服务端 2 本 ⇒ 本地 2 本，实得 ${(localMerged ?? []).length}）`);
  const kRow = (localMerged ?? []).find((x) => x.key === K);
  check(!!kRow, '服务端那本 K 在本地找到');
  check(
    kRow?.lastChapter?.payload?.chapterUrl === 'https://s1.example.com/c/3',
    `★ lastChapter.payload 从本地缓存**回填**（契约里没有这个字段）：${JSON.stringify(kRow?.lastChapter?.payload)}`,
  );
  check(kRow?.progressSec === 42, `★ progressSec 从本地缓存回填（影视续播用）：${kRow?.progressSec}`);
  check(kRow?.durationSec === 100, `★ durationSec 从本地缓存回填：${kRow?.durationSec}`);
  check(
    !!kRow && kRow.title === '服务端书',
    `非扩展字段以**服务端为准**（title 应被覆盖成「服务端书」，实得「${kRow?.title}」）`,
  );

  /* ================= ③ 闸门：未对齐前的本地写入不得覆盖服务端 ================= */
  console.log('\n【③ 闸门】遗留条目（无 key）在启动时触发写入 ⇒ 必须被拦下');
  await wipeServer();
  await put('/api/user/books', {
    bookUrl: 'https://s3.example.com/book/7', origin: 'https://s3.example.com', name: '服务端既有', type: 8,
  });
  await nav('#/shelf', 3000);
  await evaluate(`localStorage.setItem('yuedu-bookshelf', ${JSON.stringify(JSON.stringify([legacyBook(K)]))})`);
  await nav('#/shelf', 4500); // 启动时：补算 key → saveShelf()（被闸门拦）→ hydrate（服务端为准）

  const afterGate = await serverBooks();
  check(
    afterGate.length === 1 && afterGate[0].bookUrl === 'https://s3.example.com/book/7',
    `服务端仍只有它自己那条（实得 ${afterGate.length} 条：${afterGate.map((b) => b.name).join('/')}）`,
  );
  check(
    !afterGate.some((b) => b.bookUrl === K_URL),
    '★ 启动瞬间的本地写入**没有**被推到服务端（闸门生效，否则这里会多出本地那本）',
  );

  /* ================= ④ 书签：服务端为准 + sourceId 回填 ================= */
  console.log('\n【④ 书签：服务端为准 + sourceId 回填】');
  // 服务端：与本地同 time 的一条（应回填 sourceId）+ 只存在于服务端的一条（sourceId 应为空）
  await put('/api/user/bookmarks', {
    time: SEED_BOOKMARK.time, bookName: '本地书', bookAuthor: '作者甲', chapterIndex: 2,
    chapterPos: 120, chapterName: '第 3 章', bookText: '第 3 章', content: '服务端版本',
  });
  await put('/api/user/bookmarks', {
    time: 1700000000999, bookName: '另一本', bookAuthor: '', chapterIndex: 0,
    chapterPos: 0, chapterName: '第 1 章', bookText: '第 1 章', content: '',
  });
  await nav('#/shelf', 3000);
  await evaluate(`localStorage.setItem('yuedu-bookmarks', ${JSON.stringify(JSON.stringify([SEED_BOOKMARK]))})`);
  await nav('#/shelf', 4500);

  const localMarks = await waitFor(async () => {
    const l = await evaluate(`JSON.parse(localStorage.getItem('yuedu-bookmarks')||'[]')`);
    return l.length === 2 ? l : null;
  });
  check(!!localMarks, `刷新后本地被服务端覆盖（服务端 2 条 ⇒ 本地 2 条，实得 ${(localMarks ?? []).length}）`);
  const same = (localMarks ?? []).find((m) => m.time === SEED_BOOKMARK.time);
  const only = (localMarks ?? []).find((m) => m.time === 1700000000999);
  check(same?.sourceId === 'https://s1.example.com', `★ 本机认得的书签回填了 sourceId：${JSON.stringify(same?.sourceId)}`);
  check(same?.content === '服务端版本', `内容以服务端为准（实得「${same?.content}」）`);
  check(only?.sourceId === '', `本机不认得的书签 sourceId 为空串（本次没拿到服务端的隐私数据）：${JSON.stringify(only?.sourceId)}`);

  /* ================= ⑤ 页面里的写入 ⇒ 真的推到服务端 ================= */
  console.log('\n【⑤ 页面写入 → 服务端】管理模式「⛔ 禁止更新」（改 canUpdate）');
  await wipeServer();
  await nav('#/shelf', 3000);
  await evaluate(`localStorage.setItem('yuedu-bookshelf', ${JSON.stringify(JSON.stringify([localBook(K)]))})`);
  await nav('#/shelf', 4500);
  const seedOk = await waitFor(async () => ((await serverBooks()).length === 1 ? true : null));
  check(!!seedOk, '前置：搬迁完成（服务端 1 本，canUpdate 默认 true）');

  // 管理 → 全选 → 禁止更新（都是真实 DOM 点击，Vue 的 @click 收的是真事件）
  const step = async (fn) => {
    const r = await evaluate(fn);
    await sleep(400);
    return r;
  };
  const e1 = await step(`(() => {
    const b = [...document.querySelectorAll('.bm-btn')].find((x) => /管理/.test(x.textContent || ''));
    if (!b) return 'no-manage-btn'; b.click(); return 'ok';
  })()`);
  check(e1 === 'ok', `点开管理模式（${e1}）`);
  const e2 = await step(`(() => {
    const cb = document.querySelector('.bs-all input[type=checkbox]');
    if (!cb) return 'no-checkbox'; cb.click(); return 'ok';
  })()`);
  check(e2 === 'ok', `全选（${e2}）`);
  const e3 = await step(`(() => {
    const b = [...document.querySelectorAll('.bs-bbtn')].find((x) => (x.textContent || '').includes('禁止更新'));
    if (!b) return 'no-btn'; if (b.disabled) return 'disabled'; b.click(); return 'ok';
  })()`);
  check(e3 === 'ok', `点「⛔ 禁止更新」（${e3}）`);

  const pushed = await waitFor(async () => {
    const b = await serverBooks();
    return b.length === 1 && b[0].canUpdate === false ? b : null;
  });
  check(
    !!pushed,
    `★ 页面里的改动**已推到服务端**（服务端 canUpdate=${(await serverBooks())[0]?.canUpdate}，期望 false）`,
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
