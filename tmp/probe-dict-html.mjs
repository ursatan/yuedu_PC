/**
 * 字典结果渲染增强的端到端验证（用户 2026-09-28）。
 *
 * 覆盖：
 *  ① 图片：相对地址**补全 + 走 /api/proxy**，并且**真的能加载出来**（naturalWidth > 0）
 *  ② 链接：补全为绝对地址 + `target=_blank`，点它**不能**把我们页面跳走
 *  ③ 发音按钮：汉典那种 `<button data-audio="…mp3,…mp3">` + 站点自己的 JS
 *     ⇒ 我们渲染不了站点 JS，必须补全地址并**自己接管点击**（断言点击后真的发出媒体请求）
 *  ④ 站点返回**短文本/404**（未收录该词）⇒ 用「站点返回：…」提示样式，不冒充释义正文
 *
 * 用法：APP=http://127.0.0.1:3000 node tmp/probe-dict-html.mjs
 *
 * ★ 手法要点（这一版专门改过）：**字典源用本脚本自己起的本地站点**（127.0.0.1:9274），
 *   不依赖任何外网字典站 —— 第一版用真汉典，结果探针选中的是「她犹」这种**不成词**的两字，
 *   汉典返回 404，而**本机代理把 404 响应替换成了 18 字节的 `route snapshot 不存在`**
 *   ⇒ 所有渲染断言全红，看起来像代码坏了（其实是环境 + 选词问题）。
 *   本地站点可控：图片/音频都是我们自己的小文件 ⇒ 「资源是否真的取到」有硬证据（服务器侧计数）。
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9273;   // CDP 调试端口
const SITE = 9274;   // 本脚本自起的「假字典站」
const APP = process.env.APP ?? 'http://127.0.0.1:3000';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTDIR = 'F:/yuedu_PC/tmp/ui-shots';
mkdirSync(SHOTDIR, { recursive: true });

// 1×1 透明 PNG（断言「图片真的加载成功」用；服务器侧也能数到请求）
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AARAAI/wF/9wAAAABJRU5ErkJggg==',
  'base64',
);
const MP3 = Buffer.alloc(800, 0x55); // 任意字节，只用于断言「请求到达」
// 1×1 透明 GIF（笔顺动画用；断言「GIF 真的取到并渲染出来」）
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

/** 站点侧计数：这是「资源真的取到了」的硬证据（不靠界面） */
const hits = { dict: 0, pic: 0, mp3: 0, plain: 0, gif: 0 };
const DICT_HTML = `<!DOCTYPE html><html lang="zh"><head><meta charset="utf-8"><style>body{font-family:sans-serif}</style></head><body>
  <h2>本地字典（探针用）</h2>
  <p>释义：苹果，蔷薇科苹果属植物。</p>
  <p><img src="/pic.png" alt="相对图片"> <img src="http://127.0.0.1:${SITE}/pic.png" alt="绝对图片"></p>
  <p>链接：<a href="/page2">根相对</a> · <a href="page3">同级相对</a> · <a href="//127.0.0.1:${SITE}/page4">协议相对</a></p>
  <p>拼音：píng guǒ <button class="audio-btn" type="button" data-audio="/a1.mp3, /a2.mp3">🔊</button></p>
  <div class="char-glyph-img" data-gif="/bs.gif"><button class="char-glyph__play" type="button">▶ 笔顺</button></div>
</body></html>`;

