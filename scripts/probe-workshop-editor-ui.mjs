/**
 * 规则工坊「源编辑界面」的用户实测四条（2026-09-29 Add①②）—— 浏览器级验收。
 *
 * 覆盖（每条都能单独失败）：
 *  ① **MacCMS 源有「分组 (group)」入口**，且**改完保存真的落进源 JSON**（不是只改界面）；
 *  ② **提示语整页只剩一条**且**在该 tab 内容的最上方**（此前每字段一条 + 末尾一条）；
 *  ③ **所有编辑框初始高度相同**；回车换行**向下拉伸**，**最多 9 行**（超过则不再长高）；
 *  ④ **编辑区上下同色**（外层 `.rfe-box` 的底色 == CodeMirror 编辑器的底色）。
 *
 * ⚠️ ④ 必须比 computed style，不能靠肉眼看截图：色差只有 2px 级时人眼会漏，
 *    而它的真因（编辑器只有内容高、外框比它高）正是这类「静默不一致」。
 *
 * 用法（**临时数据目录 + 临时 CMS 目录** —— 探针会真的改源，
 * 走一遍 UI 保存必然给源 JSON 留下一个 `"group": ""` 之类的键，所以两处都用副本）：
 *   cp -r apps/server/sources/cms tmp/e2e-cms
 *   PORT=3407 YUEDU_DATA_DIR=tmp/e2e-x YUEDU_CMS_DIR=tmp/e2e-cms YUEDU_BOOK_DIR=data/sources/book-482 …
 *   APP=http://127.0.0.1:3407 node scripts/probe-workshop-editor-ui.mjs
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9246;
const APP = process.env.APP ?? 'http://127.0.0.1:3407';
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

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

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
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result?.value;
}
const nav = async (hash, ms = 5000) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};
async function waitFor(fn, ms = 20_000, step = 300) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}
const getJson = async (p) => (await fetch(`${APP}${p}`)).json();

/* ---------------- 页面内小工具（模板串里**别写反引号**） ---------------- */

/** 切到某个 tab（按文案） */
const clickTab = (name) => `(() => {
  const b = [...document.querySelectorAll('.we-tab')].find((x) => (x.textContent || '').trim() === ${JSON.stringify(name)});
  if (!b) return 'no-tab';
  b.click();
  return 'ok';
})()`;
/** 字段 label 文案列表 */
const fieldLabels = `[...document.querySelectorAll('.we-field label')].map((l) => (l.textContent || '').trim())`;
/** 提示语与几何 */
const hintInfo = `(() => {
  const tips = [...document.querySelectorAll('.rfe-tip')];
  const top = document.querySelector('.we-hint-top');
  const firstField = document.querySelector('.we-field');
  const t = top ? top.getBoundingClientRect() : null;
  const f = firstField ? firstField.getBoundingClientRect() : null;
  return {
    perFieldTips: tips.length,
    topTipText: top ? (top.textContent || '').replace(/\\s+/g, ' ').trim() : null,
    topTipCount: document.querySelectorAll('.we-hint-top').length,
    /** 提示是否在第一个字段**上方**（几何判据，比 DOM 顺序可靠） */
    aboveFirstField: t && f ? t.bottom <= f.top + 1 : null,
  };
})()`;
/** 所有编辑框的外框高度 + 底色 */
const boxesInfo = `(() => {
  const boxes = [...document.querySelectorAll('.rfe-box')];
  return boxes.map((b) => {
    const ed = b.querySelector('.cm-editor');
    const cs = getComputedStyle(b);
    const es = ed ? getComputedStyle(ed) : null;
    return {
      h: Math.round(b.getBoundingClientRect().height),
      bg: cs.backgroundColor,
      edBg: es ? es.backgroundColor : null,
    };
  });
})()`;
/** 在某一个框里敲 N 次回车（真实键盘事件，Vue/CM 都认） */
const typeNewlines = (idx, n) => `(() => {
  const box = document.querySelectorAll('.rfe-box')[${idx}];
  if (!box) return 'no-box';
  const ed = box.querySelector('.cm-content');
  if (!ed) return 'no-content';
  ed.focus();
  return 'ok';
})()`;
const editorContent = (idx) => `(() => {
  const box = document.querySelectorAll('.rfe-box')[${idx}];
  const cm = box && box.querySelector('.cm-content');
  return cm ? cm.textContent : null;
})()`;

