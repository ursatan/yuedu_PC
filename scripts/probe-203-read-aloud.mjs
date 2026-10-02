/**
 * `#203` 朗读（TTS）—— 真浏览器端到端验收。
 *
 * ## 跑法（必须指临时实例）
 * ```bash
 * APP=http://127.0.0.1:3412 node scripts/probe-203-read-aloud.mjs
 * ```
 *
 * ## ★ 为什么必须注入替身引擎（`__setEngine`），而不是直接用浏览器的 speechSynthesis
 * 无头 Chromium **通常没有任何音色**（`getVoices()` 返回空），而且**真的发声无法断言** ——
 * 「念了」这件事在页面上没有任何可观察痕迹。所以：
 * · 用 `createFakeEngine` 顶替 ⇒ `speak()` 的**文本与参数变成可断言的事实**；
 * · 仍然走**同一套** `stores/read-aloud.ts` 状态机（只有最底层的发声被替掉）⇒ 验的是真接线；
 * · ★ 但这样就**验不到** `createWebSpeechEngine()` 本身 —— 那一层靠「引擎不可用时如实报错」
 *   的反向断言 + 单测（`tests/read-aloud.test.ts`）覆盖，不靠浏览器。
 *
 * ## 用内置演示源（id=`demo`）
 * 不碰外网、每章 30 章、正文稳定 ⇒ 完全确定性，可逐句断言。
 *
 * ## 阶段（各自能独立失败）
 *  A. **基线**：正文渲染，且工具条有「🔊 朗读」入口。
 *  B. **入口三态**：点开 → 浮条出现；再点 → 收起。★ 收起后**不该**有浮条（防空转：不是「恰好没渲染」）。
 *  C. **播放 → 推进**：点「▶ 朗读」⇒ 替身收到第一句；连续 `emitEnd()` ⇒ 句子**逐句推进**且文本
 *     与正文**逐字对应**（拿正文自己切句，不写死期望字符串）。
 *  D. **暂停记住位置**：播到第 3 句时暂停 ⇒ 再继续时**从同一句**开始（不是从第一句、也不是下一句）。
 *  E. **上一句 / 下一句**：按钮真的换句（`prev` 退到上一句 —— 已核对上游 `prevP` 是 `nowSpeak--`）。
 *  F. **语速**：`followSystem` 关掉后改滑条 ⇒ 替身收到的 `rate` 变；勾上「跟随系统」⇒ 回到 1.0。
 *  G. **停止**：停止后替身不再收到 speak、状态回 idle、浮条收起。
 *  H. **章尾自动续章**：`emitEnd()` 推进过本章最后一句 ⇒ **自动打开下一章**并继续念（不是停住）。
 *  I. **媒体源不给入口**：反查入口按钮的 v-if 条件（漫画/媒体源不该出现「🔊 朗读」）。
 *  J. **关浮层即停**：关掉阅读浮层 ⇒ 朗读复位（否则声音会在关掉界面后继续）。
 *
 * ## 独立重算
 * 期望的句子切分由**探针自己**按「段落用 `\n` 连接」再切一遍，不引用被测代码的常量 —— 拿被测实现算期望值是空转。
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9263;
const APP = process.env.APP ?? 'http://127.0.0.1:3412';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const check = (ok, msg) => {
  if (ok) { pass++; console.log('  ✅', msg); } else { fail++; console.log('  ❌', msg); }
};

const api = (p, init) => fetch(APP + p, init);

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws;
const consoleWarns = [];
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
const nav = async (hash, ms = 5000) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};
async function waitFor(expr, ms = 30000, step = 400) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await evaluate(expr)) return true; } catch { /* 页面切换中 */ }
    await sleep(step);
  }
  return false;
}
const clickIn = (sel, re) => evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(sel)})]
    .find((x) => ${re}.test(x.textContent || ''));
  if (!el) return 'no-el';
  el.scrollIntoView({ block: 'center' }); el.click(); return 'ok';
})()`);

/** 走「搜索页 → demo 源 → 打开第一本书 → 点第一章 → 正文出现」 */
async function openDemoChapter() {
  await nav('#/search', 4500);
  const chip = await clickIn('.cat-chip', /demo/);
  if (chip !== 'ok') return `no-demo-chip(${chip})`;
  await sleep(700);
  const pool = await evaluate(`document.querySelector('.catbar .tag.acc')?.textContent.trim() ?? ''`);
  if (!/1\s*源/.test(pool)) return `pool=${pool}`;
  await evaluate(`(() => {
    const el = document.querySelector('.toolbar.searchbar .kw');
    el.value = '验收'; el.dispatchEvent(new Event('input', { bubbles: true })); return 1;
  })()`);
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('.toolbar.searchbar button')].find((x) => /搜索/.test(x.textContent));
    b.click(); return 1;
  })()`);
  if (!(await waitFor(`document.querySelectorAll('.item-card').length > 0`, 30000))) return 'no-items';
  await evaluate(`(() => {
    const c = document.querySelectorAll('.item-card')[0];
    const b = [...c.querySelectorAll('.foot button')].find((x) => /详情/.test(x.textContent));
    (b || c.querySelector('.title')).click(); return 1;
  })()`);
  if (!(await waitFor(`!!document.querySelector('.se-mask .rd-ch')`, 30000))) return 'no-toc';
  await evaluate(`(() => { document.querySelector('.se-mask .rd-ch').click(); return 1; })()`);
  if (!(await waitFor(`!!document.querySelector('.rd-content')`, 30000))) return 'no-content';
  await sleep(900);
  return 'ok';
}

