/**
 * `#245` 服务按钮靠右对齐 + `#246` 重启留在同一控制台
 *
 * 跑法：`node scripts/probe-245-246.mjs`（会自己起临时实例，不碰 3000）
 *
 * ## 为什么 #246 不用「重启端点 + curl」验
 * 这一条的行为**在服务端进程与它的父进程之间**（退出码 42 → bat 在同一窗口重跑）。
 * 只看 HTTP 响应只能证明「端点回了 ok」，证明不了「bat 真的接住了 42」。
 * ⇒ 这里用**一个仿 bat 的包装脚本**（`tmp/probe-245-246/runner.bat`）跑 bundle，
 *   它和真 bat 同一套逻辑（`if errorlevel 42` → 重跑），把 runner 的输出抓下来断言。
 *
 * ## 探针纪律（见 MEMORY「探针会改真数据」）
 * · 源目录用**副本**：本轮不写源，但沿用同一份保险（openDetail 会 markVerifyFailure）。
 * · 目录名带随机后缀、**不 rmSync**（拷来的 481 个源文件会撞上 safe-delete 拦截）。
 * · 断言前**等 DOM**（`window.__pinia` 出现 ≠ 子组件已渲染）。
 * · 模板字符串内部的注释里**不能有反引号**（会提前闭合模板）。
 * · `Runtime.evaluate(returnByValue)` 不能直接回对象 ⇒ JSON.stringify。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3487);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = 9423;
const REPO = path.resolve('.');

// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-245-246');
const BOOK_DIR = path.join(TMP, 'book-482');
const CMS_DIR = path.join(TMP, 'cms');
const RUNNER = path.join(TMP, 'runner.bat');
const RUNNER_LOG = path.join(TMP, 'runner.txt');
const KV = path.join(TMP, 'kv.json');

let pass = 0;
let fail = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  OK  ' + msg); }
  else { fail += 1; console.log('  FAIL ' + msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 找 Chromium —— 与 `probe-224-paged.mjs` 同一套定位（Playwright 下的 headless shell）。
 * 本机没装普通 Chrome，别去猜 `C:\Program Files\Google\Chrome\...`。
 */
