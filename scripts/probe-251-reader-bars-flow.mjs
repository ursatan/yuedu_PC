/**
 * `#251` **更多菜单可交互 / 页眉页脚回归文档流（文字不再透上来）** 的探针。
 *
 * ## 用户 2026-10-04 二次报告的两条
 * 1. 「点击更多按钮后，鼠标无法滑入弹出的按钮列表，鼠标一动菜单就消失……像有东西遮挡」
 *    ⇒ `#250` 回归：`.se-head` 与 `.se-scroll` 同为 `z-index:1`，DOM 靠后的 `.se-scroll`
 *      把菜单悬垂进滚动区的下半截盖住了 ⇒ 命中测试落在滚动区 ⇒ `.rd-more` 的 mouseleave 触发。
 * 2. 「页眉页脚透明后，正文区域文字会透上来……四块区域应该类似块级区域，
 *    页眉和页脚中间挤着内容区域，视觉上固定不动，只有正文区域滚动」
 *    ⇒ `#250` 用滚动容器的 padding 预留空间 —— **padding 会随内容滚走**，根本挡不住。
 *      `#251` 让页眉/页脚回归文档流占真实高度，正文格是唯一滚动容器、被自己的
 *      `overflow:auto` 裁剪 ⇒ 正文物理上进不了页眉/页脚的盒子。
 *
 * ## ★ 防空转断言
 * · A 组：先证明「菜单**几何上确实悬垂进滚动区**」（旧 bug 的遮挡路径真实存在），
 *   再证明「菜单中点的 elementFromPoint 命中菜单自身」+ **真实 CDP 鼠标事件**
 *   （mouseMoved → mousePressed → mouseReleased）能点开「按钮显示设置」。
 *   只用 el.click() 是假的：它绕过命中测试，遮住了也照样「点得动」。
 * · B 组：先证明「正文确实长得放不下（scrollHeight ≫ clientHeight）且滚动了」
 *   —— 否则「文字没透上来」可能只是正文太短根本没滚到页眉底下。
 *   再做两条几何拼接断言（页眉下沿 == 正文格上沿、页脚上沿 == 正文格下沿）
 *   和两条命中断言（滚到中段后，页眉/页脚中心的 elementFromPoint 命中栏位自身而非正文文字）。
 *
 * 探针纪律：临时实例（换端口 + 独立数据目录）；模板字符串内部注释里不能有反引号。
 */
import { spawn } from 'node:child_process';
import { pageSrc } from './_page.mjs';
import * as PG from './pages/probe-251-reader-bars-flow.mjs';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3498);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = 9442;
const REPO = path.resolve('.');

// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-251');
let pass = 0, fail = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  OK  ' + msg); }
  else { fail += 1; console.log('  FAIL ' + msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ws, msgId = 0;
const pending = new Map();
function send(method, params = {}, sessionId) {
  const id = ++msgId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
async function evalJs(expr, sessionId) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
  if (r.exceptionDetails) throw new Error('页面异常：' + JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result?.value;
}
function findChromium() {
  const env = process.env.YUEDU_CHROMIUM_PATH;
  if (env) return env;
  const home = process.env.USERPROFILE ?? process.env.HOME ?? '';
  for (const base of [path.join(home, 'AppData/Local/ms-playwright'), path.join(home, '.cache/ms-playwright')]) {
    if (!fs.existsSync(base)) continue;
    for (const d of fs.readdirSync(base).filter((x) => x.includes('headless')).sort().reverse()) {
      for (const sub of ['chrome-headless-shell-win64/chrome-headless-shell.exe', 'chrome-headless-shell-win64/chrome.exe']) {
        const p = path.join(base, d, sub);
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return '';
}

async function main() {
  fs.mkdirSync(TMP, { recursive: true });
  const BOOK_DIR = path.join(TMP, 'book-482');
  const CMS_DIR = path.join(TMP, 'cms');
  fs.mkdirSync(BOOK_DIR, { recursive: true });
  fs.mkdirSync(CMS_DIR, { recursive: true });
  fs.cpSync(path.join(REPO, 'data/sources/book-482'), BOOK_DIR, { recursive: true });
  fs.cpSync(path.join(REPO, 'apps/server/sources/cms'), CMS_DIR, { recursive: true });
  fs.writeFileSync(path.join(TMP, 'kv.json'), '{}', 'utf8');

  const srvLog = path.join(TMP, 'server.txt');
  const out = fs.openSync(srvLog, 'a');
  const server = spawn(process.execPath, [path.join(REPO, 'apps/desktop/server-bundle.mjs')], {
    cwd: REPO,
    env: {
      ...process.env, PORT: String(PORT), YUEDU_DATA_DIR: TMP,
      YUEDU_KV_FILE: path.join(TMP, 'kv.json'), YUEDU_BOOK_DIR: BOOK_DIR,
      YUEDU_CMS_DIR: CMS_DIR, YUEDU_COOKIES_FILE: path.join(TMP, 'cookies.json'),
    },
    stdio: ['ignore', out, out],
  });
  const chrome = spawn(findChromium(), [
    `--remote-debugging-port=${CDP}`, '--headless=old', '--no-sandbox', '--disable-gpu',
    '--user-data-dir=' + path.join(TMP, 'chrome-profile'),
    '--no-first-run', '--no-default-browser-check', '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });

  try {
    // ★ 就绪门限给足：冷启动加载 479 书源（实测 >32s，见 #250 探针注释）
    let up = false;
    for (let i = 0; i < 300; i += 1) {
      try { const r = await fetch(APP + '/api/diag', { signal: AbortSignal.timeout(900) }); if (r.ok) { up = true; break; } } catch {}
      await sleep(400);
    }
    if (!up) throw new Error('实例没起来：\n' + (fs.readFileSync(srvLog, 'utf8').slice(-1200) || '(空)'));
    check(true, '临时实例已启动（端口 ' + PORT + '，不碰 3000）');

    let wsUrl = '';
    for (let i = 0; i < 80; i += 1) {
      try { wsUrl = (await (await fetch(`http://127.0.0.1:${CDP}/json/version`, { signal: AbortSignal.timeout(800) })).json()).webSocketDebuggerUrl; if (wsUrl) break; } catch {}
      await sleep(300);
    }
    ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data));
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id); pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
      }
    });
    const { targetInfos } = await send('Target.getTargets');
    const { sessionId } = await send('Target.attachToTarget', {
      targetId: targetInfos.find((t) => t.type === 'page').targetId, flatten: true,
    });
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);
    // ★ 把视口压小（900x560）：demo 源章节不长，1440x1000 下正文一屏就装下（scrollRatio≈1）
    //   ⇒ B 组「文字透上来」根本没机会发生，断言全是假通过。压小视口强制长文滚动。
    await send('Emulation.setDeviceMetricsOverride', {
      width: 900, height: 560, deviceScaleFactor: 1, mobile: false,
    }, sessionId);
    await send('Page.navigate', { url: APP + '/#/' }, sessionId);
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia', sessionId)) break; await sleep(400); }
    if (!(await evalJs('!!window.__pinia', sessionId))) throw new Error('应用没挂载');

    const opened = await evalJs(pageSrc(PG.frag, sessionId));
    check(opened?.hasChapter === true, 'demo 源进正文成功');
    for (let i = 0; i < 30; i += 1) {
      if (await evalJs('!!document.querySelector(".se-body")', sessionId)) break;
      await sleep(300);
    }

    /* ============ A. 更多菜单：可滑入、可点击（真实鼠标事件） ============ */
    console.log('\n【#251-A 更多菜单不被遮挡（真实 CDP 鼠标事件）】');
    const openMore = await evalJs(pageSrc(PG.frag2, sessionId));
    check(openMore?.opened === true, '「⋯ 更多」点击后菜单渲染');
    await sleep(250);

    const menuGeo = await evalJs(pageSrc(PG.frag3, sessionId));
    console.log('     ' + JSON.stringify(menuGeo));
    // ★ 防空转：菜单**确实悬垂进滚动区** —— 这是旧 bug 的遮挡路径，
    //   若菜单完全在标题栏内，「没被遮」毫无意义（根本没进入冲突区）。
    check(menuGeo?.overhangsIntoScroll === true,
      `★ 防空转：菜单确实悬垂进滚动区（menu.bottom=${Math.round(Number(menuGeo?.menuBottom))}`
      + ` > head.bottom=${Math.round(Number(menuGeo?.headBottom))}）—— 旧 bug 的遮挡路径真实存在`);

    // ★ 核心：菜单中点的命中测试必须落在菜单自己身上（旧代码会落到 .se-scroll/.se-body）
    const hit = await evalJs(pageSrc(PG.frag4, sessionId));
    check(hit?.hitMenu === true, `★ 菜单中点 elementFromPoint 命中菜单自身（${String(hit?.tag).slice(0, 40)}）`
      + ' —— 不再被 .se-scroll 盖住');

    // ★ 真实鼠标事件走一遍：滑入 → 菜单不消失 → 按下/抬起点开「按钮显示设置」（最后一项）
    const mx = Math.round(Number(menuGeo?.lastX)), my = Math.round(Number(menuGeo?.lastY));
    check(Number.isFinite(mx) && Number.isFinite(my) && my > Number(menuGeo?.headBottom),
      `★ 防空转：点击目标（按钮显示设置）确实在标题栏**之外**（y=${my} > head.bottom=${Math.round(Number(menuGeo?.headBottom))}）`
      + ' —— 旧版这里被 .se-scroll 遮住，点了也点不到');
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mx, y: my }, sessionId);
    await sleep(350);
    const stillOpen = await evalJs('!!document.querySelector(".rd-more")', sessionId);
    check(stillOpen === true, '★ 真实鼠标滑入菜单后，菜单**没有**消失（旧版此处直接被 mouseleave 收走）');
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: mx, y: my, button: 'left', clickCount: 1 }, sessionId);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: mx, y: my, button: 'left', clickCount: 1 }, sessionId);
    await sleep(450);
    const toolset = await evalJs('!!document.querySelector(".rd-toolset-mask")', sessionId);
    check(toolset === true, '★ 真实点击菜单项打开了「按钮显示设置」（端到端可交互，不是只能看）');
    // 收尾：关掉设置浮层与菜单
    await evalJs(pageSrc(PG.frag5, sessionId));
    await evalJs(pageSrc(PG.frag6, sessionId));
    await sleep(200);

    /* ============ B. 页眉/页脚拼接 + 文字不透上来 ============ */
    console.log('\n【#251-B 四块区域块级拼接：只有正文格滚动】');
    const geo = await evalJs(pageSrc(PG.frag7, sessionId));
    console.log('     ' + JSON.stringify(geo));
    // ★ 防空转：栏位渲染且有高度 + 正文足够长且真的滚动了
    check(Number(geo?.headH) > 4 && Number(geo?.footH) > 4,
      `★ 防空转：页眉/页脚真的渲染了（${Math.round(Number(geo?.headH))}px / ${Math.round(Number(geo?.footH))}px）`);
    check(geo?.scrollable === true && geo?.scrolled === true,
      `★ 防空转：正文确实长到放不下且已滚动（内容高/可视高=${Number(geo?.scrollRatio).toFixed(1)}，scrollTop>0）`
      + ' —— 否则「没透字」可能只是没滚到');

    // 几何拼接：页眉下沿 == 正文格上沿；页脚上沿 == 正文格下沿
    check(Math.abs(Number(geo?.headBottom) - Number(geo?.bodyTop)) <= 1.5,
      `★ 页眉下沿 ${Math.round(Number(geo?.headBottom))} == 正文格上沿 ${Math.round(Number(geo?.bodyTop))}`
      + ' —— 块级拼接，无重叠缝隙');
    check(Math.abs(Number(geo?.footTop) - Number(geo?.bodyBottom)) <= 1.5,
      `★ 页脚上沿 ${Math.round(Number(geo?.footTop))} == 正文格下沿 ${Math.round(Number(geo?.bodyBottom))}`
      + ' —— 正文被夹在页眉页脚之间');

    // 滚动后正文格盒子必须纹丝不动（栏位固定、只有内容滚 —— 用户原话）
    check(Math.abs(Number(geo?.bodyTopAfterScroll) - Number(geo?.bodyTop)) <= 1
      && Math.abs(Number(geo?.bodyBottomAfterScroll) - Number(geo?.bodyBottom)) <= 1,
      '★ 滚动后正文格盒子位置不变 —— 视觉上固定不动，只有正文区域滚动');

    // `.se-scroll` 不再是滚动容器（旧判据的容器）
    check(String(geo?.scOverflow).includes('hidden'),
      `.se-scroll 自身 overflow=${geo?.scOverflow}（不滚，滚动职责全在正文格）`);

    console.log('\n【#251-B2 命中测试：滚到中段，页眉/页脚底下没有正文文字】');
    const hitTest = await evalJs(pageSrc(PG.frag8, sessionId));
    console.log('     ' + JSON.stringify(hitTest));
    // ★ 透明栏位照样参与命中测试（visibility 可见 + 无 pointer-events:none）
    //   ⇒ elementFromPoint 命中栏位自身 ⇒ 栏位底下的正文不可能「透」到交互层；
    //   配合 B 组的盒子裁剪，视觉上也不透。
    check(hitTest?.head?.self === true, `★ 页眉中心命中页眉自身（${String(hitTest?.head?.tag).slice(0, 36)}）`
      + ' —— 正文文字不再从页眉底下透上来');
    check(hitTest?.foot?.self === true, `★ 页脚中心命中页脚自身（${String(hitTest?.foot?.tag).slice(0, 36)}）`
      + ' —— 正文文字不再从页脚底下透上来');

    /* ============ C. 分页模式不回归 ============ */
    console.log('\n【#251-C 分页模式：页数 > 1、拼接保持】');
    const paged = await evalJs(pageSrc(PG.frag9, sessionId));
    console.log('     ' + JSON.stringify(paged));
    check(paged?.isPaged === true, '已切到分页');
    const navText = String(paged?.nav ?? '');
    const navNums = navText.split('/').map((x) => Number(x.trim()));
    check(Number.isFinite(navNums[0]) && Number.isFinite(navNums[1]) && Math.max(navNums[0], navNums[1]) > 1,
      `★ 分页仍算出多页（页码=${navText}）—— 没被 #251 的改动打回「每章只有一页」`);
    check(Math.abs(Number(paged?.footTop) - Number(paged?.bodyBottom)) <= 1.5,
      '★ 分页模式下页脚同样与正文格拼接（不覆盖）');
    // 切回滚动，收尾
    await evalJs(pageSrc(PG.frag10, sessionId));
  } catch (e) {
    console.log('\n  探针自身异常：' + (e instanceof Error ? e.message : String(e)));
    fail += 1;
  } finally {
    try { server.kill(); } catch {}
    try { chrome.kill(); } catch {}
  }
  console.log(`\n—— 结果：${pass} 通过 / ${fail} 失败 ——`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
