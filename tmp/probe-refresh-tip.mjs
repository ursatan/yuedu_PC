/**
 * ① 刷新按钮「详情/正文」隔离 + ② 长名 Tooltip —— 端到端验证（CDP）。
 *
 * 用法：APP=http://127.0.0.1:3402 node tmp/probe-refresh-tip.mjs
 *
 * 断言要点（不靠肉眼）：
 *   ① 目录视图点「↻ 刷新详情」→ 发出的 `/api/run` 的 action **必须是 detail**；
 *      正文视图点「↻ 刷新正文」→ action **必须是 content**，且**期间不得出现 detail 调用**、
 *      当前章节标题与阅读位置不变。
 *   ② `data-tip` 元素**被截断时**悬停要出 `.ht-bubble` 且文本=全名、位置在光标右下角；
 *      **没被截断时不许弹**（否则短名满屏气泡）。
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9247;
const APP = process.env.APP ?? 'http://127.0.0.1:3402';
const API = `${APP}/api`;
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

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws; let msgId = 0;
const pending = new Map();
/** 每次 `/api/run` 的 action（从 postData 里解出来） */
const runActions = [];
function send(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error(`${d.text} :: ${d.exception?.description ?? JSON.stringify(d).slice(0, 400)}`);
  }
  return r.result?.value;
}
const clickByText = (scope, re) => evaluate(`(() => {
  const b = [...document.querySelectorAll(${JSON.stringify(scope)} + ' button')].find((x) => ${re}.test(x.textContent || ''));
  if (!b) return 'no-btn';
  b.click(); return 'ok';
})()`);
const scrollToEl = (sel, nth = 0) => evaluate(`(() => {
  const el = document.querySelectorAll(${JSON.stringify(sel)})[${nth}];
  if (!el) return 0;
  el.scrollIntoView({ block: 'center' });
  return 1;
})()`);
const dispatchHover = (sel, nth = 0) => evaluate(`(() => {
  const el = document.querySelectorAll(${JSON.stringify(sel)})[${nth}];
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const x = Math.round(r.left + 30), y = Math.round(r.top + r.height / 2);
  for (const type of ['pointerover', 'pointermove']) {
    el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y }));
  }
  return { x, y, text: el.textContent.trim(), tip: el.getAttribute('data-tip'), vh: window.innerHeight };
})()`);
/**
 * 悬停：**先滚进视口、等滚动结束、再派发 pointerover**。
 *
 * ⚠️ 两个坑都踩过：
 *  ① 不滚进视口就取 rect ⇒ y 可能超出视口（实测 1374 vs 视口 760），
 *     合成"光标"落到屏幕外，气泡走「下方放不下翻到上方」分支，断言「在右下角」假失败；
 *  ② `scrollIntoView` 的滚动事件是**异步派发**的，而 HoverTip 在 `scroll` 上会立即收回 ⇒
 *     同一 tick 内"滚动 + hover"，滚动事件晚到一步把刚设的 120ms 计时器清掉 ⇒ 气泡永不出现。
 *     所以中间必须 `await sleep()` 让滚动落定。
 */
const hover = async (sel, nth = 0) => {
  if (!(await scrollToEl(sel, nth))) return null;
  await sleep(450);
  return dispatchHover(sel, nth);
};
const bubble = () => evaluate(`(() => {
  const el = document.querySelector('.ht-bubble');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { text: el.textContent, left: Math.round(r.left), top: Math.round(r.top) };
})()`);
const unhover = (sel, nth = 0) => evaluate(`(() => {
  const el = document.querySelectorAll(${JSON.stringify(sel)})[${nth}];
  if (el) el.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body }));
  return 1;
})()`);