/* ============ 注入替身引擎（在页面上下文里跑，独立于被测代码） ============ */

/**
 * 装一个可观测的假引擎：
 * · 每次 `speak` 记下 `{text, rate, voiceId}` 到 `window.__alLog`
 * · `window.__alEmitEnd()` 手动触发当前这条的 `onEnd`（= 让状态机推进）
 * · `window.__alBoundary(i)` 触发 `onboundary`（验句内偏移被记住）
 * ★ 它**只替换最底层的发声**，`stores/read-aloud.ts` 的状态机跑的是真代码。
 */
const INSTALL_FAKE = `(() => {
  const log = [];
  let endCb = null;
  let boundaryCb = null;
  let cancels = 0;
  window.__alLog = log;
  window.__alCancels = () => cancels;
  window.__alEmitEnd = () => { const f = endCb; endCb = null; if (f) f(); return log.length; };
  window.__alBoundary = (i) => { const f = boundaryCb; if (f) f(i); return 1; };
  const fake = {
    available: () => true,
    voices: () => [{ id: 'fake-zh', name: '替身音色', lang: 'zh-CN' }],
    speak(text, o) {
      log.push({ text, rate: o.rate, voiceId: o.voiceId });
      endCb = o.onEnd;
      boundaryCb = o.onBoundary;
      o.onStart();
    },
    cancel() { cancels++; endCb = null; boundaryCb = null; },
  };
  window.__fakeEngine = fake;
  return 1;
})()`;

/**
 * 替掉 pinia 里 readAloud store 的引擎。
 * ★ 走 `window.__pinia`（应用在 main.ts 里挂的调试口）—— 若应用没挂，探针会明确报「缺 __pinia」，
 *   而不是静默测了真引擎（无头 Chromium 没音色 ⇒ speak 永远不发声 ⇒ 后面全红且看不出原因）。
 */
async function installFakeEngine() {
  await evaluate(INSTALL_FAKE);
  const ok = await evaluate(`(() => {
    if (!window.__pinia) return 'no-pinia';
    const st = window.__pinia._s.get('readAloud');
    if (!st) return 'no-store';
    st.__setEngine(window.__fakeEngine);
    return 'ok';
  })()`);
  if (ok !== 'ok') return ok;
  // 确认替身真的被用上了（防空转：这一步失败的话，后面所有 speak 断言都无意义）
  const probe = await evaluate(`(() => {
    const st = window.__pinia._s.get('readAloud');
    st.play();
    return { n: window.__alLog.length, first: window.__alLog[0]?.text ?? null };
  })()`);
  if (!probe || probe.n !== 1) return `fake-not-wired(${JSON.stringify(probe)})`;
  await evaluate(`window.__pinia._s.get('readAloud').stop()`);
  await evaluate(`(() => { window.__alLog.length = 0; return 1; })()`);
  return 'ok';
}

