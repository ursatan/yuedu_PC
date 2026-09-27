/**
 * 4-1 漫画图片加载态探针（CDP）。
 *
 * 为什么要单独测：图片的「未加载 / 加载中 / 失败可重试」三种态在**真实漫画章**里才有意义
 * （文本源没有图）。这里用 51漫画（`bookSourceType=2`）的一话（24 张图）做真实样本。
 *
 * 做法：先用接口拿一条真实搜索结果，把它**种进书架的 localStorage**（探针的确定性入口，
 * 避免依赖发现页翻页），再走「书架 → 继续」进阅读器 —— 与用户路径一致。
 *
 * 用法：APP=http://127.0.0.1:3403 node tmp/probe-comic-img.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9253;
const APP = process.env.APP ?? 'http://127.0.0.1:3403';
const API = `${APP}/api`;
const SID = process.env.SID ?? 'https___51acgs.com';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTDIR = 'F:/yuedu_PC/tmp/ui-shots';
mkdirSync(SHOTDIR, { recursive: true });

let pass = 0;
let fail = 0;
const check = (ok, msg) => {
  if (ok) { pass++; console.log('  ✅', msg); } else { fail++; console.log('  ❌', msg); }
};

const post = async (b) => (await (await fetch(`${API}/run`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify(b), signal: AbortSignal.timeout(120000),
})).json());

// ---- 先准备一条真实漫画搜索结果 ----
const sr = await post({ sourceId: SID, action: 'search', keyword: process.env.KW ?? '斗罗' });
const item = (sr.items ?? [])[0];
if (!item) {
  console.log('搜索无结果（站点波动），退出');
  process.exit(1);
}
console.log(`漫画搜索：${String(item.title).slice(0, 30)} · sourceId=${SID}`);

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1200,1000', 'about:blank',
], { stdio: 'ignore' });
let ws; let msgId = 0;
const pending = new Map();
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

try {
  for (let i = 0; i < 40; i += 1) {
    try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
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
  await send('Network.enable');
  await send('Runtime.enable');
  await send('Page.enable');

  // 先到应用页（同源）再写 localStorage
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/` });
  await sleep(2500);
  const seeded = await evaluate(`(() => {
    const key = ${JSON.stringify(SID)} + '|' + JSON.stringify(${JSON.stringify(item.payload)});
    const entry = {
      key, sourceId: ${JSON.stringify(SID)}, payload: ${JSON.stringify(item.payload)},
      title: ${JSON.stringify(String(item.title ?? ''))},
      ${item.cover ? `cover: ${JSON.stringify(String(item.cover))},` : ''}
      kind: 'image',
    };
    localStorage.setItem('yuedu-bookshelf', JSON.stringify([entry]));
    return JSON.parse(localStorage.getItem('yuedu-bookshelf')).length;
  })()`);
  console.log('  已种入书架 1 条:', seeded);

  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/shelf` });
  for (let i = 0; i < 400; i += 1) {
    const n = await evaluate(`document.querySelectorAll('.book-card').length`).catch(() => 0);
    if (n > 0) break;
    await sleep(100);
  }
  const opened = await evaluate(`(() => {
    const b = [...document.querySelectorAll('.book-card .cover-btn')].find((x) => /开始|继续/.test(x.textContent));
    if (!b) return 'no-btn';
    b.click(); return 'ok';
  })()`);
  console.log('  点书架卡片:', opened);
  /** 等图片包装出现；等了 8s 还没有就说明浮层停在**详情/目录**视图（书架条目没有 lastChapter 时
   *  不会自动开章）⇒ 点第一个非卷章再等一次。 */
  const waitImgs = async (ms) => {
    for (let i = 0; i < ms / 100; i += 1) {
      const n = await evaluate(`document.querySelectorAll('.se-mask .rd-imgwrap').length`).catch(() => 0);
      if (n > 0) return n;
      await sleep(100);
    }
    return 0;
  };
  if (!(await waitImgs(8000))) {
    const diag = await evaluate(`(() => ({
      mask: !!document.querySelector('.se-mask'),
      toolbar: !!document.querySelector('.se-mask .rd-toolbar'),
      toc: document.querySelectorAll('.se-mask .rd-ch').length,
      imgtext: document.querySelectorAll('.se-mask .rd-imgtext').length,
      contentCls: document.querySelector('.se-mask .rd-content')?.className ?? null,
    }))()`);
    console.log('  8s 内没出图片包装，浮层现状:', JSON.stringify(diag));
    await evaluate(`document.querySelectorAll('.se-mask .rd-ch')[0]?.click()`);
    await waitImgs(60000);
  }

  /** 页面态的等待器 —— 图片走 CDN + 代理，慢（24 张、6 并发），所有断言前必须先落定 */
  const waitFor = async (expr, ms) => {
    for (let i = 0; i < ms / 100; i += 1) {
      if (await evaluate(expr).catch(() => false)) return true;
      await sleep(100);
    }
    return false;
  };

  console.log('\n===== 4-1 图片加载态 =====');
  // ① 占位/加载提示：包装刚出现时**一张都还没加载**，应当全是 loading + 转圈
  const early = await evaluate(`(() => {
    const wraps = [...document.querySelectorAll('.se-mask .rd-imgwrap')];
    return {
      wraps: wraps.length,
      imgs: wraps.map((w) => w.querySelector('img')).filter(Boolean).length,
      loading: wraps.filter((w) => w.classList.contains('loading')).length,
      placeholderH: wraps[0] ? Math.round(wraps[0].getBoundingClientRect().height) : 0,
      hasSpinner: !!document.querySelector('.se-mask .rd-imgload .rd-spin'),
      spinnerText: document.querySelector('.se-mask .rd-imgload')?.textContent.replace(/\\s+/g, ' ').trim() ?? null,
    };
  })()`);
  console.log('  刚打开这一话:', JSON.stringify(early));
  check(early.wraps > 1 && early.wraps === early.imgs, `每张图都有独立包装（${early.wraps} 张）`);
  check(early.loading === early.wraps, `未加载的图全部有占位 + 加载提示（${early.loading}/${early.wraps}，占位高 ${early.placeholderH}px）`);
  check(early.hasSpinner, `占位里有转圈动画；文案：${early.spinnerText}`);

  // ② 等到第一张真加载完 → 应变成 ok（占位收起）
  const gotOk = await waitFor(`document.querySelectorAll('.se-mask .rd-imgwrap.ok').length > 0`, 60000);
  // ⚠️ 量「已加载的那一张」本身（首个 .ok 包装），不是 wraps[0] —— 懒加载下先加载的不一定是第一张，
  //    第一版就是量错元素导致「占位没收起」的假失败。
  const afterLoad = await evaluate(`(() => {
    const wraps = [...document.querySelectorAll('.se-mask .rd-imgwrap')];
    const firstOk = wraps.find((w) => w.classList.contains('ok'));
    return {
      ok: wraps.filter((w) => w.classList.contains('ok')).length,
      loading: wraps.filter((w) => w.classList.contains('loading')).length,
      placeholderH: 240,
      okH: firstOk ? Math.round(firstOk.getBoundingClientRect().height) : 0,
      okHasSpinner: !!firstOk?.querySelector('.rd-spin'),
      okImgW: firstOk?.querySelector('img')?.naturalWidth ?? 0,
      complete: [...document.querySelectorAll('.se-mask .rd-imgwrap img')].filter((i) => i.complete && i.naturalWidth > 0).length,
    };
  })()`);
  console.log('  加载中/已加载:', JSON.stringify(afterLoad));
  check(gotOk && afterLoad.ok > 0, `图片加载完成后进入 ok 态（${afterLoad.ok} 张；真实解码完成 ${afterLoad.complete} 张）`);
  check(afterLoad.okH !== 240 && afterLoad.okH > 0, `已加载的那张占位收起（高 ${afterLoad.okH}px，≠ 占位 240px；原图宽 ${afterLoad.okImgW}px）`);
  check(!afterLoad.okHasSpinner, '已加载的那张不再显示转圈');
  const shot0 = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/comic-img-loading.png`, Buffer.from(shot0.data, 'base64'));

  // ③ 人为把一张打成不可达地址 → 应出现「第 N 张加载失败 + ↻ 重新加载」
  const broke = await evaluate(`(() => {
    const wraps = [...document.querySelectorAll('.se-mask .rd-imgwrap')];
    const w = wraps[3]; const img = w?.querySelector('img');
    if (!img) return 'no-img';
    img.src = '/api/proxy?u=' + encodeURIComponent('https://no-such-host.invalid/x.jpg') + '&sid=' + encodeURIComponent(${JSON.stringify(SID)});
    return 'ok';
  })()`);
  await waitFor(`document.querySelectorAll('.se-mask .rd-imgwrap')[3]?.classList.contains('err') === true`, 30000);
  const failState = await evaluate(`(() => {
    const w = document.querySelectorAll('.se-mask .rd-imgwrap')[3];
    return { cls: w?.className ?? null, text: w?.querySelector('.rd-imgfail')?.textContent.replace(/\\s+/g, ' ').trim() ?? null,
             hasBtn: !!w?.querySelector('.rd-imgfail button') };
  })()`);
  console.log('  打断第 4 张后:', JSON.stringify(failState), `（注入 ${broke}）`);
  check(failState.cls?.includes('err') === true, '失败的那张进入 err 态');
  check(!!failState.text && /加载失败/.test(failState.text), `失败位置显示原因：${failState.text}`);
  check(failState.hasBtn, '失败位置提供「↻ 重新加载」按钮');
  const shot1 = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/comic-img-failed.png`, Buffer.from(shot1.data, 'base64'));

  // ④ 点重试：离开 err 态，且请求带上缓存穿透参数
  await evaluate(`document.querySelectorAll('.se-mask .rd-imgwrap')[3]?.querySelector('.rd-imgfail button')?.click()`);
  await sleep(500);
  const retried = await evaluate(`(() => {
    const w = document.querySelectorAll('.se-mask .rd-imgwrap')[3];
    const img = w?.querySelector('img');
    const src = String(img?.src ?? '');
    return { cls: w?.className ?? null, srcHasRetry: /[?&]_r=1(&|$)/.test(src), srcTail: src.slice(-30) };
  })()`);
  console.log('  点重试后:', JSON.stringify(retried));
  check(retried.cls?.includes('err') !== true, '重试后离开 err 态（回到加载中）');
  check(retried.srcHasRetry, `重试请求带缓存穿透参数（src 尾部 …${retried.srcTail}）`);

  console.log(`\n===== 结果：pass=${pass} fail=${fail} =====`);
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
process.exit(fail ? 1 : 0);