try {
  let info;
  for (let i = 0; i < 40; i += 1) {
    try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
      return;
    }
    if (m.method === 'Network.requestWillBeSent' && String(m.params.request.url).includes('/api/run')) {
      let action = '(无体)';
      try { action = JSON.parse(m.params.request.postData ?? '{}').action ?? '(无 action)'; } catch { action = '(解析失败)'; }
      runActions.push(action);
    }
  };
  await send('Network.enable');
  await send('Runtime.enable');
  await send('Page.enable');

  // ================= ① 目录视图刷新 =================
  console.log('===== ①-a 目录视图：↻ 刷新详情 =====');
  /** 打开第一个可发现卡片 → 等目录出现（两者都可能因站点抖动而慢，统一在这里等） */
  async function openFirstCardDetail() {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/discovery/books` });
      let cards = 0;
      for (let i = 0; i < 600; i += 1) {
        cards = await evaluate(`document.querySelectorAll('.pcard').length`).catch(() => 0);
        if (cards > 0) break;
        await sleep(100);
      }
      if (!cards) {
        console.log('  ⚠️ 发现页未出卡片，重试一次…');
        continue;
      }
      await evaluate(`(() => { const c = document.querySelector('.pcard'); if (!c) return 0; (c.querySelector('.poster-wrap') || c).click(); return 1; })()`);
      for (let i = 0; i < 600; i += 1) {
        const n = await evaluate(`document.querySelectorAll('.se-mask .rd-ch').length`).catch(() => 0);
        if (n > 0) return true;
        await sleep(100);
      }
      console.log('  ⚠️ 详情/目录未就绪，重试一次…');
    }
    return false;
  }
  const ready = await openFirstCardDetail();
  check(ready, '发现页 → 详情浮层（目录已出现）');
  if (!ready) {
    console.log(`\n===== 结果：pass=${pass} fail=${fail}（站点波动，未完成）=====`);
    process.exit(1);
  }
  const tocBtn = await evaluate(`(() => {
    const b = [...document.querySelectorAll('.se-mask .se-head button')].find((x) => /刷新/.test(x.textContent));
    return b ? { label: b.textContent.trim(), title: b.getAttribute('title') } : null;
  })()`);
  console.log('  目录视图按钮:', JSON.stringify(tocBtn));
  check(!!tocBtn && /刷新详情/.test(tocBtn.label), `目录视图按钮文案 = 「${tocBtn?.label}」（应为刷新详情）`);
  check(/详情与目录/.test(tocBtn?.title ?? ''), `目录视图按钮 title 说明正确：${tocBtn?.title}`);

  runActions.length = 0;
  await clickByText('.se-mask .se-head', '/刷新/');
  await sleep(9000);
  console.log('  期间 /api/run:', JSON.stringify(runActions));
  check(runActions.includes('detail'), '目录视图刷新发的是 detail（重新加载详情+目录）');
  check(!runActions.includes('content'), '目录视图刷新不得发 content');

  // ================= ① 正文视图刷新 =================
  console.log('\n===== ①-b 正文视图：↻ 刷新正文 =====');
  // 挑一个「点击后真能出正文」的章节（前面几章里试）
  let opened = null;
  for (let k = 0; k < 3; k += 1) {
    await evaluate(`document.querySelectorAll('.se-mask .rd-ch')[${k}]?.click()`);
    for (let i = 0; i < 400; i += 1) {
      const st = await evaluate(`(() => ({
        has: !!document.querySelector('.se-mask .rd-toolbar'),
        loading: !!document.querySelector('.se-mask .rd-chapter') && document.querySelector('.se-mask .se-body')?.textContent.includes('加载中'),
      }))()`).catch(() => ({ has: false }));
      if (st.has && !st.loading) break;
      await sleep(100);
    }
    const title = await evaluate(`document.querySelector('.se-mask .rd-chapter')?.textContent.trim() ?? ''`);
    if (title) { opened = title; break; }
  }
  const bodyBtn = await evaluate(`(() => {
    const b = [...document.querySelectorAll('.se-mask .se-head button')].find((x) => /刷新/.test(x.textContent));
    return b ? { label: b.textContent.trim(), title: b.getAttribute('title') } : null;
  })()`);
  console.log('  已打开章节:', JSON.stringify(opened), '· 按钮:', JSON.stringify(bodyBtn));
  check(!!opened, `已进入正文视图（章节：${opened}）`);
  check(/刷新正文/.test(bodyBtn?.label ?? ''), `正文视图按钮文案 = 「${bodyBtn?.label}」（应为刷新正文）`);
  check(/正文/.test(bodyBtn?.title ?? ''), `正文视图按钮 title 说明正确：${bodyBtn?.title}`);

  runActions.length = 0;
  await clickByText('.se-mask .se-head', '/刷新/');
  await sleep(9000);
  console.log('  期间 /api/run:', JSON.stringify(runActions));
  check(runActions.includes('content'), '正文视图刷新发的是 content（只重新加载正文）');
  check(!runActions.includes('detail'), '★ 正文视图刷新**不得**发 detail（这就是「未隔离」的旧行为）');
  const after = await evaluate(`(() => ({
    title: document.querySelector('.se-mask .rd-chapter')?.textContent.trim() ?? '',
    paras: document.querySelectorAll('.se-mask .rd-content p').length,
    media: !!document.querySelector('.se-mask .rd-media video, .se-mask .rd-media .art-video-player, .se-mask .rd-media a.btn'),
    stillReading: !!document.querySelector('.se-mask .rd-toolbar'),
  }))()`);
  console.log('  刷新后:', JSON.stringify(after));
  check(after.title === opened, `刷新后仍是同一章（${after.title}）`);
  check(after.stillReading, '刷新后仍在阅读视图（没有退回目录）');

  // ================= ② Tooltip =================
  console.log('\n===== ② 长名 Tooltip =====');
  // 回到目录视图
  await clickByText('.se-mask .se-head', '/返回详情/');
  await sleep(600);
  // 把视口收窄 —— 章节名是否被截断取决于列宽，窄窗口下更容易命中（`minmax(200px,1fr)` 的列宽随窗口变）
  // 视口收窄到 640：目录列宽 minmax(240px,1fr) ⇒ 2 列，标题更容易被截断
  await send('Emulation.setDeviceMetricsOverride', { width: 640, height: 760, deviceScaleFactor: 1, mobile: false });
  await sleep(800);
  /**
   * 找一个「真被截断」的章节按钮。
   * ⚠️ 判据必须与组件一致：**看按钮本身**（`scrollWidth > clientWidth`），不是看里面的 `.t` ——
   * `.t` 是内联 span 且没有宽度约束，它自己永远不会被截断，真正裁剪的是外层 button。
   * （第一版探针就查的 `.t`，结果 2170 项里「一个截断的都没有」，白断言了一条。）
   */
  const trunc = await evaluate(`(() => {
    const bs = [...document.querySelectorAll('.se-mask .rd-ch')];
    const isTrunc = (b) => b.scrollWidth > b.clientWidth + 1;
    // 截断项优先取**最长标题**（最有代表性），没有就取最短的当反例
    const sorted = bs.map((b, i) => ({ i, len: (b.getAttribute('data-tip') ?? b.textContent).length, t: isTrunc(b) }))
      .sort((x, y) => y.len - x.len);
    const firstTrunc = sorted.find((x) => x.t);
    const firstFit = sorted.slice().reverse().find((x) => !x.t);
    const t = firstTrunc ? firstTrunc.i : -1;
    const fit = firstFit ? firstFit.i : -1;
    return { total: bs.length, trunc: t, fit,
      truncText: t >= 0 ? bs[t].getAttribute('data-tip') : null,
      truncLen: t >= 0 ? sorted[0].len : 0,
      fitText: fit >= 0 ? bs[fit].textContent.trim() : null,
      truncatedCount: bs.filter(isTrunc).length };
  })()`);
  console.log('  目录统计:', JSON.stringify(trunc));
  check(trunc.total > 0, `目录有 ${trunc.total} 项`);
  if (trunc.truncatedCount > 0) {
    check(!!trunc.truncText, `被截断的目录项带 data-tip（共 ${trunc.truncatedCount} 项被截断，最长 ${trunc.truncLen} 字）`);
  } else {
    // ① 修完（flex + 标题优先）之后，这个源的目录已经几乎不再截断 ⇒ 正向断言改为「跳过」而不是失败，
    //    tooltip 机制本身由**发现页卡片**那一段（一定被截断）继续兜住。
    console.log('  ⚠️ 该源目录在 640px 下没有截断项（① 修复后的预期现象）⇒ 跳过目录正向断言，由发现页卡片兜住');
  }

  if (trunc.trunc >= 0) {
    const h = await hover('.se-mask .rd-ch', trunc.trunc);
    await sleep(400);
    const b = await bubble();
    console.log('  悬停被截断项:', JSON.stringify(h), '→ 气泡:', JSON.stringify(b));
    check(!!b, '被截断的章节名悬停后弹出气泡');
    // 气泡内容 = `data-tip`（章节名本身），**不是** `textContent`（后者还含 VIP/付费 角标）
    check(b?.text === h?.tip, `气泡内容 = 完整章节名（${b?.text}）`);
    check(!!b && b.left >= (h?.x ?? 0) && b.top >= (h?.y ?? 0), `气泡在光标右下方（光标 ${h?.x},${h?.y} → 气泡 ${b?.left},${b?.top}）`);
    // 趁气泡还在，留一张图给用户看（脚本里"截屏"永远比口头描述可信）
    // ⚠️ `Page.captureScreenshot` 之后要**重新派发一次 hover 再截** —— 直接截会拍到没有气泡的那一帧
    //    （截屏本身会触发一次布局/滚动，而 HoverTip 在 scroll 上会立刻收回）。
    //    这里另挑一个「当前就在视口内 + 真被截断」的章节，避免依赖刚才那次的滚动位置。
    {
      const visTrunc = await evaluate(`(() => {
        const bs = [...document.querySelectorAll('.se-mask .rd-ch')];
        return bs.findIndex((b) => {
          const r = b.getBoundingClientRect();
          return r.top > 130 && r.bottom < 700 && b.scrollWidth > b.clientWidth + 1;
        });
      })()`);
      if (visTrunc >= 0) {
        await dispatchHover('.se-mask .rd-ch', visTrunc);
        await sleep(300);
        const shot = await send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(`${SHOTDIR}/hovertip-toc.png`, Buffer.from(shot.data, 'base64'));
      }
    }
    await unhover('.se-mask .rd-ch', trunc.trunc);
    await sleep(250);
    check((await bubble()) === null, '移开后气泡消失');
  }

  if (trunc.fit >= 0) {
    await hover('.se-mask .rd-ch', trunc.fit);
    await sleep(400);
    const b2 = await bubble();
    check(b2 === null, `没被截断的短章节名**不弹**气泡（${trunc.fitText}）`);
    await unhover('.se-mask .rd-ch', trunc.fit);
  }

  // 发现页卡片（② 的基准形态）也走同一个 Tooltip
  console.log('\n  -- 发现页卡片（与目录同一套 Tooltip）--');
  const shot1 = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/hovertip-toc.png`, Buffer.from(shot1.data, 'base64'));
  await evaluate(`document.querySelector('.se-mask .se-head button:last-child')?.click()`); // 关闭浮层
  await sleep(500);
  const cardH = await hover('.pcard .pc-line3');
  await sleep(400);
  const cardTip = await bubble();
  console.log('  卡片第三行:', JSON.stringify(cardH), '→ 气泡:', JSON.stringify(cardTip));
  check(!!cardTip && (cardTip?.text ?? '').length > 0, `卡片长文本悬停出气泡：${cardTip?.text}`);
  // 留一张「气泡在图上」的图：重新 hover → 立即截（截屏本身会触发 scroll，把气泡收掉）
  await dispatchHover('.pcard .pc-line3');
  await sleep(300);
  const beforeShot = await bubble();
  const shot2 = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/hovertip-card.png`, Buffer.from(shot2.data, 'base64'));
  const afterShot = await bubble();
  console.log('  截屏前后气泡还在吗:', JSON.stringify({ beforeShot: !!beforeShot, afterShot: !!afterShot }));
  await unhover('.pcard .pc-line3');
  await sleep(200);
  check((await bubble()) === null, '移开后气泡消失');

  console.log(`\n===== 结果：pass=${pass} fail=${fail} =====`);
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
process.exit(fail ? 1 : 0);
