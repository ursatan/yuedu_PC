/**
 * 「影视链浮窗化 + 目录即播放列表」端到端验证（CDP）。
 *
 * 覆盖用户 2026-09-26 的三条要求：
 *  ① **影院**：发现页 → 点卡片 → **浮窗**详情 → 点选集 → **浮窗**播放
 *     （关键断言：**URL 不变** —— 旧实现是整页 `router.push('/v-detail')`，那正是用户说的「内嵌页」）
 *  ② **视频类（麻豆这种 type=0 但正文是 m3u8）**：点目录项 → **直接进播放浮窗**，目录变播放列表，
 *     阅读浮层退回目录态（不再内嵌一个小播放器）
 *  ③ **音频源**：点目录项 → 直接进音频浮窗（**不需要**先点「播放全部」—— 那个按钮已按用户要求移除）
 *
 * 用法：node tmp/probe-overlays.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9230;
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
  return evaluate(`(() => {
    const SID = ${JSON.stringify(entry.sourceId)};
    const payload = ${JSON.stringify(entry.payload)};
    localStorage.setItem('yuedu-bookshelf', JSON.stringify([{
      key: SID + '\\u0000' + JSON.stringify(payload), sourceId: SID, payload,
      title: ${JSON.stringify(label)}, author: '', kind: 'book', updatedAt: Date.now(),
    }]));
    return 1;
  })()`);
}
async function hardNavigate(hash) {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(7000);
}
async function clickStart() {
  return evaluate(`(() => {
    const btns = [...document.querySelectorAll('button.cover-btn')];
    const start = btns.find(b => /开始|继续/.test(b.textContent)) ?? btns[0];
    if (!start) return 'no-btn';
    start.click();
    return 'clicked';
  })()`);
}
/** 播放器是否真的在播（容器内第一个 video） */
const playingJs = (sel) => `(() => {
  const box = document.querySelector(${JSON.stringify(sel)});
  const v = box ? box.querySelector('video') : null;
  return { ok: !!box, paused: v ? v.paused : null, rs: v ? v.readyState : null, t: v ? Number(v.currentTime) : null };
})()`;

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

  /* ============ ① 影院：发现页 → 浮窗详情 → 浮窗播放（URL 全程不变） ============ */
  console.log('\n=== ① 影院：卡片 → 浮窗详情 → 选集 → 浮窗播放 ===');
  await send('Page.navigate', { url: `${APP}/#/discovery/video` });
  await sleep(8000);
  const hash0 = await evaluate('location.hash');
  console.log('  起始 hash:', hash0);
  // 选「红牛资源」（探针 probe-find-cms.mjs 实测它 explore/detail/play 全通）
  const picked = await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.src-row')];
    const row = rows.find(r => r.textContent.includes('红牛'));
    if (!row) return 'no-src(' + document.querySelectorAll('.src-row').length + ' rows)';
    row.click();
    return 'clicked:' + row.textContent.trim().slice(0, 12);
  })()`);
  console.log('  选源:', picked);
  await sleep(14000); // explore 拉取卡片
  const cards = await evaluate(`document.querySelectorAll('.pcard').length`);
  console.log('  卡片数:', cards);
  check(cards > 0, `影院发现页有 ${cards} 张卡片`);
  await evaluate(`(() => { const c = document.querySelector('.pcard .poster-wrap'); c && c.click(); return !!c; })()`);
  await sleep(15000); // detail
  const d1 = await evaluate(`(() => ({
    vd: !!document.querySelector('.vd-mask'),
    eps: document.querySelectorAll('.vd-ep').length,
    idx: location.hash,
  }))()`);
  console.log('  详情浮窗:', JSON.stringify(d1));
  check(d1.vd, '影视详情**浮窗**已出现（旧实现走 /v-detail 整页）');
  check(d1.idx === hash0, `URL 未变化（${d1.idx}）—— 用户要的「不再内嵌跳页」`);
  check(d1.eps > 0, `浮窗里解析出 ${d1.eps} 集`);
  await shot('overlay-1-vdetail');
  await evaluate(`(() => { const b = document.querySelector('.vd-ep'); b && b.click(); return !!b; })()`);
  await sleep(16000); // play 解析
  const p1 = await evaluate(playingJs('.pl-mask'));
  const p1hash = await evaluate('location.hash');
  console.log('  播放浮窗:', JSON.stringify(p1), '| hash', p1hash);
  check(p1.ok, '播放**浮窗**已出现');
  check(p1hash === hash0, `URL 仍未变化（${p1hash}）`);
  check(p1.paused === false || (p1.t ?? 0) > 0, `真的在播（paused=${p1.paused} readyState=${p1.rs} t=${p1.t}）`);
  await shot('overlay-2-vplayer');

  // Esc 层级：第一次只关播放浮窗（详情浮窗留着），第二次才关详情浮窗
  const esc = async () => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await sleep(900);
  };
  await esc();
  const e1 = await evaluate(`({ pl: !!document.querySelector('.pl-mask'), vd: !!document.querySelector('.vd-mask') })`);
  check(!e1.pl && e1.vd, `第 1 次 Esc 只关播放浮窗（pl=${e1.pl} vd=${e1.vd}）`);
  await esc();
  const e2 = await evaluate(`({ pl: !!document.querySelector('.pl-mask'), vd: !!document.querySelector('.vd-mask') })`);
  check(!e2.vd, `第 2 次 Esc 关掉详情浮窗（vd=${e2.vd}）`);

  /* ============ ② 麻豆（type=0 但正文是 m3u8）：点目录项 → 直接进播放浮窗 ============ */
  console.log('\n=== ② 🎬🔴麻豆传媒AI：点目录项 → 直接切播放浮窗（目录=播放列表） ===');
  await injectShelf(madou, '麻豆测试');
  await hardNavigate('#/shelf');
  await clickStart();
  await sleep(16000);
  const b1toc = await evaluate(`(() => ({
    overlay: !!document.querySelector('.se-mask'),
    toc: document.querySelectorAll('.rd-ch').length,
    playAllBtn: [...document.querySelectorAll('button')].some(b => b.textContent.includes('播放全部')),
  }))()`);
  console.log('  详情态:', JSON.stringify(b1toc));
  check(b1toc.overlay && b1toc.toc > 0, `阅读浮层打开且目录 ${b1toc.toc} 项`);
  await evaluate(`(() => { const b = document.querySelector('.rd-ch'); b && b.click(); return !!b; })()`);
  await sleep(16000);
  const b1 = await evaluate(playingJs('.pl-mask'));
  const b1reader = await evaluate(`(() => ({
    readerOpen: !!document.querySelector('.se-mask'),
    tocVisible: !!document.querySelector('.rd-toc'),
    inlinePlayer: !!document.querySelector('.se-panel .mp-shell'),
  }))()`);
  console.log('  播放浮窗:', JSON.stringify(b1), '| 阅读浮层:', JSON.stringify(b1reader));
  check(b1.ok, '视频播放浮窗已出现（点目录项直切）');
  check(b1.paused === false || (b1.t ?? 0) > 0, `真的在播（paused=${b1.paused} rs=${b1.rs} t=${b1.t}）`);
  check(b1reader.tocVisible, '阅读浮层退回**目录态**（不再内嵌小播放器）');
  check(!b1reader.inlinePlayer, '阅读浮层里已无内嵌播放器 ✓');
  await shot('overlay-3-madou-player');

  /* ============ ③ 音频源：点目录项 → 直接进音频浮窗（无需「播放全部」） ============ */
  console.log('\n=== ③ 🔊Hi歌曲音乐网：点目录项 → 直接进音频浮窗 ===');
  await injectShelf(music, '夜曲');
  await hardNavigate('#/shelf');
  await clickStart();
  await sleep(15000);
  const c0 = await evaluate(`(() => ({
    playAllBtn: [...document.querySelectorAll('button')].some(b => b.textContent.includes('播放全部')),
    toc: document.querySelectorAll('.rd-ch').length,
  }))()`);
  console.log('  详情态:', JSON.stringify(c0));
  check(!c0.playAllBtn, '「播放全部」按钮已移除（用户要求：点目录项即可）');
  check(c0.toc > 0, `目录 ${c0.toc} 项`);
  await evaluate(`(() => { const b = document.querySelector('.rd-ch'); b && b.click(); return !!b; })()`);
  await sleep(18000);
  const c1 = await evaluate(`(() => {
    const wrap = document.querySelector('.ap-wrap');
    const v = [...document.querySelectorAll('video')].find(e => e.style.display === 'none');
    return { wrap: !!wrap, paused: v ? v.paused : null, t: v ? Number(v.currentTime) : null, err: document.querySelector('.ap-err')?.textContent ?? '' };
  })()`);
  console.log('  音频浮窗:', JSON.stringify(c1));
  check(c1.wrap, '音频浮窗已出现（点目录项直进）');
  check(c1.paused === false && (c1.t ?? 0) > 0, `音频真的在播（paused=${c1.paused} t=${c1.t}）`);
  check(!c1.err, `无错误提示（实际「${c1.err}」）`);
  await shot('overlay-4-audio-from-toc');
} catch (e) {
  fail += 1;
  console.log('❌ 探针异常:', String(e?.message ?? e).slice(0, 300));
} finally {
  console.log(`\n=== 结果：通过 ${pass} / 失败 ${fail} ===`);
  try { ws?.close(); } catch { /* 忽略 */ }
  chrome.kill();
  process.exit(fail ? 1 : 0);
}