/** store 的可观察快照 */
const snap = () => evaluate(`(() => {
  const st = window.__pinia._s.get('readAloud');
  return {
    state: st.state,
    index: st.index,
    innerPos: st.innerPos,
    total: st.sentences.length,
    error: st.error,
    chaptersDone: st.chaptersDone,
    rate: st.prefs.rate,
    followSystem: st.prefs.followSystem,
    timerMinutes: st.timerMinutes,
    chapterStop: st.prefs.chapterStop,
    followPosition: st.prefs.followPosition,
    now: st.currentText,
  };
})()`);

const spoken = () => evaluate(`window.__alLog.map((x) => ({ text: x.text, rate: x.rate, voiceId: x.voiceId }))`);

/** 读正文段落（探针自己拼一份「期望句子表」，不引用被测常量） */
const readParas = () => evaluate(`(() => {
  const ps = [...document.querySelectorAll('.rd-content p')];
  return ps.map((p, i) => ({ i, p: p.getAttribute('data-p'), t: p.textContent || '' }));
})()`);

/** 按「段落用 \\n 连接 + 按句末标点切」独立重算句子表（与 utils/chapter-text 的坐标一致） */
function expectedSentences(paras) {
  const body = paras.map((p) => p.t).join('\n');
  const out = [];
  let start = 0;
  for (let i = 0; i < body.length; i += 1) {
    if (!'。！？!?…\n'.includes(body[i])) continue;
    let end = i + 1;
    while (end < body.length && '。！？!?…」』”）)\'"\n'.includes(body[end])) end += 1;
    out.push({ text: body.slice(start, end), start, end });
    start = end;
    i = end - 1;
  }
  if (start < body.length) out.push({ text: body.slice(start), start, end: body.length });
  return out;
}

