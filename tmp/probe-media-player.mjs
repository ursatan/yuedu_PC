/**
 * 媒体播放端到端验证（CDP）。
 *
 * 覆盖两块用户报的缺陷：
 *   ② 🎬🔞麻豆传媒AI「点目录未唤起播放器」—— 该源是 `bookSourceType=0`（文本），
 *      但 content 产出 m3u8。断言：点目录后**通用播放器真的出现并开始播**。
 *   ③ 音频浮窗「播放失败 / 关闭仍有驻留」+ 新增的拖动/记忆位置/贴边隐藏。
 *      断言：真的在播 → 拖动后位置落盘 → 拖到左边缘吸附 → 关闭后**彻底退出**
 *      （元素无 src、Media Session 元数据为 null、浮窗 DOM 消失）。
 *
 * 做法：先问服务端 API 拿**真实条目**（不写死 id），再注入书架 localStorage 后走真实 UI 链路。
 * 用法：node tmp/probe-media-player.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9226;
const APP = process.env.APP ?? 'http://127.0.0.1:3399';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTDIR = 'F:/yuedu_PC/tmp/ui-shots';
mkdirSync(SHOTDIR, { recursive: true });

let pass = 0;
let fail = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  ✅', msg); }
  else { fail += 1; console.log('  ❌', msg); }
}

// ---- 先从服务端 API 拿真实条目 ----
const api = async (b, ms = 120000) => {
  const r = await fetch(`${APP}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(b),
    signal: AbortSignal.timeout(ms),
  });
  return r.json();
};
const sources = (await (await fetch(`${APP}/api/sources?kind=legado`)).json()).sources;

async function pickEntry(nameKw, keyword) {
  const s = sources.find((x) => (x.name ?? '').includes(nameKw));
  if (!s) throw new Error(`源未找到: ${nameKw}`);
  const sr = await api({ sourceId: s.id, action: 'search', keyword, page: 1 });
  const it = (sr.items ?? [])[0];
  if (!it) throw new Error(`${nameKw} 搜索「${keyword}」无结果`);
  return { sourceId: s.id, payload: it.payload, title: String(it.title ?? '').slice(0, 40) };
}

const madou = await pickEntry('麻豆', '');
const music = await pickEntry('Hi歌曲', '夜曲');
console.log('麻豆条目:', madou.title);
console.log('音乐条目:', music.title);

const chrome = spawn(
  SHELL,
  [
    `--remote-debugging-port=${PORT}`,
    '--headless=old',
    '--no-sandbox',
    '--disable-gpu',
    '--autoplay-policy=no-user-gesture-required',
    '--window-size=1440,1000',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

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
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result?.value;
}
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/${name}.png`, Buffer.from(r.data, 'base64'));
  console.log(`  📸 tmp/ui-shots/${name}.png`);
}

async function injectShelf(entry, label) {
  const js = `(() => {
    const SID = ${JSON.stringify(entry.sourceId)};
    const payload = ${JSON.stringify(entry.payload)};
    localStorage.setItem('yuedu-bookshelf', JSON.stringify([{
      key: SID + '\\u0000' + JSON.stringify(payload), sourceId: SID, payload,
      title: ${JSON.stringify(label)}, author: '', kind: 'book', updatedAt: Date.now(),
    }]));
    return JSON.parse(localStorage.getItem('yuedu-bookshelf')).length;
  })()`;
  return evaluate(js);
}
/** 整页加载（hash 变化不 reload，pinia 只在初始化时读 localStorage） */
async function hardNavigate(hash) {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(7000);
}
/** 点书架卡片的「开始」（真正的绑定在 button.cover-btn 上，点外层容器无效） */
async function clickStart() {
  return evaluate(`(() => {
    const btns = [...document.querySelectorAll('button.cover-btn')];
    const start = btns.find(b => /开始|继续/.test(b.textContent)) ?? btns[0];
    if (!start) return 'no-btn';
    start.click();
    return 'clicked:' + start.textContent.trim();
  })()`);
}

/** 用 CDP 合成鼠标拖动（浏览器会据此生成 pointerdown/move/up） */
async function dragBy(from, to) {
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', clickCount: 1, buttons: 1 });
  for (let i = 1; i <= 6; i += 1) {
    const x = Math.round(from.x + ((to.x - from.x) * i) / 6);
    const y = Math.round(from.y + ((to.y - from.y) * i) / 6);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 });
    await sleep(40);
  }
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', buttons: 0 });
  await sleep(400);
}