const site = createServer((req, res) => {
  const u = new URL(req.url ?? '/', `http://127.0.0.1:${SITE}`);
  if (u.pathname === '/pic.png') {
    hits.pic += 1;
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
    res.end(PNG);
    return;
  }
  if (u.pathname === '/a1.mp3' || u.pathname === '/a2.mp3') {
    hits.mp3 += 1;
    res.writeHead(200, { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' });
    res.end(MP3);
    return;
  }
  if (u.pathname === '/bs.gif') {
    hits.gif += 1;
    res.writeHead(200, { 'content-type': 'image/gif', 'cache-control': 'no-store' });
    res.end(GIF);
    return;
  }
  if (u.pathname === '/dict') {
    hits.dict += 1;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(DICT_HTML);
    return;
  }
  if (u.pathname === '/plain404') {
    hits.plain += 1;
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('未收录该词');
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('not found');
});

/** 注入两条字典规则：一条正常 HTML，一条短文本 404 */
const DICT_RULES = [
  { name: '本地字典', urlRule: `http://127.0.0.1:${SITE}/dict?key={{key}}`, showRule: '', enabled: true, sortNumber: 0 },
  { name: '短文本404', urlRule: `http://127.0.0.1:${SITE}/plain404?key={{key}}`, showRule: '', enabled: true, sortNumber: 1 },
];

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--autoplay-policy=no-user-gesture-required',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws; let msgId = 0;
const pending = new Map();
const proxyStatus = []; // /api/proxy 的响应状态
const consoleErrors = [];
const send = (method, params = {}) => {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
};
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text} :: ${r.exceptionDetails.exception?.description}`);
  return r.result?.value;
}
let pass = 0; let fail = 0;
const check = (ok, msg) => {
  if (ok) { pass += 1; console.log(`  ✅ ${msg}`); } else { fail += 1; console.log(`  ❌ ${msg}`); }
};
const waitFor = async (expr, ms) => {
  for (let i = 0; i < ms / 100; i += 1) {
    if (await evaluate(expr).catch(() => false)) return true;
    await sleep(100);
  }
  return false;
};
const shot = async (name) => {
  const s = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/${name}.png`, Buffer.from(s.data, 'base64'));
};
const mouseAt = (type, x, y, buttons) => send('Input.dispatchMouseEvent', {
  type, x, y, button: 'left', buttons, clickCount: 1,
});

