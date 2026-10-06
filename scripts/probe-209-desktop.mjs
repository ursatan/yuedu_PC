/**
 * `#209` 桌面端端到端探针（**真 Electron**）：托盘 / 全局快捷键 / 双击 txt 打开阅读。
 *
 * ```
 * node scripts/probe-209-desktop.mjs
 * ```
 *
 * ## 为什么它必须「真跑」，而 `apps/desktop/tests/*` 不够
 * `tests/` 里的两条测试跑在**普通 node + Electron 桩**下（本机没有桌面会话，起不了 Electron），
 * 它们只能证明「我们的调用序列对不对」。本探针负责证明**系统真的照做了**：
 * · 托盘真的建起来了（主进程报告里 `tray.ok`，且它是**真 Electron**写的 —— `isElectron`）；
 * · 快捷键真的注册并被持有（`register()` 返回值 **与** `isRegistered()` 复核，两个判据）；
 * · 双击一个 txt ⇒ **服务端书架里真的多了一本 `loc_book`，且正文取得出来**。
 *
 * ## 隔离纪律（与基线同款）
 * 全程用**临时端口 + 临时数据目录 + 临时偏好文件**，绝不碰用户正在用的 3000；
 * `YUEDU_ALLOW_MULTI_INSTANCE=1` 是为了在用户**正开着桌面端**时也能起这个临时实例。
 *
 * ## 本仓库的「别把绿当通过」
 * 最后一条硬断言是「服务端书架里出现这本书 + index 0 正文非空」——
 * 只看「界面 toast 说导入成功」不算，因为那可能是导入失败但提示写错了。
 */
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DESKTOP = path.join(REPO_ROOT, 'apps', 'desktop');
const ELECTRON = path.join(DESKTOP, 'node_modules', 'electron', 'dist', 'electron.exe');

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail });
  process.stdout.write(`${ok ? '[ OK ]' : '[FAIL]'} ${name}${detail ? ' —— ' + detail : ''}\n`);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function canBind(port) {
  return new Promise((res) => {
    const s = net.createServer();
    s.once('error', () => res(false));
    s.listen(port, '127.0.0.1', () => s.close(() => res(true)));
  });
}
async function freePort(start) {
  for (let p = start; p < start + 60; p++) if (await canBind(p)) return p;
  throw new Error(`从 ${start} 起 60 个端口都被占用`);
}

/** 造一本「够像小说」的 txt：每章都要 > 1000 字，否则引擎会判成误识别、走兜底切分（`notes-local-book.md`） */
function makeBookText() {
  const parts = ['《探针用书》\n作者：探针\n\n'];
  for (let i = 1; i <= 4; i++) {
    parts.push(`第${'一二三四五六七八九十'[i - 1]}章 第 ${i} 章标题\n\n`);
    parts.push(('这一章用来验证双击打开后正文真的取得出来。'.repeat(20) + '\n').repeat(6));
    parts.push('\n');
  }
  return parts.join('');
}

/* ---------------- 极简 CDP 客户端（Node 22 自带 WebSocket） ---------------- */

async function cdpList(port) {
  const r = await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(5000) });
  return r.json();
}

function cdpEval(wsUrl, expression) {
  return new Promise((resolve, reject) => {
    let ws;
    try { ws = new WebSocket(wsUrl); } catch (e) { reject(new Error('WebSocket 不可用：' + e.message)); return; }
    const timer = setTimeout(() => { try { ws.close(); } catch { /* ignore */ } reject(new Error('CDP 超时（8s）')); }, 8000);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
    ws.onerror = () => { clearTimeout(timer); reject(new Error('CDP 连接失败')); };
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(String(ev.data)); } catch { return; }
      if (m.id !== 1) return;
      clearTimeout(timer);
      try { ws.close(); } catch { /* ignore */ }
      if (m.error) { reject(new Error(JSON.stringify(m.error))); return; }
      if (m.result?.exceptionDetails) { reject(new Error(m.result.exceptionDetails.text || '页面内表达式抛错')); return; }
      resolve(m.result?.result?.value);
    };
  });
}

/* ---------------- 主流程 ---------------- */