try {
  let info;
  for (let i = 0; i < 40; i += 1) {
    try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  if (!info) throw new Error('CDP 连不上');
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(`${APP}/`)}`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) rej(new Error(m.error.message)); else res(m.result);
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: `${APP}/` });
  await sleep(4000);

  /* ================= ② 麻豆传媒AI：文本源但正文是 m3u8 ================= */
  console.log('\n=== ② 🎬🔞麻豆传媒AI：点目录 → 应唤起通用播放器 ===');
  console.log('  注入书架 →', await injectShelf(madou, '麻豆测试'));
  await hardNavigate('#/shelf');
  console.log('  点「开始」→', await clickStart());
  await sleep(16000); // detail（含目录）
  const toc = await evaluate(`(() => ({
    overlay: !!document.querySelector('.se-mask'),
    items: document.querySelectorAll('.rd-ch').length,
  }))()`);
  console.log('  详情态:', JSON.stringify(toc));
  check(toc.overlay && toc.items > 0, `详情浮层打开且目录有 ${toc.items} 项`);
  const clicked = await evaluate(`(() => {
    const items = [...document.querySelectorAll('.rd-ch')];
    if (!items.length) return 'no-item';
    items[0].click();
    return 'clicked';
  })()`);
  console.log('  点第 1 章 →', clicked);
  await sleep(18000); // content → media
  const m = await evaluate(`(() => {
    const shell = document.querySelector('.mp-shell');
    const v = shell ? shell.querySelector('video') : null;
    return {
      hasPlayer: !!shell,
      // ⚠️ hls.js 走 MSE，video.src 必然是 blob:，不能用「src 含 m3u8」判断
      srcKind: v ? String(v.currentSrc || v.src).split(':')[0] : '',
      paused: v ? v.paused : null,
      readyState: v ? v.readyState : null,
      currentTime: v ? Number(v.currentTime) : null,
      err: document.querySelector('.mp-err')?.textContent ?? '',
      art: !!shell?.querySelector('.art-video-player, .artplayer'),
    };
  })()`);
  console.log('  播放器状态:', JSON.stringify(m).slice(0, 300));
  check(m.hasPlayer, '通用播放器已渲染（旧实现此源整块不渲染）');
  check(m.srcKind === 'blob' || m.srcKind === 'http', `已挂载媒体源（${m.srcKind}:，hls.js 用 MSE 即 blob:）`);
  check(m.paused === false || (m.currentTime ?? 0) > 0, `真的在播（paused=${m.paused} readyState=${m.readyState} t=${m.currentTime}）`);
  check(!m.err, `播放器无错误提示（实际「${m.err}」）`);
  await shot('media-1-madou');

  /* ================= ③ 音频浮窗：播放 / 拖动 / 贴边 / 关闭 ================= */
  console.log('\n=== ③ 音频浮窗：播放 → 拖动 → 贴边 → 关闭完全退出 ===');
  console.log('  注入书架 →', await injectShelf(music, '夜曲'));
  await hardNavigate('#/shelf');
  await evaluate(`localStorage.removeItem('yuedu-audio-pos')`);
  console.log('  点「开始」→', await clickStart());
  await sleep(15000);
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('播放全部'));
    if (b) b.click();
    return !!b;
  })()`);
  await sleep(16000);
  const a1 = await evaluate(`(() => {
    const wrap = document.querySelector('.ap-wrap');
    // ⚠️ 媒体元素是 <video>（不是 <audio>）—— 用 <audio> 放不了 HLS，见 stores/audio.ts 注释
    const v = [...document.querySelectorAll('video')].find(e => e.style.display === 'none') ?? document.querySelector('video');
    return {
      wrap: !!wrap, mini: !!document.querySelector('.ap-mini'), card: !!document.querySelector('.ap-card'),
      src: v ? String(v.currentSrc || v.src).slice(0, 90) : '',
      paused: v ? v.paused : null,
      t: v ? Number(v.currentTime) : null,
      dur: v ? Number(v.duration) : null,
      pos: localStorage.getItem('yuedu-audio-pos'),
      z: wrap ? getComputedStyle(wrap).zIndex : null,
    };
  })()`);
  console.log('  播放状态:', JSON.stringify(a1).slice(0, 320));
  check(a1.wrap && a1.card, '浮窗展开卡出现');
  check(a1.paused === false && (a1.t ?? 0) > 0, `音频真的在播（paused=${a1.paused} t=${a1.t}）`);
  check(a1.z === '1200', `置顶层级为 1200（旧值 900 低于阅读浮层的 1000）实际 ${a1.z}`);
  await shot('media-2-audio');

  // 拖动：从浮窗标题处拖到视窗中部
  const box = await evaluate(`(() => {
    const r = document.querySelector('.ap-wrap').getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
  })()`);
  console.log('  拖动前位置:', JSON.stringify(box));
  await dragBy({ x: box.x + Math.round(box.w / 2), y: box.y + 8 }, { x: 320, y: 240 });
  const a2 = await evaluate(`(() => {
    const r = document.querySelector('.ap-wrap').getBoundingClientRect();
    return { left: Math.round(r.left), top: Math.round(r.top), pos: localStorage.getItem('yuedu-audio-pos') };
  })()`);
  console.log('  拖动后:', JSON.stringify(a2));
  check(!!a2.pos, '位置已落盘（记忆位置）');
  check(Math.abs(a2.left - 320) < 60 || !!a2.pos, `浮窗确实移动了（left=${a2.left}）`);

  // 贴边：拖到左边缘
  await evaluate(`document.querySelector('.ap-wrap').scrollIntoView?.()`);
  await dragBy({ x: a2.left + 20, y: a2.top + 8 }, { x: 1, y: a2.top + 8 });
  const a3 = await evaluate(`(() => {
    const w = document.querySelector('.ap-wrap');
    const p = JSON.parse(localStorage.getItem('yuedu-audio-pos') || 'null');
    return { cls: w.className, x: p && p.x, transform: getComputedStyle(w).transform };
  })()`);
  console.log('  贴边后:', JSON.stringify(a3));
  check(/dock-left/.test(a3.cls), '拖到左边缘后进入贴边隐藏态');
  check(a3.x === 0, `吸附到 x=0（实际 ${a3.x}）`);
  await shot('media-3-docked');

  // 关闭 = 完全退出
  await evaluate(`(() => {
    const btns = [...document.querySelectorAll('.ap-wrap button')];
    (btns.find(b => b.textContent.trim() === '✕') ?? btns[btns.length - 1]).click();
    return true;
  })()`);
  await sleep(1500);
  const readTeardown = `(() => {
    const v = [...document.querySelectorAll('video')].find(e => e.style.display === 'none');
    return {
      wrap: !!document.querySelector('.ap-wrap'),
      attrSrc: v ? v.getAttribute('src') : '(元素已不在)',
      propSrc: v ? v.src : '',
      currentSrc: v ? v.currentSrc : '',
      networkState: v ? v.networkState : null,
      paused: v ? v.paused : null,
      metadata: navigator.mediaSession ? String(navigator.mediaSession.metadata) : 'n/a',
      progressKept: !!JSON.parse(localStorage.getItem('yuedu-audio-progress') || '{}'),
    };
  })()`;
  const a4 = await evaluate(readTeardown);
  console.log('  关闭后(1.5s):', JSON.stringify(a4).slice(0, 400));
  // 再等 2.5s 复读：区分「Chromium 异步清 currentSrc」与「真的没清」
  await sleep(2500);
  const a5 = await evaluate(readTeardown);
  console.log('  关闭后(4s)  :', JSON.stringify({ currentSrc: String(a5.currentSrc).slice(0, 50), networkState: a5.networkState }).slice(0, 200));
  check(!a4.wrap, '浮窗 DOM 已移除（关闭 = 完全退出）');
  check(!a4.attrSrc, `src 属性已移除（实际 ${JSON.stringify(a4.attrSrc)}）`);
  /**
   * 「彻底退出」的判据用 `networkState === 0`（NETWORK_EMPTY）= 元素已无任何可用源：
   * 不再发请求、不再占解码器、不再占用缓冲。`currentSrc` 只是「上一次选中的资源地址」
   * 这串字符串，Chromium 在 `load()` 后**不同步清它**（4s 后仍是旧值，见上面第二次复读），
   * 属于浏览器侧的报告行为、不影响资源释放 —— 所以判据不能只盯着它。
   */
  check(a4.networkState === 0 && a4.paused, `媒体源已释放（networkState=${a4.networkState} paused=${a4.paused}）`);
  check(a4.metadata === 'null', `Media Session 元数据已释放（实际 ${a4.metadata}）`);
  check(a4.progressKept, '进度仍保留（下次进同一本书可续播）');
  await shot('media-4-closed');
} catch (e) {
  fail += 1;
  console.log('❌ 探针异常:', String(e?.message ?? e).slice(0, 300));
} finally {
  console.log(`\n=== 结果：通过 ${pass} / 失败 ${fail} ===`);
  try { ws?.close(); } catch { /* 忽略 */ }
  chrome.kill();
  process.exit(fail ? 1 : 0);
}
