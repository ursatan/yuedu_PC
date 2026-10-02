/**
 * `#214` 导入本地书交互完善 —— 浏览器级验收。
 *
 * 覆盖（每一条都对应一个用户可见的诉求）：
 *   ① **空书架也要能导入**：此前入口只在「有书」时渲染 ⇒ 清空书架后再也导不进来；
 *   ② **入口移到标题下方**：`我的书架 / 共 N 本` 之上不再并排按钮（旧形态在 230px 左栏里被挤成竖排换行）；
 *      判据用**几何**（标题底边 ≤ 按钮组顶边）而不是「看起来对了」；
 *   ③ **复用「加入书架」对话框**：点「＋ 导入本地书」弹出的是**同一个** `.ats-panel`（分组下拉 + ＋新建分组）；
 *   ④ **批量选择 + 去重**：插槽里的「选择本地书籍」可多选；重复挑同一文件不重复列出；
 *   ⑤ **确认才落库**：点「导入」前服务端一条都不该多；取消也不该多；
 *   ⑥ **归组**：导入的书要落进对话框里选中的分组（服务端 `group` 位不为 0）；
 *   ⑦ **`#215` 报错可读**：服务端**没有这条路由**时（bundle 落后）必须给可执行提示，
 *      而**不是**把 Fastify 的 `Not Found` 原样透给用户 —— 用 CDP `Fetch` 域伪造那个 404 来确定性地验。
 *
 * ⚠️ 会往服务端写数据 ⇒ **必须用临时 `YUEDU_DATA_DIR`** 起服务端（别打用户的 3000）：
 *   PORT=3411 YUEDU_DATA_DIR=tmp/e2e-214-xxx YUEDU_SERVER_DIR=apps/desktop YUEDU_BOOK_DIR=data/sources/book-482 \
 *     YUEDU_CMS_DIR=apps/server/sources/cms YUEDU_WEB_DIST=apps/web/dist node apps/desktop/server-bundle.mjs
 *   APP=http://127.0.0.1:3411 node scripts/probe-214-local-import.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9246;
const APP = process.env.APP ?? 'http://127.0.0.1:3411';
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

/* ---------------- 造测试用 txt（必须按真实小说规模：每章 >1000 字，否则被目录规则判成误识别） ------------- */

const FIX = path.resolve('tmp/probe214');
fs.mkdirSync(FIX, { recursive: true });
const body = (t) => `${t}\n` + '这是一段用来验证本地书导入的正文。'.repeat(70) + '\n';
const mkTxt = (name) => {
  const p = path.join(FIX, name);
  fs.writeFileSync(p, body('第一章 起点') + body('第二章 中途') + body('第三章 终点'), 'utf8');
  return p;
};
const F_ALPHA = mkTxt('测试书籍.txt');
const F_BETA = mkTxt('第二本书.txt');

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws;
let msgId = 0;
const pending = new Map();
/** `Fetch` 域拦截开关：置真时把 `/api/local-books/import` 伪造成「路由不存在」的 404 */
let fake404 = false;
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
/** 给 `input[type=file]` 塞文件（Chromium 会照常派发 change 事件） */
async function setFiles(selector, files) {
  const r = await send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(selector)})` });
  const objectId = r.result?.objectId;
  if (!objectId) throw new Error(`找不到文件输入框：${selector}`);
  await send('DOM.setFileInputFiles', { files, objectId });
}
const nav = async (hash, ms = 4000) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};
const clickText = (scope, re) => evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(scope)})]
    .find((x) => new RegExp(${JSON.stringify(re)}).test((x.textContent || '')));
  if (!el) return 'not-found';
  if (el.disabled) return 'disabled';
  el.click();
  return 'ok';
})()`);
const toastText = () => evaluate(
  `[...document.querySelectorAll('.toast-host .toast .txt')].map((x) => x.textContent).join(' | ')`,
);

