/**
 * 悦读桌面端（Electron 封装）
 * 启动流程：探测内置服务(3000) → 未启动则拉起 bundle server → 就绪后开窗加载。
 * 加固：服务日志落盘 server.log；加载失败显示离线页并自动重试；崩溃自动重启服务。
 */
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, ipcMain, session, shell } = require('electron');
// 启动期崩溃落盘（桌面端黑屏时排查用）
process.on('uncaughtException', (e) => {
  try { require('node:fs').appendFileSync(path.join(os.tmpdir(), 'yuedu-main-crash.log'), new Date().toISOString() + ' ' + String(e && e.stack || e) + String.fromCharCode(10)); } catch { /* ignore */ }
});
process.on('unhandledRejection', (e) => {
  try { require('node:fs').appendFileSync(path.join(os.tmpdir(), 'yuedu-main-crash.log'), new Date().toISOString() + ' [rejection] ' + String(e && e.stack || e) + String.fromCharCode(10)); } catch { /* ignore */ }
});
const { spawn } = require('node:child_process');
const http = require('node:http');

const PORT = Number(process.env.PORT ?? 3000);
const URL_BASE = `http://127.0.0.1:${PORT}`;
const REPO_ROOT = path.resolve(__dirname, '..', '..');
// 惰性求值：普通 node 直接 require 本文件时 app 为 undefined（语法检查场景）
let __logFile;
function logFile() {
  if (!__logFile) {
    try { __logFile = path.join(app.getPath('userData'), 'server.log'); } catch { __logFile = path.join(__dirname, 'server.log'); }
  }
  return __logFile;
}
let serverProc = null;
let mainWindow = null;

function log(...a) {
  const line = `[${new Date().toISOString()}] ${a.join(' ')}\n`;
  try { fs.appendFileSync(logFile(), line); } catch { /* ignore */ }
  process.stdout.write(line);
}