try {
  await new Promise((r) => site.listen(SITE, '127.0.0.1', r));
  console.log(`===== 本地假字典站已起：http://127.0.0.1:${SITE}/dict =====`);

  for (let i = 0; i < 40; i += 1) {
    try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Network.responseReceived' && m.params.response.url.includes('/api/proxy')) {
      proxyStatus.push({ status: m.params.response.status, u: decodeURIComponent(m.params.response.url).slice(0, 90) });
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      consoleErrors.push(String((m.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ')).slice(0, 200));
    }
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
    }
  };
  await send('Network.enable');
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });

  async function openFirstChapter() {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/discovery/books` });
      let cards = 0;
      for (let i = 0; i < 600; i += 1) {
        cards = await evaluate(`document.querySelectorAll('.pcard').length`).catch(() => 0);
        if (cards > 0) break;
        await sleep(100);
      }
      if (!cards) continue;
      await evaluate(`(() => { const c = document.querySelector('.pcard'); if (c) (c.querySelector('.poster-wrap') || c).click(); return 1; })()`);
      for (let i = 0; i < 600; i += 1) {
        const n = await evaluate(`document.querySelectorAll('.se-mask .rd-ch').length`).catch(() => 0);
        if (n > 0) break;
        await sleep(100);
      }
      await evaluate(`document.querySelectorAll('.se-mask .rd-ch')[0]?.click()`);
      for (let i = 0; i < 600; i += 1) {
        const ok = await evaluate(`!!document.querySelector('.se-mask .rd-content p')`).catch(() => false);
        if (ok) return true;
        await sleep(100);
      }
    }
    return false;
  }
  /** 选中正文前 2 个字并打开字典窗（词是什么不重要：假字典站不校验 key） */
  async function openDictWindow() {
    await evaluate(`(() => {
      const content = document.querySelector('.se-mask .rd-content');
      const p = content.querySelectorAll('p')[1] ?? content.querySelector('p');
      const node = p.firstChild;
      const range = document.createRange();
      range.setStart(node, 0); range.setEnd(node, 2);
      const s = window.getSelection(); s.removeAllRanges(); s.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
      return 1;
    })()`);
    await sleep(350);
    await evaluate(`(() => { const b = [...document.querySelectorAll('.rd-selmenu button')].find((x) => x.textContent.trim() === '字典'); b?.click(); return 1; })()`);
    return waitFor(`!!document.querySelector('.rd-dict')`, 8000);
  }
  /** 切到某个 tab（按名字） */
  const switchTab = (name) => evaluate(`(() => {
    const bs = [...document.querySelectorAll('.rd-dict .rd-dtab')].filter((b) => b.querySelector('.rd-dtab-nm'));
    const b = bs.find((x) => x.querySelector('.rd-dtab-nm').textContent.trim() === ${JSON.stringify(name)});
    if (!b) return false; b.click(); return true;
  })()`);

  console.log('\n===== 准备：注入字典规则 + 进入正文 =====');
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}` });
  await waitFor(`!!document.querySelector('#app')`, 20000);
  await evaluate(`localStorage.setItem('yuedu-dict-rules', ${JSON.stringify(JSON.stringify(DICT_RULES))}); 1`);
  check(await openFirstChapter(), '已进入正文（.rd-content 有段落）');
  await sleep(600);
  check(await openDictWindow(), '字典窗已打开');
  check(await waitFor(`(() => { const t = document.querySelector('.rd-dict .rd-dtab.on .rd-dtab-nm'); return !!t && t.textContent.trim() === '本地字典'; })()`, 5000), '当前 tab = 本地字典');
  check(await waitFor(`(() => { const b = document.querySelector('.rd-dict .rd-dict-html'); return !!b && b.innerHTML.length > 200; })()`, 30000),
    '本地字典结果已渲染（HTML 长度 > 200）');

  console.log('\n===== ① 图片：相对/绝对都补全并走代理，且**真的加载出来** =====');
  const imgs = await evaluate(`(() => {
    const box = document.querySelector('.rd-dict .rd-dict-html');
    return [...box.querySelectorAll('img')].map((i) => ({ src: i.getAttribute('src'), w: i.naturalWidth }));
  })()`);
  console.log(`  img ${imgs.length} 张:`, JSON.stringify(imgs));
  check(imgs.length >= 2, `结果里的 2 张图都在（${imgs.length}）`);
  check(imgs.every((i) => (i.src ?? '').startsWith('/api/proxy?')), '两张图（相对 + 绝对）都改写成 `/api/proxy?...`');
  check(imgs.every((i) => (i.src ?? '').includes(encodeURIComponent(`http://127.0.0.1:${SITE}`))),
    '代理地址里带的是**字典站**的原始地址（补全用的是字典站 origin）');
  const allLoaded = await waitFor(`(() => {
    const box = document.querySelector('.rd-dict .rd-dict-html');
    const im = [...box.querySelectorAll('img')];
    return im.length > 0 && im.every((i) => i.naturalWidth > 0);
  })()`, 20000);
  check(allLoaded, '图片**真的加载成功**（naturalWidth > 0）');
  check(hits.pic > 0 && proxyStatus.some((p) => p.status === 200),
    `假字典站的 /pic.png 被请求 ${hits.pic} 次，/api/proxy 返回过 200`);
  await shot('dict-html-images');

  console.log('\n===== ② 链接：补全 + 新标签打开（不跳走我们页面） =====');
  const as = await evaluate(`(() => {
    const box = document.querySelector('.rd-dict .rd-dict-html');
    return [...box.querySelectorAll('a')].map((a) => ({ href: a.getAttribute('href'), target: a.getAttribute('target'), rel: a.getAttribute('rel') }));
  })()`);
  console.log('  a:', JSON.stringify(as));
  check(as.length >= 3, `结果里的 3 个链接都在（${as.length}）`);
  check(as.every((a) => /^https?:\/\//i.test(a.href ?? '')), '三个链接（根相对 / 同级相对 / 协议相对）都补全为绝对地址');
  check(as.every((a) => a.href.startsWith(`http://127.0.0.1:${SITE}`)), '补全后的地址指向**字典站**（没打我们自己服务）');
  check(as.every((a) => a.target === '_blank' && /noopener/.test(a.rel ?? '')), '都是 `target=_blank` + `rel=noopener`');

  const urlBefore = await evaluate(`location.href`);
  const linkBox = await evaluate(`(() => {
    const a = document.querySelector('.rd-dict .rd-dict-html a');
    if (!a) return null;
    a.scrollIntoView({ block: 'center' });
    const r = a.getBoundingClientRect();
    return { x: Math.round(r.left + Math.min(10, r.width / 2)), y: Math.round(r.top + r.height / 2) };
  })()`);
  await mouseAt('mouseMoved', linkBox.x, linkBox.y, 0);
  await mouseAt('mousePressed', linkBox.x, linkBox.y, 1);
  await mouseAt('mouseReleased', linkBox.x, linkBox.y, 0);
  await sleep(800);
  const urlAfter = await evaluate(`location.href`);
  check(urlBefore === urlAfter, '点链接后**当前页面 URL 未变**（阅读界面没被跳走）');
  check(await evaluate(`!!document.querySelector('.rd-dict')`), '字典窗仍在');

  console.log('\n===== ③ 发音按钮：补全 + 我们接管点击（真的发出媒体请求） =====');
  const btn = await evaluate(`(() => {
    const b = document.querySelector('.rd-dict .rd-dict-html [data-dict-audio]');
    if (!b) return null;
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect();
    return { val: b.getAttribute('data-dict-audio'), n: b.getAttribute('data-dict-audio').split('|').length,
             legacy: b.hasAttribute('data-audio'), x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2),
             cursor: getComputedStyle(b).cursor };
  })()`);
  console.log('  发音按钮:', JSON.stringify(btn));
  check(!!btn, '结果里有发音按钮（`[data-dict-audio]`）');
  check(!!btn && btn.n === 2 && btn.val.startsWith('/api/proxy?'), `两个音节的媒体地址都补全并走代理`);
  check(!!btn && btn.legacy === false, '原始 `data-audio` 已移除（改由我们的 `data-dict-audio` 承载）');
  check(!!btn && btn.cursor === 'pointer', '发音按钮显示为可点击（我们补的样式，因为站点 CSS 不会加载）');
  const mp3Before = hits.mp3;
  await mouseAt('mouseMoved', btn.x, btn.y, 0);
  await mouseAt('mousePressed', btn.x, btn.y, 1);
  await mouseAt('mouseReleased', btn.x, btn.y, 0);
  check(await waitFor(`true`, 100).then(() => true), '点击发音按钮');
  for (let i = 0; i < 30 && hits.mp3 === mp3Before; i += 1) await sleep(200);
  console.log(`  假字典站的 mp3 命中次数: ${hits.mp3}（点击前 ${mp3Before}）`);
  check(hits.mp3 > mp3Before, `点击后**真的取到了音频**（站点侧计数 +${hits.mp3 - mp3Before}）——站点 JS 不可用，由我们接管`);
  await shot('dict-html-audio');

  console.log('\n===== ③b 笔顺动画（汉典 `data-gif`）：补全 + 我们插入 GIF 播放 =====');
  const gifBox = await evaluate(`(() => {
    const el = document.querySelector('.rd-dict .rd-dict-html [data-dict-gif]');
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { val: el.getAttribute('data-dict-gif'), legacy: el.hasAttribute('data-gif'),
             cursor: getComputedStyle(el).cursor, hasImg: !!el.querySelector('img.rd-dict-gif'),
             x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width) };
  })()`);
  console.log('  笔顺容器:', JSON.stringify(gifBox));
  check(!!gifBox, '结果里有笔顺动画容器（`[data-dict-gif]`）');
  check(!!gifBox && gifBox.val.startsWith('/api/proxy?') && gifBox.val.includes('bs.gif'),
    'GIF 地址已补全并走代理（`/api/proxy?u=…bs.gif`）');
  check(!!gifBox && gifBox.legacy === false, '原始 `data-gif` 已移除');
  check(!!gifBox && gifBox.hasImg === false, '点击前容器里**没有** GIF（站点行为：点了才播）');
  check(!!gifBox && gifBox.cursor === 'pointer', '容器显示为可点击（我们补的样式）');

  const gifBefore = hits.gif;
  await mouseAt('mouseMoved', gifBox.x, gifBox.y, 0);
  await mouseAt('mousePressed', gifBox.x, gifBox.y, 1);
  await mouseAt('mouseReleased', gifBox.x, gifBox.y, 0);
  await sleep(1200);
  const afterGif = await evaluate(`(() => {
    const el = document.querySelector('.rd-dict .rd-dict-html [data-dict-gif]');
    const im = el && el.querySelector('img.rd-dict-gif');
    return im ? { src: im.getAttribute('src'), w: im.naturalWidth, cls: im.className } : null;
  })()`);
  console.log('  点击后:', JSON.stringify(afterGif), '| 假站点 /bs.gif 命中', hits.gif, '（点击前', gifBefore, '）');
  check(!!afterGif, '点击后容器里插入了 GIF 图（`img.rd-dict-gif`）');
  check(!!afterGif && afterGif.src.startsWith('/api/proxy?'), 'GIF 经 `/api/proxy` 加载（服务端不转码 ⇒ 动画保留）');
  check(hits.gif > gifBefore, `GIF 真的从站点取到了（站点侧计数 +${hits.gif - gifBefore}）`);
  await waitFor(`(() => { const im = document.querySelector('.rd-dict .rd-dict-html img.rd-dict-gif'); return !!im && im.naturalWidth > 0; })()`, 8000);
  const gifLoaded = await evaluate(`(() => { const im = document.querySelector('.rd-dict .rd-dict-html img.rd-dict-gif'); return im ? im.naturalWidth : 0; })()`);
  check(gifLoaded > 0, `GIF **渲染出来了**（naturalWidth = ${gifLoaded}）`);

  // 再点一次 ⇒ 重新赋 src（带变化的 _r）⇒ 重播
  const src1 = afterGif?.src;
  await sleep(120);
  await mouseAt('mouseMoved', gifBox.x, gifBox.y, 0);
  await mouseAt('mousePressed', gifBox.x, gifBox.y, 1);
  await mouseAt('mouseReleased', gifBox.x, gifBox.y, 0);
  await sleep(600);
  const src2 = await evaluate(`(() => { const im = document.querySelector('.rd-dict .rd-dict-html img.rd-dict-gif'); return im ? im.getAttribute('src') : null; })()`);
  check(!!src2 && src2 !== src1, `再点一次会**重新赋 src**（重播：_r 变化 ${String(src1).slice(-10)} → ${String(src2).slice(-10)}）`);
  await shot('dict-html-gif');

  console.log('\n===== ④ 站点返回短文本/404 ⇒ 提示样式，不冒充正文 =====');
  check(await switchTab('短文本404'), '切到「短文本404」tab');
  check(await waitFor(`!!document.querySelector('.rd-dict .rd-dict-note')`, 20000), '渲染成「站点返回：…」提示块（不是释义正文）');
  const note = await evaluate(`(() => {
    const n = document.querySelector('.rd-dict .rd-dict-note');
    return n ? { text: n.textContent.replace(/\\s+/g, ' ').trim(), hasHtmlBox: !!document.querySelector('.rd-dict .rd-dict-html') } : null;
  })()`);
  console.log('  提示块:', JSON.stringify(note));
  check(!!note && note.text.includes('未收录该词'), '提示块里含站点返回的原文');
  check(!!note && note.hasHtmlBox === false, '此时**没有**走正文渲染分支（不会被当成释义）');
  await shot('dict-html-plain');

  console.log('\n===== ⑤ 否证：字典窗里没有 iframe =====');
  check((await evaluate(`document.querySelectorAll('.rd-dict iframe').length`)) === 0,
    '没有 iframe（海词 DENY / 汉典 SAMEORIGIN ⇒ 嵌框会被浏览器拒绝，故用新标签打开）');
  console.log('  页面报错:', JSON.stringify(consoleErrors.slice(0, 5)));
  check(consoleErrors.length === 0, '全程无页面报错');

  console.log(`\n===== 结果：pass=${pass} fail=${fail} =====`);
  process.exitCode = fail ? 1 : 0;
} catch (e) {
  console.error('探针异常:', e);
  process.exitCode = 2;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
  site.close();
}