if (!fs.existsSync(ELECTRON)) {
  process.stdout.write(`找不到 Electron：${ELECTRON}\n先跑 \`pnpm install\`（或 \`pnpm --filter @yuedu/desktop install\`）。\n`);
  process.exit(2);
}
if (process.platform !== 'win32') {
  process.stdout.write('本探针目前只覆盖 Windows（托盘/注册表/文件关联都是 Windows 行为）。\n');
  process.exit(2);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-probe-209-'));
const dataDir = path.join(tmp, 'data');
const prefsFile = path.join(tmp, 'desktop-prefs.json');
const selfcheckFile = path.join(tmp, 'selfcheck.json');
const bookPath = path.join(tmp, '探针用书.txt');
fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(bookPath, makeBookText(), 'utf8');

const PORT = await freePort(3210);
const CDP = await freePort(9320);
process.stdout.write(`临时实例 PORT=${PORT} · CDP=${CDP}\n数据目录 ${dataDir}\n书文件 ${bookPath}\n\n`);

const env = { ...process.env };
// `ELECTRON_RUN_AS_NODE` 若被宿主导出，electron 会退化成普通 node（本项目 start-desktop.bat 也防这一手）
delete env.ELECTRON_RUN_AS_NODE;
Object.assign(env, {
  PORT: String(PORT),
  YUEDU_DATA_DIR: dataDir,
  YUEDU_DESKTOP_PREFS: prefsFile,
  YUEDU_SELFCHECK: selfcheckFile,
  YUEDU_SELFCHECK_GRACE_MS: '12000',
  YUEDU_ALLOW_MULTI_INSTANCE: '1',
});

const child = spawn(ELECTRON, ['.', `--remote-debugging-port=${CDP}`, bookPath], { cwd: DESKTOP, env, stdio: ['ignore', 'pipe', 'pipe'] });
let outBuf = '';
child.stdout?.on('data', (d) => { outBuf += String(d); });
child.stderr?.on('data', (d) => { outBuf += String(d); });

let report = null;
const t0 = Date.now();
while (Date.now() - t0 < 120000) {
  if (fs.existsSync(selfcheckFile)) {
    try { report = JSON.parse(fs.readFileSync(selfcheckFile, 'utf8')); break; } catch { /* 还在写 */ }
  }
  if (child.exitCode !== null) break;
  await sleep(400);
}

/* ---- L1：主进程侧的事实（自检报告） ---- */
check('Electron 起来了并写出自检报告', !!report, report ? '' : `120s 内没等到 ${selfcheckFile}；进程 exitCode=${child.exitCode}\n--- 主进程输出 ---\n${outBuf.slice(-3000)}`);
if (report) {
  check('★ 报告来自**真 Electron**（防空转：普通 node 也能写出这份 JSON）', report.isElectron === true, `versions=${JSON.stringify(report.versions)}`);
  check('托盘建起来了', report.tray?.ok === true, report.tray?.reason || '');
  check('全局快捷键生效（register 返回 true **且** isRegistered 复核为 true）',
    report.shortcut?.ok === true && report.shortcut?.held === true,
    `accelerator=${report.shortcut?.accelerator} ok=${report.shortcut?.ok} held=${report.shortcut?.held} ${report.shortcut?.reason || ''}`);
  check('启动参数里识别出待打开的书文件', (report.argvBookFiles || []).length === 1, JSON.stringify(report.argvBookFiles || []));
  check('渲染进程已握手（双击文件才有落地通道）', report.rendererReady === true);
  check('本机服务已被探针实例探到', report.serverPing === true, `PORT=${report.port}`);
  process.stdout.write(`\n偏好文件 ${report.prefsFile}\n程序 exe ${report.paths?.portableExe || report.paths?.exe}\n\n`);
}

/* ---- L2：界面侧（CDP） ---- */
let pageWs = null;
try {
  const targets = await cdpList(CDP);
  const page = (targets || []).find((t) => t.type === 'page' && String(t.url).includes(`:${PORT}`));
  pageWs = page?.webSocketDebuggerUrl || null;
  check('CDP 找到主窗口页面', !!pageWs, page ? String(page.url) : `未找到 url 含 :${PORT} 的页面（targets=${targets?.length ?? 0}）`);
} catch (e) {
  check('CDP 找到主窗口页面', false, e.message);
}

if (pageWs) {
  try {
    const isDesk = await cdpEval(pageWs, 'Boolean(window.yuedu && window.yuedu.isDesktop === true)');
    check('界面侧拿到桌面能力（window.yuedu.isDesktop === true）', isDesk === true);
    const shelf = await cdpEval(pageWs, `(() => {
      const p = window.__pinia; if (!p) return null;
      const r = p._s.get('reader'); if (!r) return null;
      return (r.bookShelf || []).map((b) => ({ name: b.name, sourceId: b.sourceId, origin: b.origin, key: b.key }));
    })()`);
    check('界面书架里出现了这本书', Array.isArray(shelf) && shelf.some((b) => String(b.name || '').includes('探针用书')), JSON.stringify(shelf));
  } catch (e) {
    check('界面侧断言', false, e.message);
  }
}

/* ---- L3：服务端（硬证据：真正落库 + 正文取得到） ---- */
try {
  const books = await fetch(`http://127.0.0.1:${PORT}/api/user/books`, { signal: AbortSignal.timeout(8000) }).then((r) => r.json());
  const list = books?.books || books?.items || [];
  const mine = list.filter((b) => String(b.origin) === 'loc_book' || String(b.originName || '').includes('探针用书'));
  check('★ 服务端书架里真的有这本本地书（`origin=loc_book`）', mine.length === 1, JSON.stringify(mine.map((b) => ({ bookUrl: b.bookUrl, name: b.name, origin: b.origin, originName: b.originName }))));
  const bookUrl = mine[0]?.bookUrl;
  if (bookUrl) {
    const ch = await fetch(`http://127.0.0.1:${PORT}/api/local-books/content?bookUrl=${encodeURIComponent(bookUrl)}&index=0`, { signal: AbortSignal.timeout(8000) }).then((r) => r.json());
    const paras = ch?.paragraphs || [];
    check('★ 第 1 章正文取得出来且非空（「能双击打开」的最终判据）', paras.length > 0 && String(paras.join('')).length > 200, `title=${ch?.title} 段落=${paras.length} 字数=${String(paras.join('')).length}`);
  } else {
    check('★ 第 1 章正文取得出来且非空（「能双击打开」的最终判据）', false, '没有 bookUrl，无法取正文');
  }
} catch (e) {
  check('服务端书架/正文查询', false, e.message);
}

/* ---- L4：设置页的「桌面端」分区真的渲染出来（CDP） ---- */
if (pageWs) {
  try {
    await cdpEval(pageWs, `(async () => { location.hash = '#/settings'; await new Promise(r => setTimeout(r, 400)); return true; })()`);
    const ui = await cdpEval(pageWs, `(() => {
      const nav = [...document.querySelectorAll('.settings-nav-item')].map((e) => e.textContent.trim());
      const item = [...document.querySelectorAll('.settings-nav-item')].find((e) => e.textContent.includes('桌面端'));
      if (item) item.click();
      return { nav, clicked: !!item };
    })()`);
    await sleep(600);
    const badge = await cdpEval(pageWs, `(() => {
      const t = document.querySelector('[data-desk-tray]');
      const s = document.querySelector('[data-desk-shortcut]');
      return { nav: [...document.querySelectorAll('.settings-nav-item')].map(e => e.textContent.trim()), tray: t && t.textContent.trim(), shortcutDraft: s && s.value };
    })()`);
    check('设置页出现「桌面端」分区（浏览器访问时不会出现）', (badge?.nav || []).includes('桌面端'), JSON.stringify(badge?.nav));
    check('分区里托盘显示为「就绪」', badge?.tray === '就绪', `tray=${badge?.tray}`);
  } catch (e) {
    check('设置页桌面端分区', false, e.message);
  }
}

/* ---------------- 收尾：只关我们自己记下的 PID ---------------- */
try { child.kill(); } catch { /* 可能已自己退了 */ }
if (child.pid) {
  await new Promise((res) => {
    const k = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    k.on('close', res);
    k.on('error', res);
  });
}

const failed = results.filter((r) => !r.ok);
process.stdout.write(`\n===== #209 桌面端探针：${results.length - failed.length}/${results.length} 通过 =====\n`);
if (failed.length) {
  process.stdout.write('未通过：\n' + failed.map((f) => `  · ${f.name}${f.detail ? '：' + f.detail : ''}`).join('\n') + '\n');
  process.stdout.write(`\n临时目录（保留现场，可查看）：${tmp}\n主进程日志末尾：\n${outBuf.slice(-2000)}\n`);
} else {
  process.stdout.write(`全部通过。临时目录：${tmp}（可删）\n`);
}
process.exit(failed.length ? 1 : 0);