const getJson = async (p) => (await fetch(`${APP}${p}`)).json();
const serverBooks = async () => (await getJson('/api/user/books')) ?? []; // /books 是**裸数组**
async function wipeServer() {
  for (const b of await serverBooks()) {
    await fetch(`${APP}/api/user/books?bookUrl=${encodeURIComponent(b.bookUrl)}`, { method: 'DELETE' });
  }
}
async function waitFor(fn, ms = 20_000, step = 250) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}
const put = (p, bodyObj) => fetch(`${APP}${p}`, {
  method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(bodyObj),
});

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
    // `#215`：把导入请求伪造成「Fastify 路由不存在」——服务端**这里本来有**这条路由，
    // 所以这条拦截是唯一能让该分支跑起来的手段（防空转见 ⑤ 之前的成功导入）。
    if (m.method === 'Fetch.requestPaused') {
      const { requestId, request } = m.params;
      if (fake404 && request.url.includes('/api/local-books/import')) {
        const payload = '{"message":"Route POST:/api/local-books/import not found","error":"Not Found","statusCode":404}';
        void send('Fetch.fulfillRequest', {
          requestId, responseCode: 404,
          responseHeaders: [{ name: 'content-type', value: 'application/json' }],
          body: Buffer.from(payload, 'utf8').toString('base64'),
        });
      } else {
        void send('Fetch.continueRequest', { requestId });
      }
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('DOM.enable');

  await wipeServer();
  check((await serverBooks()).length === 0, '前置：服务端书架为空（须用临时 YUEDU_DATA_DIR 起服务端）');

  /* ===== ① 空书架也要有导入入口 ===== */
  console.log('\n【① 空书架态：入口必须还在】');
  await nav('#/shelf', 3500);
  // ★ 首屏要等 bundle 装载完再读 DOM —— 固定 sleep 会在慢启动时读到「还没渲染」的假红
  const emptyReady = await waitFor(async () => evaluate(`!!document.querySelector('.empty-state')`), 20_000);
  check(!!emptyReady, '空态面板已渲染（`.empty-state`）');
  const emptyHas = await evaluate(`(() => {
    const btns = [...document.querySelectorAll('.empty-btns button')];
    return { n: btns.length, hasImport: btns.some((b) => (b.textContent || '').includes('导入本地书')) };
  })()`);
  check(emptyHas.hasImport, `空态按钮里有「＋ 导入本地书」（共 ${emptyHas.n} 枚）`);

  /* ===== ② 非空书架：入口在标题下方（几何判据） ===== */
  console.log('\n【② 非空书架：入口移到「我的书架 / 共 N 本」下方】');
  await put('/api/user/books', {
    bookUrl: 'https://seed.example.com/book/1', origin: 'https://seed.example.com', name: '种子书', type: 8,
  });
  await nav('#/shelf', 4000);
  const geo = await evaluate(`(() => {
    const head = document.querySelector('.bs-head');
    const title = document.querySelector('.bs-title');
    const tools = document.querySelector('.bs-tools');
    if (!head || !title || !tools) return { err: 'missing nodes' };
    const tr = title.getBoundingClientRect();
    const wr = tools.getBoundingClientRect();
    const btns = [...tools.querySelectorAll('button')];
    const rects = btns.map((b) => b.getBoundingClientRect());
    return {
      titleText: (title.textContent || '').replace(/\\s+/g, ' ').trim(),
      titleBottom: Math.round(tr.bottom), toolsTop: Math.round(wr.top),
      dirChildButtons: head.querySelectorAll(':scope > button').length,
      toolsButtons: btns.map((b) => (b.textContent || '').trim()),
      sameRow: rects.length === 2 ? Math.abs(Math.round(rects[0].top) - Math.round(rects[1].top)) <= 2 : false,
    };
  })()`);
  check(!geo.err, `结构齐全（${geo.err ?? 'ok'}）`);
  check(/我的书架/.test(geo.titleText ?? ''), `标题仍是「我的书架…」（实得「${geo.titleText}」）`);
  check(geo.titleBottom <= geo.toolsTop + 1, `★ 标题在按钮组**上方**（标题底 ${geo.titleBottom} ≤ 按钮组顶 ${geo.toolsTop}）`);
  check(geo.dirChildButtons === 0, `头部不再并排按钮（header 直接子 button = ${geo.dirChildButtons}，旧形态是 2）`);
  check(geo.toolsButtons?.length === 2, `按钮组恰好 2 枚（实得 ${JSON.stringify(geo.toolsButtons)}）`);
  check(geo.sameRow === true, '两枚按钮在**同一行**（顶边差 ≤2px）');
  check(
    (geo.toolsButtons ?? []).some((t) => t.includes('分组管理')) && (geo.toolsButtons ?? []).some((t) => t.includes('导入本地书')),
    '按钮组 = 「⚙ 分组管理」+「＋ 导入本地书」',
  );

  /* ===== ③ 点开＝复用「加入书架」对话框 ===== */
  console.log('\n【③ 点「＋ 导入本地书」＝复用「加入书架」对话框】');
  check((await clickText('.bs-tools button', '导入本地书')) === 'ok', '点开导入入口');
  const dlgOk = await waitFor(async () => evaluate(`!!document.querySelector('.ats-panel')`));
  check(!!dlgOk, '出现 `.ats-panel`（与「加入书架」同一个组件）');
  const dlg = await evaluate(`(() => {
    const p = document.querySelector('.ats-panel');
    if (!p) return { err: 'no panel' };
    return {
      title: (p.querySelector('.ats-head strong')?.textContent || '').trim(),
      confirm: (p.querySelector('.ats-foot .btn.primary')?.textContent || '').trim(),
      hasSelect: !!p.querySelector('.ats-body select'),
      optLabels: [...p.querySelectorAll('.ats-body select option')].map((o) => o.textContent.trim()),
      hasNewGroup: !!p.querySelector('.ats-new'),
      hasPick: [...p.querySelectorAll('button')].some((b) => (b.textContent || '').includes('选择本地书籍')),
    };
  })()`);
  check(dlg.title === '导入本地书', `对话框标题 = 导入本地书（实得「${dlg.title}」）`);
  check(dlg.confirm === '导入', `主按钮文案 = 导入（实得「${dlg.confirm}」）`);
  check(dlg.hasSelect === true, `有分组下拉（选项：${JSON.stringify(dlg.optLabels)}）`);
  check(dlg.hasNewGroup === true, '有「＋ 新建分组」按钮（复用，不另写一套）');
  check(dlg.hasPick === true, '有「📄 选择本地书籍」按钮（本次新增）');

  // 防空转：没挑文件就点「导入」⇒ 不关框、不落库
  const before0 = (await serverBooks()).length;
  check((await clickText('.ats-foot .btn.primary', '导入')) === 'ok', '未选文件直接点「导入」');
  await sleep(600);
  check(await evaluate(`!!document.querySelector('.ats-panel')`), '★ 对话框**没有**被关掉（让用户继续挑文件）');
  check((await toastText()).includes('请先点'), `给出提示（toast：${await toastText()}）`);
  check((await serverBooks()).length === before0, `★ 防空转：服务端一条都没多（${before0} → ${(await serverBooks()).length}）`);

  /* ===== ④ 批量选择 + 去重 + 新建分组 ===== */
  console.log('\n【④ 选文件（可多选 / 去重）+ 就地新建分组】');
  await setFiles('.ats-panel input[type=file]', [F_ALPHA, F_BETA]);
  const listed = await waitFor(async () => {
    const v = await evaluate(`[...document.querySelectorAll('.imp-item .imp-name')].map((x) => x.textContent.trim())`);
    return v?.length ? v : null;
  });
  check(!!listed, `两个文件都列出来了（实得 ${JSON.stringify(listed)}）`);
  check((listed ?? []).includes('测试书籍.txt') && (listed ?? []).includes('第二本书.txt'), '文件名正确');
  check(await evaluate(`document.querySelectorAll('.imp-item').length === 2`), '列表恰好 2 行');

  // 再挑一次同一个文件 ⇒ 不该重复列出（去重）
  await setFiles('.ats-panel input[type=file]', [F_ALPHA]);
  await sleep(400);
  check(await evaluate(`document.querySelectorAll('.imp-item').length === 2`), '★ 重复挑同一文件不重复列出（仍 2 行）');

  // 就地新建分组（复用「加入书架」的新建分组）
  check((await clickText('.ats-panel .ats-new', '新建分组')) === 'ok', '展开「＋ 新建分组」');
  await sleep(300);
  await evaluate(`(() => {
    const i = document.querySelector('.ats-create input');
    i.value = '本地书组';
    i.dispatchEvent(new Event('input', { bubbles: true }));
    return i.value;
  })()`);
  check((await clickText('.ats-create-foot button', '新建')) === 'ok', '点「新建」');
  const picked = await waitFor(async () => {
    const v = await evaluate(`(() => {
      const s = document.querySelector('.ats-body select');
      return s ? s.options[s.selectedIndex]?.textContent?.trim() ?? '' : '';
    })()`);
    return v && v.includes('本地书组') ? v : null;
  });
  check(!!picked, `★ 新建后下拉自动选中它（实得「${picked}」）`);

  /* ===== ⑤ 确认才落库 + 归组 ===== */
  console.log('\n【⑤ 点「导入」：落库 + 归入所选分组】');
  const beforeCount = (await serverBooks()).length;
  check((await clickText('.ats-foot .btn.primary', '导入')) === 'ok', '点「导入」');
  const gone = await waitFor(async () => evaluate(`!document.querySelector('.ats-panel')`));
  check(!!gone, '对话框关闭（进入上传）');
  const imported = await waitFor(async () => {
    const b = await serverBooks();
    return b.length === beforeCount + 2 ? b : null;
  });
  check(!!imported, `★ 服务端多出 2 本（${beforeCount} → ${(await serverBooks()).length}）`);
  const alpha = (imported ?? []).find((b) => b.name === '测试书籍');
  check(!!alpha, `书名从文件名解析出来：${JSON.stringify((imported ?? []).map((b) => b.name))}`);
  check(!!alpha && alpha.origin === 'loc_book', `origin = loc_book（实得 ${alpha?.origin}）`);
  check(!!alpha && (alpha.group ?? 0) > 0, `★ 已归入所选分组（group=${alpha?.group}，期望 >0）`);
  check(!alpha || alpha.bookUrl.startsWith('%00') || alpha.bookUrl.includes('%00'), `bookUrl 是转义后的主键（${alpha?.bookUrl?.slice(0, 40)}…）`);
  check((await toastText()).includes('已导入 2 本'), `toast 报告成功数（实得「${await toastText()}」）`);
  // 防空转：对话框里选中的分组真的是「本地书组」
  const groups = await (await fetch(`${APP}/api/user/groups`)).json();
  const gname = (groups.groups ?? []).map((g) => g.groupName);
  check(gname.includes('本地书组'), `★ 分组真的建到了服务端（${JSON.stringify(gname)}）`);

  /* ===== ⑥ 取消零副作用 ===== */
  console.log('\n【⑥ 取消：零副作用】');
  const beforeCancel = (await serverBooks()).length;
  check((await clickText('.bs-tools button', '导入本地书')) === 'ok', '再次打开导入对话框');
  await waitFor(async () => evaluate(`!!document.querySelector('.ats-panel')`));
  await setFiles('.ats-panel input[type=file]', [F_BETA]);
  await sleep(400);
  check(await evaluate(`document.querySelectorAll('.imp-item').length === 1`), '选中 1 个文件');
  check((await clickText('.ats-foot .btn', '取消')) === 'ok', '点「取消」');
  await waitFor(async () => evaluate(`!document.querySelector('.ats-panel')`));
  await sleep(800);
  check((await serverBooks()).length === beforeCancel, `★ 取消后服务端不多（${beforeCancel} → ${(await serverBooks()).length}）`);

  /* ===== ⑦ `#215`：路由不存在时报错必须可读 ===== */
  console.log('\n【⑦ #215 服务端没有这条路由 ⇒ 给可执行提示，而不是 Not Found】');
  await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/local-books/import*', requestStage: 'Request' }] });
  fake404 = true;
  check((await clickText('.bs-tools button', '导入本地书')) === 'ok', '打开导入对话框（本轮请求被伪造成 404）');
  await waitFor(async () => evaluate(`!!document.querySelector('.ats-panel')`));
  await setFiles('.ats-panel input[type=file]', [F_ALPHA]);
  await sleep(400);
  check((await clickText('.ats-foot .btn.primary', '导入')) === 'ok', '点「导入」');
  const hint = await waitFor(async () => {
    const t = await toastText();
    return t.includes('服务端') && t.includes('404') ? t : null;
  }, 12_000);
  check(!!hint, `★ 提示可执行（实得「${hint ?? await toastText()}」）`);
  check(!(hint ?? '').includes('Not Found'), '★ 不再把 Fastify 的「Not Found」原样透给用户');
  check((hint ?? '').includes('start-server.bat'), '提示里点名了该重启的东西');
  fake404 = false;
  await send('Fetch.disable');
} catch (e) {
  fail++;
  console.log('  ❌ 探针异常：', e.message);
} finally {
  console.log(`\n===== ${pass} 通过 / ${fail} 失败 =====`);
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
  process.exit(fail ? 1 : 0);
}