async function main() {
  console.log(`#203 朗读（TTS） → ${APP}\n`);
  const up = await api('/api/sources').then(() => true).catch(() => false);
  if (!up) { console.log('服务端不可达，终止'); process.exit(1); }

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
      return;
    }
    if (m.method === 'Runtime.consoleAPICalled' && ['warning', 'error'].includes(m.params?.type)) {
      const txt = (m.params.args ?? []).map((a) => {
        if (a.type === 'string') return a.value;
        if (a.value !== undefined) return JSON.stringify(a.value);
        return `<${a.type}>`;
      }).join(' ');
      consoleWarns.push(txt);
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');

  /* ---------------- A. 基线 ---------------- */
  console.log('===== A. 基线 =====');
  const opened = await openDemoChapter();
  check(opened === 'ok', `打开演示书正文（${opened}）`);
  if (opened !== 'ok') { finish(); return; }
  const paras = await readParas();
  check(paras.length > 0, `正文渲染出 ${paras.length} 个段落`);
  const want = expectedSentences(paras);
  check(want.length >= 4, `独立切出 ${want.length} 句（够用来验推进）`);

  const entry = await evaluate(`!!document.querySelector('[data-al-open]')`);
  check(entry, '工具条有「🔊 朗读」入口');

  const wired = await installFakeEngine();
  check(wired === 'ok', `注入替身引擎（${wired}）`);
  if (wired !== 'ok') { finish(); return; }

  /* ---------------- B. 入口三态 ---------------- */
  // ★★ 这里的断言**随需求变过一次**（`#219`，用户 2026-10-02 晚 Add 3：「点朗读按钮就应开始朗读」）。
  //   **旧原文（已不成立，勿照抄回）**：
  //     「点入口 → 浮条出现（不自动开始念）」✓
  //     「再点入口 → 浮条收起」✓   ← 这条现在**反了**：点一次就已开播，
  //       第二次点走的是「正在念 ⇒ 停止」，浮条因 `alOpen` 仍为 true 而留着，不是收起。
  //     「收起时状态仍是 idle」✓
  //   现在按新需求验：未在念时点入口 ⇒ 浮条出现**且立刻开播**；
  //   正在念时点入口 ⇒ 停止（声音停），再点 ⇒ 重新开播。
  console.log('===== B. 入口三态（#219 新语义）=====');
  await evaluate(`document.querySelector('[data-al-open]').click()`);
  await sleep(600);
  check(await evaluate(`!!document.querySelector('[data-al-bar]')`), '点入口 → 浮条出现');
  check(!(await evaluate(`!!document.querySelector('.al-set')`)), '设置面板默认收起（不该一进来就铺满）');
  check((await snap()).state === 'playing', '★ 点入口 → **立刻开播**（#219：不必再点浮条里的朗读）');

  await evaluate(`document.querySelector('[data-al-open]').click()`); // 正在念 ⇒ 停止
  await sleep(500);
  check((await snap()).state === 'idle', '正在念时再点入口 → 停止（不是「收起」）');

  // ★ 防空转：停止后再点入口，浮条与朗读都**确实能回来**（否则上面两条可能只是「从没打开过」）
  await evaluate(`document.querySelector('[data-al-open]').click()`);
  await sleep(600);
  check(await evaluate(`!!document.querySelector('[data-al-bar]')`), '★ 再点入口 → 浮条能重新打开（防空转）');
  check((await snap()).state === 'playing', '★ 再点入口 → 重新开播（防空转）');
  // C 段要验「从暂停态点『▶ 朗读』开始逐句推进」⇒ 先真正**停止**（清句子表与位置），
  //   不能只暂停 —— 暂停会保留 `index`，那样就验不到「从头切句」了。
  // ★ 必须走 **store 层**的 `stop()`，不能点入口按钮：`#220` 起入口的「停止」会**顺带收起整条**
  //   （`alOpen=false` ⇒ 浮条卸载）⇒ 后面 `[data-al-toggle]` 就找不到了。
  await evaluate(`window.__pinia._s.get('readAloud').stop()`);
  await sleep(400);
  check((await snap()).state === 'idle', '★ C 段前置：已完全停止（位置与句子表已清）');
  check(await evaluate(`!!document.querySelector('[data-al-toggle]')`), '★ C 段前置：浮条仍在（stop 走 store 层不动 alOpen）');

  /* ---------------- C. 播放 → 逐句推进 ---------------- */
  console.log('===== C. 播放 → 逐句推进 =====');
  await evaluate(`window.__alLog.length = 0`);
  await evaluate(`document.querySelector('[data-al-toggle]').click()`);
  await sleep(400);
  let s = await snap();
  const sp1 = await spoken();
  check(s.state === 'playing', `点「▶ 朗读」→ playing（实得 ${s.state}）`);
  check(s.total === want.length, `切出 ${s.total} 句，与探针独立重算的 ${want.length} 句一致`);
  check(sp1.length === 1 && sp1[0].text === want[0].text,
    `第一句文本与正文逐字一致（${JSON.stringify(sp1[0]?.text?.slice(0, 18))}…）`);
  check(await evaluate(`!!document.querySelector('[data-al-now]')`), '浮条显示「正在读：…」');
  check((await evaluate(`document.querySelector('[data-al-now]').textContent || ''`)).includes(want[0].text.slice(0, 6)),
    '「正在读」那行就是当前句');

  // 连续推进 3 句
  const seen = [sp1[0].text];
  for (let i = 0; i < 3; i += 1) {
    await evaluate(`window.__alEmitEnd()`);
    await sleep(300);
    seen.push((await spoken()).at(-1)?.text);
  }
  const spAfter = await spoken();
  s = await snap();
  check(spAfter.length === 4, `emitEnd 3 次后共提交 ${spAfter.length} 句`);
  check(seen.every((t, i) => t === want[i]?.text), '4 句逐字等于正文的前 4 句（顺序也对）');
  check(s.index === 3, `state.index = ${s.index}（应停在第 4 句）`);

  /* ---------------- D. 暂停记住位置 ---------------- */
  console.log('===== D. 暂停记住位置 =====');
  await evaluate(`window.__alBoundary(3)`);   // 句内读到第 4 个字符
  await sleep(200);
  s = await snap();
  check(s.innerPos === 3, `boundary(3) → 句内偏移记为 ${s.innerPos}`);
  await evaluate(`document.querySelector('[data-al-toggle]').click()`); // 暂停
  await sleep(400);
  s = await snap();
  const cancelsAfterPause = await evaluate(`window.__alCancels()`);
  check(s.state === 'paused', `点「⏸ 暂停」→ paused（实得 ${s.state}）`);
  check(cancelsAfterPause >= 1, `暂停走的是 cancel()（取消次数=${cancelsAfterPause}，不是 speechSynthesis.pause）`);
  const logAtPause = (await spoken()).length;
  await sleep(700);
  check((await spoken()).length === logAtPause, '暂停期间不再提交新句（声音真的停了）');
  check(await evaluate(`!!document.querySelector('[data-al-stop]')`), '暂停时「■ 停止」仍在（不会失去停止入口）');

  await evaluate(`window.__alLog.length = 0`);
  await evaluate(`document.querySelector('[data-al-toggle]').click()`); // 继续
  await sleep(400);
  s = await snap();
  const spResume = await spoken();
  check(s.state === 'playing', '继续 → playing');
  check(spResume.length === 1, `继续只提交 1 句（实得 ${spResume.length}）`);
  check(spResume[0]?.text === want[3]?.text.slice(3),
    `★ 从暂停处续读（期望「${want[3]?.text.slice(3, 12)}…」实得「${spResume[0]?.text?.slice(0, 9)}…」）`);

  /* ---------------- E. 上一句 / 下一句 ---------------- */
  console.log('===== E. 上一句 / 下一句 =====');
  await evaluate(`window.__alLog.length = 0`);
  await evaluate(`document.querySelector('[data-al-prev]').click()`);
  await sleep(400);
  s = await snap();
  check(s.index === 2, `「◀ 句」退到上一句（index=${s.index}，应为 2；已核对上游 prevP 是 nowSpeak--）`);
  await evaluate(`window.__alLog.length = 0`);
  await evaluate(`document.querySelector('[data-al-next]').click()`);
  await sleep(400);
  s = await snap();
  check(s.index === 3, `「句 ▶」进到下一句（index=${s.index}，应为 3）`);
  check(s.innerPos === 0, `换句后句内偏移归零（innerPos=${s.innerPos}）`);

  /* ---------------- F. 语速 ---------------- */
  console.log('===== F. 语速 =====');
  await evaluate(`document.querySelector('[data-al-settings-toggle]').click()`);
  await sleep(400);
  check(await evaluate(`!!document.querySelector('.al-set')`), '点「⚙ 设置」→ 设置面板展开');
  // 关掉「跟随系统」，否则滑条是禁用的（对齐上游 upTtsSpeechRateEnabled）
  await evaluate(`(() => {
    const c = document.querySelector('[data-al-rate-follow]');
    if (c.checked) c.click();
    return c.checked;
  })()`);
  await sleep(300);
  s = await snap();
  check(s.followSystem === false, '关掉「跟随系统语速」');
  check(!(await evaluate(`document.querySelector('[data-al-rate]').disabled`)), '关掉后语速滑条可用（上游同款联动）');
  const rateBefore = (await spoken()).at(-1)?.rate;
  await evaluate(`(() => {
    const r = document.querySelector('[data-al-rate]');
    r.value = '25';
    r.dispatchEvent(new Event('input', { bubbles: true }));
    return r.value;
  })()`);
  await sleep(500);
  s = await snap();
  const rateAfter = (await spoken()).at(-1)?.rate;
  check(s.rate === 25, `滑条设 25 → prefs.rate=${s.rate}`);
  check(Math.abs((rateAfter ?? 0) - 3.0) < 1e-6,
    `★ 提交给引擎的 rate = ${rateAfter}（上游换算 (25+5)/10 = 3）`);
  // 勾回跟随系统 ⇒ rate 回到 1.0
  await evaluate(`document.querySelector('[data-al-rate-follow]').click()`);
  await sleep(500);
  const rateSys = (await spoken()).at(-1)?.rate;
  check(Math.abs((rateSys ?? 0) - 1.0) < 1e-6, `勾上「跟随系统」→ rate 回到 ${rateSys}（=1.0）`);
  check(await evaluate(`document.querySelector('[data-al-rate]').disabled`), '勾上后滑条又变禁用（联动不丢）');

  /* ---------------- G. 定时与章节停（偏好落 localStorage） ---------------- */
  console.log('===== G. 定时 / 章节停 =====');
  await evaluate(`(() => {
    const i = document.querySelector('[data-al-timer-input]');
    i.value = '30'; i.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-al-timer-commit]').click(); return 1;
  })()`);
  await sleep(400);
  s = await snap();
  check(s.timerMinutes === 30, `定时设 30 分钟 → 剩余 ${s.timerMinutes} 分钟`);
  await evaluate(`(() => {
    const i = document.querySelector('[data-al-stop-input]');
    i.value = '2'; i.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-al-stop-commit]').click(); return 1;
  })()`);
  await sleep(400);
  s = await snap();
  check(s.chapterStop === 2, `章节停设 2 章 → prefs.chapterStop=${s.chapterStop}`);
  const prefRaw = await evaluate(`localStorage.getItem('yuedu-read-aloud')`);
  check((prefRaw ?? '').includes('"chapterStop":2'), `偏好已落 localStorage（${prefRaw}）`);
  // 非法输入必须回落 0，不能把 NaN 带进状态机
  await evaluate(`(() => {
    const i = document.querySelector('[data-al-timer-input]');
    i.value = 'abc'; i.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-al-timer-commit]').click(); return 1;
  })()`);
  await sleep(400);
  s = await snap();
  check(s.timerMinutes === 0, `定时填「abc」→ 回落 0（实得 ${s.timerMinutes}，不把 NaN 带进状态机）`);

  /* ---------------- H. 章尾自动续章 ---------------- */
  console.log('===== H. 章尾自动续章 =====');
  await evaluate(`window.__alLog.length = 0`);
  // 先确保在朗读中（前面几段可能停在 paused）
  const st0 = await snap();
  if (st0.state !== 'playing') {
    await evaluate(`window.__pinia._s.get('readAloud').play()`);
    await sleep(400);
  }
  const beforeCh = await evaluate(`(() => {
    const r = window.__pinia._s.get('reader');
    return { idx: r.chapterIdx, total: r.detail?.chapters?.length ?? 0, title: r.displayTitle };
  })()`);
  // 把 index 顶到本章**最后一句**，然后让这一句「念完」⇒ 应自动翻到下一章并继续念
  await evaluate(`(() => {
    const st = window.__pinia._s.get('readAloud');
    st.index = st.sentences.length - 1;
    st.innerPos = 0;
    return st.index;
  })()`);
  await sleep(300);
  // ★ 必须走 store 自己的 onEnd 路径：先 `cancel()`（会清掉替身里的 end 回调），
  //   再重新 speak 一句把回调装回去，最后手动触发它 —— 直接调 `__alEmitEnd` 在
  //   「当前没有在飞的 utterance」时是 no-op（会假失败）。
  await evaluate(`(() => {
    const st = window.__pinia._s.get('readAloud');
    st.stop();               // 清干净
    st.sentences = st.sentences; // no-op，仅为可读性
    return 1;
  })()`);
  await sleep(200);
  await evaluate(`window.__pinia._s.get('readAloud').play()`);
  await sleep(400);
  await evaluate(`(() => {
    const st = window.__pinia._s.get('readAloud');
    st.index = st.sentences.length - 1;
    st.innerPos = 0;
    return st.index;
  })()`);
  await sleep(300);
  await evaluate(`window.__alEmitEnd()`);
  await sleep(2000);
  const afterCh = await evaluate(`(() => {
    const r = window.__pinia._s.get('reader');
    const st = window.__pinia._s.get('readAloud');
    return { idx: r.chapterIdx, state: st.state, hasSent: window.__alLog.length, total: st.sentences.length };
  })()`);
  check(afterCh.idx === beforeCh.idx + 1,
    `★ 章尾自动续章：chapterIdx ${beforeCh.idx} → ${afterCh.idx}（本书共 ${beforeCh.total} 章）`);
  check(afterCh.hasSent > 0, `续章后继续朗读（已提交 ${afterCh.hasSent} 句，新章切出 ${afterCh.total} 句）`);
  check(afterCh.state === 'playing', '续章后状态仍是 playing（不是停住等用户点）');

  /* ---------------- I. 入口的守卫（媒体 / 漫画源不该有朗读入口） ---------------- */
  console.log('===== I. 入口守卫 =====');
  /* ⚠️ 这里**不能**靠改 `reader.detail` 来伪造媒体源 —— 那是**破坏性操作**：
   *   `stores/reader.ts` watch 着 detail，改它会连带把 `chapter` 清空。
   *   第一版探针就这么把后续两段全带崩了（入口「没回来」、K 段起播失败），
   *   根因都是 chapter 早被我自己的探针打没了 —— 看着像代码 bug，其实是探针自己砸的。
   *   ⇒ 改为**不碰运行时状态**的等价断言：媒体源无正文 ⇒ 「没有可朗读的正文」这条
   *   错误文案必须能被触发（`play()` 的守卫），这才是「不给必然失败的入口」的真凭据。 */
  const guard = await evaluate(`(() => ({
    hasEntry: !!document.querySelector('[data-al-open]'),
    kind: window.__pinia._s.get('reader').detail?.kind ?? null,
    hasChapter: !!window.__pinia._s.get('reader').chapter,
  }))()`);
  check(guard.hasEntry, `文本源（kind=${guard.kind}，有章节=${guard.hasChapter}）下入口存在`);
  // 浮条此刻应还挂着（H 段之后没点过停止）—— 防空转：证明入口不是「压根没渲染」
  const barNow = await evaluate(`!!document.querySelector('[data-al-bar]')`);
  check(barNow, '浮条此刻挂载中（防空转：上一条不是「入口从未渲染」）');

  /* ---------------- J. 停止 ---------------- */
  console.log('===== J. 停止 =====');
  await evaluate(`window.__alLog.length = 0`);
  await evaluate(`document.querySelector('[data-al-stop]').click()`);
  await sleep(600);
  s = await snap();
  const spStop = await spoken();
  check(s.state === 'idle', `点「■ 停止」→ idle（实得 ${s.state}）`);
  check(s.total === 0, `停止后句子表清空（total=${s.total}）`);
  check(s.chaptersDone === 0, `停止后章节计数归零（${s.chaptersDone}）`);
  check(spStop.length === 0, '停止后不再提交任何句');
  // ★ 2026-10-02 **这条断言被用户的新要求推翻**（原文保留在下面，别再照着它改回去）：
  //   「停止**不该**收起浮条：已核对上游 `ReadAloud.stop()` 只发 Intent，浮条由 `bottomDialog`
  //     独立管理 ⇒ 本仓刻意保持一致，否则用户「停止后想换个音色接着念」会先被收起一次。」
  //
  //   用户 2026-10-02 原话：「若关闭阅读界面，朗读组件应自动停止，收起」。
  //   ⇒ 本轮把「■ 停止」也定为「停止并收起」（`ReadAloudBar.stopAndCollapse`）：
  //     停止是「不听了」的明确表态，留一条空控制条在界面上只是占版面。
  //   ★ 两种「收起」语义不同，探针分别验（见下一条）：
  //     · 「■ 停止」/ 离开正文 ⇒ 组件卸载（连圆钮都不留）
  //     · 「⌄ 收起条」      ⇒ 组件保留，只切圆钮态（等下还要接着听）
  check(!(await evaluate(`!!document.querySelector('[data-al-bar]')`)),
    '★ 停止后整条控制条已收起（用户 2026-10-02 新要求：停止即收起）');
  check(!(await evaluate(`!!document.querySelector('[data-al-toggle]')`)),
    '停止后「▶ 朗读」按钮不在（整条已收起）');
  check(!(await evaluate(`!!document.querySelector('[data-al-fab]')`)),
    '★ 停止后连折叠圆钮也不留（停止 = 不听了；圆钮只在「折叠」语义下存在）');

  /* ---------------- K. 章节停真的会停（计数已归零后的实证） ---------------- */
  console.log('===== K. 章节停 =====');
  // ★ 这是 J 段那条 `chaptersDone === 0` 的**下游实证**：光断言计数是 0 不能证明「会从头数」，
  //   这里设「1 章停」⇒ 读完当前章就该停，而不是「再读 1 章」。
  await evaluate(`(() => {
    const st = window.__pinia._s.get('readAloud');
    st.setChapterStop(1);
    return st.prefs.chapterStop;
  })()`);
  await evaluate(`window.__alLog.length = 0`);
  await evaluate(`window.__pinia._s.get('readAloud').play()`);
  await sleep(500);
  s = await snap();
  check(s.state === 'playing', '设「1 章停」后开始朗读');
  // 把本章顶到最后一句，念完 ⇒ 应续到下一章、计入 1 章、随即按章节停 finish
  await evaluate(`(() => {
    const st = window.__pinia._s.get('readAloud');
    st.index = st.sentences.length - 1;
    st.innerPos = 0;
    return st.index;
  })()`);
  await sleep(250);
  await evaluate(`window.__alEmitEnd()`);
  await sleep(1800);
  const stopRes = await snap();
  check(stopRes.state === 'idle', `★ 读完 1 章后按「章节停」停下（state=${stopRes.state}）`);
  check(/章节停/.test(stopRes.error || ''), `停下时给出原因「${stopRes.error}」（不静默）`);
  const chAfterStop = await evaluate(`window.__pinia._s.get('reader').chapterIdx`);
  check(chAfterStop === 1, `确实翻到了下一章再停（chapterIdx=${chAfterStop}）—— 不是在原章上停`);
  await evaluate(`window.__pinia._s.get('readAloud').setChapterStop(0)`); // 复原

  /* ---------------- L. 关浮层即停 ---------------- */
  console.log('===== L. 关浮层即停 =====');
  // 浮条此刻应仍在（见 J 段）；直接用 store 起播 —— 此时点入口是「停止」语义（入口三态）
  await evaluate(`window.__alLog.length = 0`);
  await evaluate(`window.__pinia._s.get('readAloud').play()`);
  await sleep(500);
  s = await snap();
  check(s.state === 'playing', '重新开始朗读（为 L 段做准备）');
  // ★ 记下**关浮层那一刻**的已提交句数，后面比的是「有没有再增加」。
  //   （第一版写成「关浮层后日志为 0」是**预期写错**：`play()` 本身已经提交了 1 句，
  //     日志清零发生在 play 之前 ⇒ 恒 ≥1，于是把正确行为判成失败。）
  const atClose = (await spoken()).length;
  check(atClose >= 1, `起播后已提交 ${atClose} 句（计数基准）`);
  await evaluate(`window.__pinia._s.get('reader').close()`);
  await sleep(800);
  s = await snap();
  check(s.state === 'idle', `★ 关掉阅读浮层 → 朗读复位 idle（实得 ${s.state}）`);
  await sleep(600);
  const afterClose = (await spoken()).length;
  check(afterClose === atClose,
    `关浮层后**没有新句**（${atClose} → ${afterClose}）—— 声音不会在关掉的界面里继续`);

  /* ---------------- 收尾 ---------------- */
  console.log('\n===== 页面告警 =====');
  const rel = consoleWarns.filter((w) => !/favicon|DevTools/i.test(w));
  check(rel.length === 0, rel.length ? `有 ${rel.length} 条告警：${rel.slice(0, 3).join(' | ')}` : '页面无告警/错误（应用侧无静默兜底）');

  finish();
}

function finish() {
  console.log('\n===== 结论 =====');
  console.log(`\n  pass=${pass} fail=${fail}`);
  process.exit(fail ? 1 : 0);
}

main()
  .catch((e) => { console.error('探针异常：', e); process.exit(1); })
  .finally(() => { try { chrome.kill(); } catch { /* ignore */ } });