function ping() {
  return new Promise((resolve) => {
    const req = http.get(`${URL_BASE}/api/engines`, { timeout: 1200 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

async function waitReady(maxMs = 30000) {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    if (await ping()) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

// ---------------------------------------------------------------------------
// WebViewProvider 渲染桥：server（子进程）经本地 HTTP 口请求真渲染。
// java.webView 类源在此获得 JS 渲染后的 HTML（Legado 安卓侧等价系统 WebView）。
// 并发限流 2 + 单次 20s 硬超时 + 渲染缓冲 1.5s（JS 拉数据后取 HTML）。
// ---------------------------------------------------------------------------
const RENDER_CONCURRENCY = 2;
let renderPort = 0;
let renderActive = 0;
const renderQueue = [];

function renderPage(url) {
  return new Promise((resolve) => {
    const run = () => {
      renderActive++;
      let settled = false;
      const win = new BrowserWindow({
        width: 1280,
        height: 800,
        show: false,
        webPreferences: { contextIsolation: true, backgroundThrottling: false },
      });
      const finish = (html) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { win.destroy(); } catch { /* already gone */ }
        renderActive--;
        const next = renderQueue.shift();
        if (next) next();
        resolve(html || '');
      };
      const timer = setTimeout(() => finish(''), 20000);
      win.webContents.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36');
      win.webContents.once('did-finish-load', () => {
        // JS 渲染缓冲：SPA/异步拉数据的页面常见 0.5~1.5s 才出内容
        setTimeout(() => {
          win.webContents
            .executeJavaScript('document.documentElement.outerHTML')
            .then((html) => finish(html))
            .catch(() => finish(''));
        }, 1500);
      });
      win.webContents.once('did-fail-load', (_e, code, desc) => {
        if (code === -3) return; // ABORTED：重定向中触发，等 did-finish-load
        finish('');
      });
      win.loadURL(url).catch(() => finish(''));
    };
    if (renderActive < RENDER_CONCURRENCY) run();
    else renderQueue.push(run);
  });
}

function startRenderBridge() {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    const target = u.searchParams.get('url');
    if (!target || !/^https?:\/\//i.test(target)) {
      res.writeHead(400).end('bad url');
      return;
    }
    renderPage(target)
      .then((html) => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(html);
      })
      .catch(() => {
        res.writeHead(502).end('');
      });
  });
  server.listen(0, '127.0.0.1', () => {
    renderPort = server.address().port;
    log('渲染桥就绪 127.0.0.1:' + renderPort);
  });
  server.unref();
}

function startServer() {
  // 打包态：资源在 resourcesPath（extraResources）；开发态：仓库相对路径
  const isPackaged = app.isPackaged;
  const bookDir = isPackaged
    ? path.join(process.resourcesPath, 'book-482')
    : path.join(REPO_ROOT, 'data', 'sources', 'book-482');
  const cmsDir = isPackaged
    ? path.join(process.resourcesPath, 'cms')
    : path.join(REPO_ROOT, 'apps', 'server', 'sources', 'cms');
  const webDist = isPackaged
    ? path.join(process.resourcesPath, 'web-dist')
    : path.join(REPO_ROOT, 'apps', 'web', 'dist');
  const env = {
    ...process.env,
    PORT: String(PORT),
    // `#225`: mark the server as shell-managed so /api/system/restart only exits
    // (the watchdog below respawns it) instead of spawning a second copy.
    YUEDU_MANAGED_BY_SHELL: '1',
    YUEDU_SERVER_DIR: __dirname,
    // Cookie 持久化：开发态入仓库 data/；打包态入 userData（便携临时目录随删随走，不能放）
    YUEDU_COOKIES_FILE: isPackaged
      ? path.join(app.getPath('userData'), 'cookies.json')
      : path.join(REPO_ROOT, 'data', 'cookies.json'),
  };
  if (fs.existsSync(bookDir)) env.YUEDU_BOOK_DIR = bookDir;
  if (fs.existsSync(cmsDir)) env.YUEDU_CMS_DIR = cmsDir;
  if (fs.existsSync(webDist)) env.YUEDU_WEB_DIST = webDist;
  if (renderPort) env.YUEDU_RENDER_PORT = String(renderPort);

  // 服务日志落盘（黑屏/崩溃时可查 server.log）
  const out = fs.openSync(logFile(), 'a');
  const spawnOpts = { cwd: REPO_ROOT, env, stdio: ['ignore', out, out], windowsHide: true, detached: false };
  // 打包态 spawn 的相对定位基 = bundle 所在目录（asar 解包目录）

  // 优先用打包好的单文件 server（esbuild ESM bundle，jsdom 内联、零外部文件依赖）。
  // 打包态无系统 node → 用 electron 自身 Node 22（ELECTRON_RUN_AS_NODE=1）。
  const bundle = isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'server-bundle.mjs')
    : path.join(__dirname, 'server-bundle.mjs');
  if (fs.existsSync(bundle)) {
    const nodeExe = isPackaged ? process.execPath : (process.env.YUEDU_NODE_EXE ?? 'node');
    const spawnEnv = isPackaged ? { ...spawnOpts.env, ELECTRON_RUN_AS_NODE: '1' } : spawnOpts.env;
    serverProc = spawn(nodeExe, [bundle], { ...spawnOpts, env: spawnEnv });
  } else {
    const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
    serverProc = spawn(pnpm, ['--filter', '@yuedu/server', 'start'], spawnOpts);
  }
  log('server 已启动 pid=' + serverProc.pid);
  // 崩溃自动重启（窗口还开着就拉起，保住阅读会话）
  serverProc.on('exit', (code) => {
    serverProc = null;
    log('server 退出码', code);
    setTimeout(() => {
      if (!serverProc && BrowserWindow.getAllWindows().length > 0) {
        log('自动重启 server…');
        startServer();
      }
    }, 3000);
  });
}

async function ensureServer() {
  if (await ping()) {
    // 复用外部/已有服务：经内部端点把渲染桥注册给它
    void registerRenderer();
    return;
  }
  startServer();
  if (!(await waitReady())) {
    log('内置服务启动失败（详见 server.log）');
  }
  void registerRenderer();
}

// 离线兜底页：服务未就绪时显示，服务就绪后由**主进程**换回应用。
// ★ `#155`：从 `data:text/html` 改为**真实文件** —— data: URL 是不透明 origin，
//   页面里的 fetch 会带 `Origin: null`，逼得服务端 CORS 白名单必须留 'null'
//   （而不透明 origin 可由「父页面嵌 data: iframe」伪造 ⇒ 安全残余风险）。
//   现在页面**零脚本零请求**，轮询搬进主进程（startOfflineWatch）⇒ CORS 的 'null' 特例已删除。
const OFFLINE_FILE = path.join(__dirname, 'offline.html');
try {
  fs.writeFileSync(
    OFFLINE_FILE,
    `<!doctype html><html><head><meta charset="utf-8"><title>悦读 · 启动中</title>
<style>body{font-family:system-ui;background:#0f172a;color:#e2e8f0;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}
.box{text-align:center}.bar{width:220px;height:4px;background:#334155;border-radius:2px;margin:16px auto;overflow:hidden}
.bar i{display:block;width:40%;height:100%;background:#6366f1;border-radius:2px;animation:s 1.2s infinite}@keyframes s{0%{transform:translateX(-100%)}100%{transform:translateX(260%)}}
small{color:#64748b}</style></head>
<body><div class="box"><h2>悦读 · 服务启动中…</h2><div class="bar"><i></i></div>
<small>日志：apps/desktop/server.log</small></div></body></html>`,
    'utf8',
  );
} catch (e) {
  log('离线页写盘失败（offline.html）：', String((e && e.message) || e));
}
const OFFLINE_URL = 'file:///' + OFFLINE_FILE.replace(/\\/g, '/');

// 轮询在**主进程**做：服务就绪 ⇒ 主进程主动把窗口换回应用（页面自己不发任何请求）。
// 与旧页一致：每 2s 一次、120s 后放弃（服务真起不来时别无限打扰）。
let offlineWatch = null;
function startOfflineWatch() {
  if (offlineWatch) return;
  const t0 = Date.now();
  offlineWatch = setInterval(async () => {
    if (await ping()) {
      clearInterval(offlineWatch);
      offlineWatch = null;
      log('服务就绪 ⇒ 从离线页回到应用');
      mainWindow?.loadURL(URL_BASE).catch(() => {});
    } else if (Date.now() - t0 > 120000) {
      clearInterval(offlineWatch);
      offlineWatch = null;
      log('离线页轮询超时（120s），停止自动重试（重启应用可再试）');
    }
  }, 2000);
}
function showOffline() {
  mainWindow?.loadURL(OFFLINE_URL).catch(() => {});
  startOfflineWatch();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    title: '悦读 · EngineHub',
    autoHideMenuBar: true,
    show: false,
    webPreferences: { contextIsolation: true, preload: path.join(__dirname, 'preload.js') },
  });
  mainWindow.loadURL(URL_BASE).catch(() => showOffline());
  mainWindow.once('ready-to-show', () => mainWindow.show());
  // 加载失败（服务中途挂掉）→ 离线页轮询，服务恢复自动回到应用
  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
    // ★ `#155`：file:// 离线页自身的加载失败不得再触发重载（防循环）
    if (isMain && !String(url).startsWith('file://')) showOffline();
  });
  // 外链走系统浏览器（阅读站广告/跳转不污染桌面窗口）
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(URL_BASE)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.on('closed', () => { mainWindow = null; if (offlineWatch) { clearInterval(offlineWatch); offlineWatch = null; } });
}