function findChromium() {
  const env = process.env.YUEDU_CHROMIUM_PATH;
  if (env) return env;
  const home = process.env.USERPROFILE ?? process.env.HOME ?? '';
  const bases = [path.join(home, 'AppData/Local/ms-playwright'), path.join(home, '.cache/ms-playwright')];
  for (const base of bases) {
    if (!fs.existsSync(base)) continue;
    const dirs = fs.readdirSync(base).filter((d) => d.includes('headless')).sort().reverse();
    for (const d of dirs) {
      for (const sub of [
        'chrome-headless-shell-win64/chrome-headless-shell.exe',
        'chrome-headless-shell-win64/chrome.exe',
        'chrome-headless-shell-linux64/chrome-headless-shell',
        'chrome-headless-shell-mac-x64/chrome-headless-shell',
      ]) {
        const p = path.join(base, d, sub);
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return '';
}

// ---------------------------------------------------------------- CDP 客户端
let ws;
let msgId = 0;
const pending = new Map();
const events = [];
function send(method, params = {}, sessionId) {
  const id = ++msgId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
async function connect(port) {
  for (let i = 0; i < 80; i += 1) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(800) });
      const j = await r.json();
      return j.webSocketDebuggerUrl;
    } catch { await sleep(300); }
  }
  throw new Error('Chromium 没起来（CDP ' + port + '）');
}
async function evalJs(expr, sessionId) {
  const r = await send('Runtime.evaluate', {
    expression: expr,
    returnByValue: true,
    awaitPromise: true,
  }, sessionId);
  if (r.exceptionDetails) throw new Error('页面异常：' + JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result?.value;
}

async function main() {
  fs.mkdirSync(TMP, { recursive: true });
  fs.mkdirSync(BOOK_DIR, { recursive: true });
  fs.mkdirSync(CMS_DIR, { recursive: true });
  fs.writeFileSync(KV, '{}', 'utf8');
  // 源目录副本：探针万一触发 markVerifyFailure 也只改副本
  fs.cpSync(path.join(REPO, 'data/sources/book-482'), BOOK_DIR, { recursive: true });
  fs.cpSync(path.join(REPO, 'apps/server/sources/cms'), CMS_DIR, { recursive: true });

  /** 仿 start-server.bat 的重启托管（与真 bat 同一套判断） */
  fs.writeFileSync(RUNNER, [
    '@echo off',
    'cd /d ' + REPO,
    'set "PORT=' + PORT + '"',
    'set "YUEDU_DATA_DIR=' + TMP + '"',
    'set "YUEDU_KV_FILE=' + KV + '"',
    'set "YUEDU_BOOK_DIR=' + BOOK_DIR + '"',
    'set "YUEDU_CMS_DIR=' + CMS_DIR + '"',
    'set "YUEDU_COOKIES_FILE=' + path.join(TMP, 'cookies.json') + '"',
    // ★ 与真 bat 同名同义：让服务端走「bat 托管」那一档（退出码 42）
    'set "YUEDU_RESTART_BY_SHELL=1"',
    'set "RUNS=0"',
    ':run',
    'set /a RUNS+=1',
    'echo [runner] boot #%RUNS%',
    'node apps\\desktop\\server-bundle.mjs',
    'set "RC=%ERRORLEVEL%"',
    'echo [runner] exited rc=%RC% after %RUNS% boot(s)',
    'if "%RC%"=="42" goto :run',
    'echo [runner] final rc=%RC%',
    'exit /b %RC%',
    '',
  ].join('\r\n'), 'ascii');

  const runner = spawn('cmd.exe', ['/c', RUNNER], {
    cwd: REPO,
    env: { ...process.env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let runnerOut = '';
  runner.stdout.on('data', (d) => { runnerOut += String(d); });
  runner.stderr.on('data', (d) => { runnerOut += String(d); });

  // Chromium（探针要真浏览器：flex 几何与 CSS 变量在 HTTP 层量不出来）
  const profile = path.join(TMP, 'chrome-profile');
  const chrome = spawn(findChromium(), [
    `--remote-debugging-port=${CDP}`,
    '--headless=old', '--no-sandbox', '--disable-gpu',
    '--user-data-dir=' + profile,
    '--no-first-run', '--no-default-browser-check',
    '--window-size=1440,900',
    'about:blank',
  ], { stdio: 'ignore', windowsHide: true });

  try {
    // ---------------------------------------------------------- #245 右对齐
    console.log('\n【#245 服务按钮靠右对齐】');
    const wsUrl = await connect(CDP);
    ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data));
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id); pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
      } else if (m.method) events.push(m);
    });
    const { targetInfos } = await send('Target.getTargets');
    const page = targetInfos.find((t) => t.type === 'page');
    const { sessionId } = await send('Target.attachToTarget', { targetId: page.targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);
    await send('Page.navigate', { url: APP + '/#/settings' }, sessionId);
    for (let i = 0; i < 60; i += 1) {
      if (await evalJs('!!window.__pinia', sessionId)) break;
      await sleep(400);
    }
    for (let i = 0; i < 40; i += 1) {
      if (await evalJs('!!document.querySelector("[data-service-btn]")', sessionId)) break;
      await sleep(300);
    }
    await sleep(800);

    const geo = await evalJs(`(() => {
      const btn = document.querySelector('[data-service-btn]');
      const wrap = btn && btn.parentElement;
      const footer = document.querySelector('.nav-footer');
      if (!btn || !wrap || !footer) return { ok: false };
      const fb = footer.getBoundingClientRect();
      const wb = wrap.getBoundingClientRect();
      const bb = btn.getBoundingClientRect();
      const cs = getComputedStyle(wrap);
      return {
        ok: true,
        wrapTag: wrap.tagName + '.' + wrap.className,
        wrapIsFlexItem: getComputedStyle(footer).display === 'flex',
        marginLeft: cs.marginLeft,
        // 关键量：wrapper 右边缘 与 footer 内容右边缘 的距离。
        // padding 是 14px，所以「靠右对齐」= 这个差值 ≈ padding（而不是 0 或几十 px）。
        gapRight: Math.round(fb.right - paddingOf(footer) - wb.right),
        footerPadRight: paddingOf(footer),
        wrapW: Math.round(wb.width),
        btnW: Math.round(bb.width),
        // 断言用：wrapper 是不是 footer 里最靠右的可见子元素
        lastChildRight: Math.round(fb.right - paddingOf(footer)),
        othersRight: [...footer.children]
          .filter(el => el !== wrap && el.offsetParent !== null && !el.classList.contains('sync-tag'))
          .map(el => Math.round(fb.right - paddingOf(footer) - el.getBoundingClientRect().right)),
      };
      function paddingOf(el) { return parseFloat(getComputedStyle(el).paddingRight) || 0; }
    })()`, sessionId);

    check(geo?.ok === true, '找到 .nav-footer 里的服务按钮与它的 dropdown 包装');
    check(geo?.wrapIsFlexItem === true, '.nav-footer 是 flex 容器（所以 auto margin 生效）');
    check(String(geo?.marginLeft) === 'auto' || parseFloat(geo?.marginLeft) > 0,
      `margin-left 落在 dropdown 包装上（实测 ${geo?.marginLeft}）而不是里面的按钮上`);
    // 靠右判据：按钮右边缘到 footer 内容右边缘的差 <= 2px
    check(geo?.gapRight !== undefined && geo.gapRight <= 2,
      `按钮右边缘贴住 footer 内容右边缘（差 ${geo?.gapRight}px，padding ${geo?.footerPadRight}px）`);
    check(geo?.othersRight?.every((d) => d >= (geo?.gapRight ?? 0)) !== false,
      `它是 footer 里最靠右的元素（其他子元素距右 ${JSON.stringify(geo?.othersRight)}）`);

    // ---------------------------------------------------------- #246 重启
    console.log('\n【#246 重启留在同一控制台（退出码 42 由 bat 接住）】');
    /**
     * 进程身份从 `<DATA_DIR>/server.pid` 读（服务端每次启动重写它）。
     * ⚠️ `/api/diag` **没有** pid 字段 —— 别指望从那儿拿（我第一版就写错了）。
     */
    const readPid = () => {
      try { return Number(JSON.parse(fs.readFileSync(path.join(TMP, 'server.pid'), 'utf8')).pid) || 0; }
      catch { return 0; }
    };
    const pidBefore = readPid();
    check(pidBefore > 0, `重启前读得到自己的 pid（${pidBefore}，来自 data/server.pid）`);

    const before = await evalJs(`(async () => {
      const r = await fetch('/api/system/restart', { method: 'POST' });
      return r.ok;
    })()`, sessionId);
    check(before === true, '重启端点返回 2xx（先回响应再退出）');

    // runner 应在同一进程里 boot 第二次；轮询输出
    let booted2 = false;
    for (let i = 0; i < 60; i += 1) {
      if (/boot #2/.test(runnerOut)) { booted2 = true; break; }
      await sleep(500);
    }
    check(/exited rc=42/.test(runnerOut),
      '服务端以退出码 42 退出（而不是 0/1 —— bat 用它区分「请重启我」）');
    check(booted2, 'runner（= bat）在**同一窗口/同一进程**里重新拉起了服务');
    check(!/EADDRINUSE/.test(runnerOut), '重启过程没有端口冲突（EADDRINUSE）报错');

    // 服务真的回来了
    let back = false;
    let pidAfter = 0;
    for (let i = 0; i < 60; i += 1) {
      try {
        const r = await fetch(APP + '/api/diag', { signal: AbortSignal.timeout(900) });
        if (r.ok) { back = true; pidAfter = readPid(); break; }
      } catch {}
      await sleep(500);
    }
    check(back, '重启后服务在新进程里正常响应（/api/diag 200）');
    check(!/boot #3/.test(runnerOut), '只重启了一次（没有反复重启的循环 —— 退出码用错会这样）');

    // ★ 防空转断言：光「服务能响应」可能只是旧进程没退出干净 ⇒ 必须证明**进程换了**。
    check(pidAfter !== 0 && pidAfter !== pidBefore,
      `进程确实换了（server.pid ${pidBefore} → ${pidAfter}，两者都非 0）—— 证明「服务回来了」不是旧进程没退出`);

    // 停止服务，验证「关窗口真能停服务」这条承诺
    const stopped = await evalJs(`(async () => {
      try { const r = await fetch('/api/system/shutdown', { method: 'POST' }); const j = await r.json(); return j.ok === true; }
      catch (e) { return false; }
    })()`, sessionId);
    check(stopped === true, '停止端点可用（bat 托管下不该像 Electron 那样拒停）');
    let down = false;
    for (let i = 0; i < 40; i += 1) {
      try { await fetch(APP + '/api/diag', { signal: AbortSignal.timeout(700) }); } catch { down = true; break; }
      await sleep(300);
    }
    check(down, '停止后端口不再响应（关窗口 = 真停服务，这句承诺成立了）');
    // ★ 轮询等 runner 收尾：stop 后进程要跑完 close/SQLite 收尾才打印那行，
    //   立刻查会得到「还没打印」的假失败（与上一轮 PID 文件那个坑同类）。
    let finalRc = '';
    for (let i = 0; i < 40; i += 1) {
      const m = runnerOut.match(/\[runner\] final rc=(\d+)/);
      if (m) { finalRc = m[1]; break; }
      await sleep(300);
    }
    check(finalRc === '0',
      `runner 以 rc=${finalRc || '(未打印)'} 收尾（非 42 ⇒ 停止服务不会误触发重启循环）`);
  } catch (e) {
    console.log('\n  探针自身异常：' + (e instanceof Error ? e.message : String(e)));
    if (runnerOut) console.log('---- runner 输出 ----\n' + runnerOut.slice(-3000));
    fail += 1;
  } finally {
    try { runner.kill(); } catch {}
    try { chrome.kill(); } catch {}
  }

  console.log(`\n—— 结果：${pass} 通过 / ${fail} 失败 ——`);
  if (runnerOut) {
    fs.writeFileSync(RUNNER_LOG, runnerOut, 'utf8');
    console.log('runner 输出已落盘：' + RUNNER_LOG);
  }
  process.exit(fail ? 1 : 0);
}

main();