try {
  let info;
  for (let i = 0; i < 40; i += 1) {
    try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  if (!info) throw new Error('chrome 未就绪');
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
  await send('Runtime.enable');
  await send('Page.enable');

  /* ---------- 预言机：挑一个 maccms 源 + 一个 legado 源 ---------- */
  const all = ((await getJson('/api/sources')).sources ?? []);
  const cmsSrc = all.find((s) => s.kind === 'maccms');
  const legadoSrc = all.find((s) => s.kind === 'legado' && s.loginKind === 'none');
  check(!!cmsSrc && !!legadoSrc, `预言机：maccms 源「${cmsSrc?.name}」· legado 源「${legadoSrc?.name}」`);

  /* ================= ① MacCMS 基本页有分组入口，且保存后落进 JSON ================= */
  console.log('\n【① MacCMS 源：「基本」页要有「分组 (group)」入口，且保存真的落盘】');
  const before = (await getJson(`/api/sources/${encodeURIComponent(cmsSrc.id)}`)).raw ?? {};
  const oldGroup = String(before.group ?? '');
  const newGroup = `探针分组-${Date.now() % 100000}`;

  await nav(`#/workshop?id=${encodeURIComponent(cmsSrc.id)}`);
  await waitFor(async () => (await evaluate(`!!document.querySelector('.we-head')`)) ? 'y' : null);
  await evaluate(clickTab('基本'));
  await sleep(700);
  const labels = (await evaluate(fieldLabels)) ?? [];
  check(labels.some((l) => /^分组 \(group\)/.test(l)), `「基本」页有「分组 (group)」（实得：${labels.join(' | ')}）`);

  // 用真实键盘往该字段写值（先点进它的编辑区）
  const idx = labels.findIndex((l) => /^分组 \(group\)/.test(l));
  const e1 = await evaluate(`(() => {
    const f = document.querySelectorAll('.we-field')[${idx}];
    const cm = f && f.querySelector('.cm-content');
    if (!cm) return 'no-content';
    cm.focus();
    return 'ok';
  })()`);
  check(e1 === 'ok', `聚焦「分组」字段的编辑区（${e1}）`);
  // 全选后输入
  await send('Input.dispatchKeyEvent', { type: 'keyDown', modifiers: 2, key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers: 2, key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 });
  await send('Input.insertText', { text: newGroup });
  await sleep(500);
  const typed = await evaluate(editorContent(idx));
  check(String(typed ?? '').includes(newGroup), `编辑区已写入「${newGroup}」（实得 ${JSON.stringify(String(typed ?? '').slice(0, 40))}）`);

  const saved = await evaluate(`(() => {
    const b = [...document.querySelectorAll('.we-actions .btn')].find((x) => (x.textContent || '').includes('保存'));
    if (!b) return 'no-btn';
    b.click();
    return 'ok';
  })()`);
  check(saved === 'ok', `点「保存」（${saved}）`);
  const persisted = await waitFor(async () => {
    const raw = (await getJson(`/api/sources/${encodeURIComponent(cmsSrc.id)}`)).raw ?? {};
    return String(raw.group ?? '') === newGroup ? raw.group : null;
  }, 12_000, 400);
  check(
    persisted === newGroup,
    `★ 服务端源 JSON 里的 group 已变成「${newGroup}」（改前是「${oldGroup}」）—— 这条才是「入口真的能用」`,
  );
  /**
   * 复位。
   *
   * ⚠️ 复位只能把值写回**空串**，**删不掉那个键** —— 走一遍 UI 保存必然给源 JSON 留下
   * `"group": ""`。所以探针要求服务端用**临时 `YUEDU_CMS_DIR`**（见文件头的用法），
   * 被改脏的是临时副本，仓库里的 `apps/server/sources/cms/sample-cms.json` 一个字节都不动。
   */
  await evaluate(`(() => {
    const f = document.querySelectorAll('.we-field')[${idx}];
    const cm = f && f.querySelector('.cm-content');
    if (cm) cm.focus();
    return 'ok';
  })()`);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', modifiers: 2, key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers: 2, key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 });
  await send('Input.insertText', { text: oldGroup });
  await sleep(300);
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('.we-actions .btn')].find((x) => (x.textContent || '').includes('保存'));
    if (b) b.click();
    return 'ok';
  })()`);
  const restored = await waitFor(async () => {
    const raw = (await getJson(`/api/sources/${encodeURIComponent(cmsSrc.id)}`)).raw ?? {};
    return String(raw.group ?? '') === oldGroup ? 'y' : null;
  }, 12_000, 400);
  check(!!restored, `已把 group 复位成「${oldGroup}」（值层面不留痕；键本身删不掉，见注释）`);

  /* ================= ② 提示语：只剩一条且在 tab 顶部 ================= */
  console.log('\n【② 提示语：整页只剩一条，且在 tab 内容最上方】');
  await nav(`#/workshop?id=${encodeURIComponent(cmsSrc.id)}`);
  await waitFor(async () => (await evaluate(`!!document.querySelector('.we-head')`)) ? 'y' : null);
  await evaluate(clickTab('基本'));
  await sleep(700);
  const h1 = await evaluate(hintInfo);
  check(h1?.perFieldTips === 0, `逐字段提示已删除（实得 ${h1?.perFieldTips} 条）`);
  check(h1?.topTipCount === 1, `顶部提示恰好 1 条（实得 ${h1?.topTipCount} 条）`);
  check(/双击编辑区进入增强编辑/.test(h1?.topTipText ?? ''), `文案正确（实得「${String(h1?.topTipText).slice(0, 60)}…」）`);
  check(h1?.aboveFirstField === true, '提示位于**第一个字段上方**（几何判据）');

  /* ================= ③ 高度：初始一致 + 自动拉伸到 9 行 ================= */
  console.log('\n【③ 编辑框：初始高度一致、回车自动拉伸、最多 9 行】');
  const boxes0 = await evaluate(boxesInfo);
  const hs = [...new Set((boxes0 ?? []).map((b) => b.h))];
  check(
    (boxes0 ?? []).length >= 3 && hs.length === 1,
    `所有编辑框初始高度一致（${(boxes0 ?? []).length} 个框，出现的高度值 ${JSON.stringify(hs)}）`,
  );
  const base = hs[0];
  const otherBefore = (boxes0 ?? [])[2]?.h;

  // 在第 0 个框里敲 6 次回车 → 应长高
  await evaluate(typeNewlines(0, 1));
  for (let i = 0; i < 6; i += 1) {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await send('Input.dispatchKeyEvent', { type: 'char', text: '\r', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await sleep(120);
  }
  await sleep(500);
  const boxes1 = await evaluate(boxesInfo);
  const h0after = (boxes1 ?? [])[0]?.h;
  check(h0after > base, `第 1 个框长高了：${base} → ${h0after}（回车换行自动拉伸）`);
  check((boxes1 ?? [])[2]?.h === otherBefore, `其它框没被带着变（第 3 个仍是 ${otherBefore}）`);

  // 再敲 15 次回车 → 应该封顶在 9 行
  for (let i = 0; i < 15; i += 1) {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await send('Input.dispatchKeyEvent', { type: 'char', text: '\r', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await sleep(60);
  }
  await sleep(600);
  const boxes2 = await evaluate(boxesInfo);
  const capped = (boxes2 ?? [])[0]?.h;
  // 9 行 + 边框：13px * 1.4 * 9 ≈ 164，加 padding/边框约 172~180
  check(capped <= 200, `★ 封顶后高度 ${capped}px ≤ 200px（9 行；不再无限长高）`);
  check(capped > h0after - 1, `封顶高度不小于 6 行时的高度（${capped} ≥ ${h0after}）`);

  /* ================= ④ 颜色：外框 == 编辑器 ================= */
  console.log('\n【④ 编辑区上下同色（外框底色 == CodeMirror 编辑器底色）】');
  const boxes3 = await evaluate(boxesInfo);
  const mismatched = (boxes3 ?? []).filter((b) => b.edBg && b.bg !== b.edBg);
  check(
    (boxes3 ?? []).length > 0 && mismatched.length === 0,
    `每一个框的外层底色与编辑器底色相同（实得不一致 ${mismatched.length} 个：${JSON.stringify(mismatched.slice(0, 2))}）`,
  );
  console.log(`     实测底色：外框 ${boxes3?.[0]?.bg} / 编辑器 ${boxes3?.[0]?.edBg}`);
} catch (e) {
  fail++;
  console.log('  ❌ 探针异常：', e.message);
} finally {
  console.log(`\n===== ${pass} 通过 / ${fail} 失败 =====`);
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
  process.exit(fail ? 1 : 0);
}
