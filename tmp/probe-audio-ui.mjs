/**
 * 音频浮窗播放器 —— 端到端 UI 验证（CDP，不靠猜）。
 *
 * 做法：
 *   ① 往书架 localStorage 注入一本**真实的音频书**（Hi歌曲音乐网 / 夜曲）；
 *   ② 打开书架页点它 → 走真实链路（detail → 目录 → 点章节 → content 取 media.url）；
 *   ③ 断言：迷你浮窗出现、`<audio>` 元素有 src、Media Session 元数据已设、能真的开始播。
 *
 * 为什么用书架而不是搜索：全源搜索 482 个源太慢且会触发网络护栏限流；
 * 书架入口一次点击就直达 openShelfBook → openChapter，覆盖同一条分流逻辑。
 *
 * 用法：node tmp/probe-audio-ui.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9224;
const APP = process.env.APP ?? 'http://127.0.0.1:3399';
const SID = 'https___higequ.com';
const BOOK_URL = 'https://higequ.com/player/118980/?name=%E5%A4%9C%E6%9B%B2&artist=%E5%91%A8%E6%9D%B0%E4%BC%A6';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(SHELL, [`--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required', '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' });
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
const SHOTDIR = 'F:/yuedu_PC/tmp/ui-shots';
mkdirSync(SHOTDIR, { recursive: true });
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/${name}.png`, Buffer.from(r.data, 'base64'));
  console.log(`📸 tmp/ui-shots/${name}.png`);
}

try {
  let info;
  for (let i = 0; i < 40; i++) {
    try {
      info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
      break;
    } catch {
      await sleep(300);
    }
  }
  if (!info) throw new Error('CDP 连不上');
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(APP + '/')}`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) rej(new Error(m.error.message));
      else res(m.result);
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  console.log('应用地址', APP);

  // ① 注入书架条目（音频书）
  await sleep(4000);
  const inject = `(() => {
    const SID = ${JSON.stringify(SID)};
    const payload = { bookUrl: ${JSON.stringify(BOOK_URL)}, name: '夜曲', author: '周杰伦' };
    localStorage.setItem('yuedu-bookshelf', JSON.stringify([{
      key: SID + '\\u0000' + payload.bookUrl, sourceId: SID, payload, title: '夜曲', author: '周杰伦', kind: 'book', updatedAt: Date.now(),
    }]));
    return localStorage.getItem('yuedu-bookshelf').length;
  })()`;
  console.log('注入书架条目 → 字节数', await evaluate(inject));

  // ② 进书架页
  // ⚠️ 必须触发**整页重新加载**：pinia 的 bookshelf 只在 store 初始化时读一次
  // localStorage，而 `#/shelf` 与原 URL 同 document（hash 变化不 reload）⇒ 注入不生效。
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/shelf` });
  await sleep(7000);
  const cardInfo = await evaluate(`(() => {
    const cards = [...document.querySelectorAll('.card, .book-item, [class*=item]')].filter(e => e.textContent.includes('夜曲'));
    return { total: document.body.innerText.length, found: cards.length, sample: document.body.innerText.slice(0, 300) };
  })()`);
  console.log('书架页卡片:', JSON.stringify(cardInfo).slice(0, 400));
  await shot('audio-1-shelf');

  // ③ 进入详情（书架卡片上真正的点击目标是 `.cover-btn.primary` / `.cover-btn`，
  //    点外层容器不会触发任何 handler —— 第一次探针就栽在这，表现为「浮窗不出现」）
  const clicked = await evaluate(`(() => {
    const btns = [...document.querySelectorAll('button.cover-btn')];
    const start = btns.find(b => /开始|继续/.test(b.textContent)) ?? btns[0];
    if (!start) return 'no-btn';
    start.click();
    return 'clicked:' + start.className + '|' + start.textContent.trim();
  })()`);
  console.log('点击「开始」:', clicked);
  await sleep(14000); // detail（含目录）解析

  // ④ 音频源：点「▶ 播放全部」→ 交给浮窗播放器（chapterList 1 项时等价于点第 1 章）
  const tocState = await evaluate(`(() => ({
    overlay: !!document.querySelector('.se-mask'),
    tocItems: document.querySelectorAll('.rd-ch').length,
    playAll: [...document.querySelectorAll('button')].find(b => b.textContent.includes('播放全部'))?.className ?? null,
  }))()`);
  console.log('详情态:', JSON.stringify(tocState));
  const playAllClicked = await evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('播放全部'));
    if (!b) return 'no-playall';
    b.click();
    return 'clicked';
  })()`);
  console.log('点击「播放全部」:', playAllClicked);

  // ⑤ 等解析（content → media.url）
  await sleep(16000);
  const state = await evaluate(`(() => {
    const wrap = document.querySelector('.ap-wrap');
    const audioEl = document.querySelector('audio');
    const mini = document.querySelector('.ap-mini');
    const card = document.querySelector('.ap-card');
    const cover = document.querySelector('.rd-cover, .rd-head');
    return {
      wrapExists: !!wrap,
      miniExists: !!mini,
      cardExists: !!card,
      audioInDom: !!audioEl,
      audioSrc: audioEl ? String(audioEl.src).slice(0, 150) : null,
      audioPaused: audioEl ? audioEl.paused : null,
      audioCurrentTime: audioEl ? audioEl.currentTime : null,
      audioDuration: audioEl ? audioEl.duration : null,
      audioError: audioEl && audioEl.error ? audioEl.error.code : null,
      mediaSessionTitle: navigator.mediaSession && navigator.mediaSession.metadata ? navigator.mediaSession.metadata.title : null,
      overlayOpen: !!document.querySelector('.se-mask'),
      tocItems: document.querySelectorAll('.rd-ch').length,
      playAllBtn: [...document.querySelectorAll('button')].some(b => b.textContent.includes('播放全部')),
      widgetText: (wrap ? wrap.innerText : '').replace(/\\n/g, ' | ').slice(0, 240),
    };
  })()`);
  console.log('\n=== 浮窗状态 ===');
  console.log(JSON.stringify(state, null, 1));
  await shot('audio-2-playing');
  console.log(state.wrapExists ? '\n✅ 浮窗已出现' : '\n❌ 浮窗未出现');
} catch (e) {
  console.error('探针失败:', String(e.message).slice(0, 400));
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
  setTimeout(() => process.exit(0), 500);
}