// 登录窗：打开源的 loginUrl，用户手动登录后点「完成」→ 收集该域 Cookie 返回
// 离线页触发：确保服务在跑（看门狗只管自己 spawn 的，复用场景失效后由此兜底）
ipcMain.handle('yuedu:ensure-server', async () => {
  if (!serverProc && !(await ping())) startServer();
  return { ok: await waitReady(8000) };
});

ipcMain.handle('yuedu:login', async (_e, payload) => {
  const { sourceId, url, bookSourceUrl } = payload || {};
  let loginTarget = url;

  // ① 先问服务端：能跑的纯 HTTP 登录脚本（loginKind=js）直接由服务端执行，桌面端不必开窗。
  //    顺带拿到服务端解析出的登录页 URL（url / config-url 形态，含源阅式 JSON 配置）。
  if (sourceId) {
    try {
      const base = `${URL_BASE}/api/sources/${encodeURIComponent(sourceId)}/login`;
      const info = await fetch(base, { signal: AbortSignal.timeout(5000) }).then((r) => r.json());
      if (info && info.url) loginTarget = info.url;
      if (info && info.kind === 'js') {
        const r = await fetch(base, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
          signal: AbortSignal.timeout(30000),
        }).then((x) => x.json());
        if (r && r.ok) return { ok: true, cookie: r.cookie, via: 'server' };
        // 服务端跑不通（缺凭据/脚本报错/引擎判定需浏览器）→ 继续走浏览器窗
        log(`[login] 服务端登录未成功：${(r && r.message) || '未知'}，转浏览器窗`);
      }
    } catch (e) {
      log(`[login] 服务端登录探测失败：${e && e.message}`);
    }
  }

  // ② 需要浏览器：loginUrl 可能是 JS 函数串（Legado 支持自定义登录逻辑）——无法直接打开时退回源站首页
  if (!/^https?:\/\//i.test(loginTarget)) loginTarget = bookSourceUrl || '';
  if (!loginTarget) return { ok: false, error: 'loginUrl 非 URL 且源无 bookSourceUrl' };
  const loginWin = new BrowserWindow({
    width: 1100,
    height: 800,
    title: '登录 · 完成后点击右上角按钮',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true },
  });
  await loginWin.loadURL(loginTarget);
  return new Promise((resolve) => {
    let settled = false;
    const finish = async () => {
      if (settled) return;
      settled = true;
      try {
        const targetUrl = loginWin.webContents.getURL();
        const host = new URL(targetUrl).hostname;
        const prefix = host.split('.').slice(-2).join('.'); // 例：b.faloo.com → faloo.com
        const cookies = await loginWin.webContents.session.cookies.get({});
        const cookieStr = cookies
          .filter((c) => (c.domain || '').includes(prefix))
          .map((c) => `${c.name}=${c.value}`)
          .join('; ');
        loginWin.destroy();
        resolve({ ok: true, cookie: cookieStr });
      } catch (e) {
        loginWin.destroy();
        resolve({ ok: false, error: String(e) });
      }
    };
    // 注入右上角「完成登录」悬浮按钮（同域页面内执行）
    const inject = () => {
      loginWin.webContents
        .executeJavaScript(
          `(function(){if(document.getElementById('yuedu-done'))return;` +
          `var b=document.createElement('button');b.id='yuedu-done';b.textContent='✓ 完成登录';` +
          `b.style.cssText='position:fixed;top:10px;right:10px;z-index:999999;padding:8px 16px;background:#6366f1;color:#fff;border:none;border-radius:6px;font-size:14px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.4)';` +
          `b.onclick=function(){window.close && 0; document.title='YUEDU_LOGIN_DONE';};` +
          `document.body.appendChild(b);})()`,
        )
        .catch(() => {});
    };
    inject();
    loginWin.webContents.on('did-navigate', inject);
    loginWin.webContents.on('page-title-updated', (_e, title) => {
      if (title === 'YUEDU_LOGIN_DONE') finish();
    });
    loginWin.on('closed', () => finish());
  });
});

app.whenReady().then(async () => {
  startRenderBridge();
  log('app 启动');
  await ensureServer();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  // 我们自己拉起的服务随窗口退出；复用的外部服务保持运行
  if (serverProc) serverProc.kill();
  app.quit();
});
