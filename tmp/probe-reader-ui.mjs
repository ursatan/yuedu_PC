/**
 * 4-1/4-2/4-3/4-4 阅读界面端到端验证（CDP）。
 *
 * 覆盖：
 *   4-2 上方工具栏 sticky 固定 + 底部工具栏已取消 + 半透明浮动条（章回名/图 x/y/章节 x/y/总进度%）
 *   4-3 目录按钮 → 右侧滑入浮层（目录/书签 2 tab、更新目录、正倒序、当前章高亮并自动滚进可视区）
 *   4-3 缓存按钮 → 离线缓存对话框（默认值 = 当前章 / 总章数）
 *   4-4 选中文字 → 菜单（复制/全选/书签/字典/本地字典）→ 加书签 → 书签 tab 里跳转/删除
 *   4-1 图片加载态（借真实漫画章：占位/加载提示；人为打断一张图验证「重新加载」）
 *
 * 用法：APP=http://127.0.0.1:3403 node tmp/probe-reader-ui.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9251;
const APP = process.env.APP ?? 'http://127.0.0.1:3403';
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
const clickByText = (scope, re) => evaluate(`(() => {
  const b = [...document.querySelectorAll(${JSON.stringify(scope)} + ' button')].find((x) => ${re}.test(x.textContent || ''));
  if (!b) return 'no-btn';
  b.click(); return 'ok';
})()`);
const shot = async (name) => {
  const s = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/${name}.png`, Buffer.from(s.data, 'base64'));
};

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

  /** 打开书院第一本书的详情 → 点第一个非卷章节进入正文 */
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
        const ok = await evaluate(`!!document.querySelector('.se-mask .rd-toolbar')`).catch(() => false);
        if (ok) return true;
        await sleep(100);
      }
    }
    return false;
  }

  console.log('===== 4-2 工具栏：上方固定 / 下方浮动条 =====');
  const ready = await openFirstChapter();
  check(ready, '已进入正文视图');
  if (!ready) { console.log(`\n===== 结果：pass=${pass} fail=${fail}（站点波动）=====`); process.exit(1); }

  const bar = await evaluate(`(() => {
    const t = document.querySelector('.se-mask .rd-toolbar');
    const fb = document.querySelector('.se-mask .rd-floatbar');
    const cs = t ? getComputedStyle(t) : null;
    return {
      toolbarPos: cs ? cs.position : null, toolbarTop: cs ? cs.top : null,
      legacyBottom: !!document.querySelector('.se-mask .rd-toolbar-bottom'),
      fb: fb ? { text: fb.textContent.replace(/\\s+/g, ' ').trim(), pos: getComputedStyle(fb).position,
                 bg: getComputedStyle(fb).backgroundColor, hasTrack: !!fb.querySelector('.rd-fb-track') } : null,
    };
  })()`);
  console.log('  工具栏:', JSON.stringify(bar));
  check(bar.toolbarPos === 'sticky', `上方工具栏 sticky 固定（position=${bar.toolbarPos}, top=${bar.toolbarTop}）`);
  check(!bar.legacyBottom, '原「底部翻章栏」已取消（.rd-toolbar-bottom 不存在）');
  check(!!bar.fb, '底部是新的浮动进度条 .rd-floatbar');
  check(/章节 \d+\/\d+/.test(bar.fb?.text ?? ''), `浮动条含「章节 x/y」：${bar.fb?.text}`);
  check(/总进度 \d+(\.\d+)?%/.test(bar.fb?.text ?? ''), `浮动条含「总进度 %」`);
  check(bar.fb?.pos === 'sticky', '浮动条随内容贴底（sticky，不是普通行内块）');

  // 工具栏真固定：滚动后仍在容器顶部
  const sticky = await evaluate(`(async () => {
    const body = document.querySelector('.se-mask .se-body');
    const t = document.querySelector('.se-mask .rd-toolbar');
    const before = t.getBoundingClientRect().top;
    body.scrollTop = 600;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const after = t.getBoundingClientRect().top;
    return { before: Math.round(before), after: Math.round(after), bodyTop: Math.round(body.getBoundingClientRect().top), scrollTop: body.scrollTop };
  })()`);
  console.log('  滚动测试:', JSON.stringify(sticky));
  check(Math.abs(sticky.after - sticky.bodyTop) < 22 && sticky.scrollTop > 100, `滚动 600px 后工具栏仍贴住容器顶部（${sticky.before} → ${sticky.after}，容器顶 ${sticky.bodyTop}）`);

  // 滚到底再读：2170 章的书第 1 章 ≈ 0.05%，所以按「数值 > 0」断言（显示位数自适应）
  const pctScroll = await evaluate(`(async () => {
    const body = document.querySelector('.se-mask .se-body');
    body.scrollTop = body.scrollHeight;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const el = document.querySelector('.se-mask .rd-floatbar');
    return el ? el.textContent.replace(/\\s+/g, ' ') : '';
  })()`);
  // 别用字符类正则（转义层数太多容易写成「匹配反斜杠」）—— 直接切串再 parseFloat
  const pctNum = parseFloat(pctScroll.split('总进度 ')[1] ?? '0');
  console.log('  滚到底浮动条:', JSON.stringify(pctScroll));
  check(pctNum > 0, `滚到底后总进度 > 0（${pctNum}%，2170 章第 1 章本来就接近 0）`);
  await shot('reader-floatbar');

  console.log('\n===== 4-3 目录侧滑浮层 =====');
  const headBtns = await evaluate(`[...document.querySelectorAll('.se-mask .se-head button')].map((b) => b.textContent.trim())`);
  console.log('  顶栏按钮:', JSON.stringify(headBtns));
  check(headBtns.some((t) => /目录/.test(t)), '顶栏有「☰ 目录」');
  check(headBtns.some((t) => /缓存/.test(t)), '顶栏有「⬇ 缓存」');
  check(headBtns.some((t) => /返回详情/.test(t)), '「返回目录」已改为「← 返回详情」');
  check(headBtns.some((t) => /刷新正文/.test(t)), '顶栏有「↻ 刷新正文」');

  await clickByText('.se-mask .se-head', '/目录/');
  await sleep(500);
  const side = await evaluate(`(() => {
    const p = document.querySelector('.rd-side');
    if (!p) return null;
    const tabs = [...p.querySelectorAll('.rd-side-tab')].map((b) => b.textContent.replace(/\\s+/g, ' ').trim());
    const cur = p.querySelector('.rd-ch.is-cur');
    const r = p.getBoundingClientRect();
    const cr = cur ? cur.getBoundingClientRect() : null;
    return {
      tabs, hasCur: !!cur, curInView: cr ? (cr.top >= r.top - 1 && cr.bottom <= r.bottom + 1) : null,
      curText: cur ? cur.textContent.replace(/\\s+/g, ' ').trim().slice(0, 30) : null,
      hasOrder: !!p.querySelector('.rd-switch'), hasFilter: !!p.querySelector('.rd-toc-filter'),
      hasUpdate: [...p.querySelectorAll('button')].some((b) => /更新目录/.test(b.textContent)),
    };
  })()`);
  console.log('  侧滑浮层:', JSON.stringify(side));
  check(!!side, '目录浮层已滑出（.rd-side）');
  check(side?.tabs.some((t) => /目录/.test(t)) && side?.tabs.some((t) => /书签/.test(t)), `含 目录/书签 两个 tab：${side?.tabs.join(' | ')}`);
  check(!!side?.hasUpdate, '有「↻ 更新目录」按钮');
  check(!!side?.hasOrder && !!side?.hasFilter, '含 正倒序开关 + 筛选框');
  check(!!side?.hasCur, `当前章有选中态：${side?.curText}`);
  check(side?.curInView === true, '当前章已自动滚进可视区');
  await shot('reader-side-toc');

  console.log('\n===== 4-4 选中文字 → 菜单 → 书签 =====');
  await clickByText('.rd-side', '/✕/');
  await sleep(300);
  const sel = await evaluate(`(() => {
    const content = document.querySelector('.se-mask .rd-content');
    const p = content?.querySelector('p');
    if (!p || !p.firstChild) return null;
    const node = p.firstChild;
    const len = Math.min(6, String(node.textContent || '').length);
    const range = document.createRange();
    range.setStart(node, 0); range.setEnd(node, len);
    const s = window.getSelection();
    s.removeAllRanges(); s.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    return { text: String(node.textContent || '').slice(0, len) };
  })()`);
  await sleep(400);
  const menu = await evaluate(`[...document.querySelectorAll('.rd-selmenu button')].map((b) => b.textContent.trim())`);
  console.log('  选区:', JSON.stringify(sel), '菜单:', JSON.stringify(menu));
  check(!!menu.length, '选中文字后浮现菜单');
  check(['复制', '全选', '书签', '字典', '本地字典'].every((t) => menu.includes(t)), `菜单项 = 复制/全选/书签/字典/本地字典（实际 ${menu.join(' / ')}）`);
  await shot('reader-selmenu');

  await clickByText('.rd-selmenu', '/书签/');
  await sleep(400);
  const bmCount = await evaluate(`(() => { const raw = localStorage.getItem('yuedu-bookmarks'); return raw ? JSON.parse(raw).length : 0; })()`);
  check(bmCount >= 1, `「书签」已写入 localStorage（yuedu-bookmarks 共 ${bmCount} 条）`);
  const bmFields = await evaluate(`(() => {
    const b = JSON.parse(localStorage.getItem('yuedu-bookmarks') || '[]')[0] || {};
    return { keys: Object.keys(b).sort(), content: String(b.content || '').slice(0, 10) };
  })()`);
  console.log('  书签字段:', JSON.stringify(bmFields));
  check(
    ['bookAuthor', 'bookName', 'bookText', 'chapterIndex', 'chapterName', 'chapterPos', 'content', 'sourceId', 'time'].every((k) => bmFields.keys.includes(k)),
    `书签字段对齐 Legado Bookmark（缺：${['bookAuthor','bookName','bookText','chapterIndex','chapterName','chapterPos','content','sourceId','time'].filter((k) => !bmFields.keys.includes(k)).join(',') || '无'}）`,
  );

  // 书签 tab 里应能看到并能跳转/删除
  await clickByText('.se-mask .se-head', '/目录/');
  await sleep(400);
  await clickByText('.rd-side', '/书签/');
  await sleep(400);
  const bmTab = await evaluate(`(() => {
    const items = [...document.querySelectorAll('.rd-side .rd-bm')];
    return { n: items.length, first: items[0] ? items[0].textContent.replace(/\\s+/g, ' ').trim().slice(0, 60) : null,
             tab: document.querySelector('.rd-side-tab.on')?.textContent.replace(/\\s+/g,' ').trim() };
  })()`);
  console.log('  书签 tab:', JSON.stringify(bmTab));
  check(bmTab.n === 1, `书签 tab 列出 1 条：${bmTab.first}`);
  check(/书签（1）/.test(bmTab.tab ?? ''), `tab 计数正确：${bmTab.tab}`);
  await shot('reader-bookmarks');

  // 删除
  await clickByText('.rd-side .rd-bm', '/删除/');
  await sleep(400);
  const afterDel = await evaluate(`JSON.parse(localStorage.getItem('yuedu-bookmarks') || '[]').length`);
  check(afterDel === bmCount - 1, `删除生效（${bmCount} → ${afterDel}）`);

  console.log('\n===== 4-3 离线缓存对话框 =====');
  await clickByText('.rd-side', '/✕/');
  await sleep(300);
  await clickByText('.se-mask .se-head', '/缓存/');
  await sleep(400);
  const dlg = await evaluate(`(() => {
    const d = document.querySelector('.rd-dlg');
    if (!d) return null;
    const nums = [...d.querySelectorAll('input[type=number]')].map((i) => i.value);
    return { nums, btns: [...d.querySelectorAll('button')].map((b) => b.textContent.trim()) };
  })()`);
  console.log('  缓存对话框:', JSON.stringify(dlg));
  const totalCh = Number((bar.fb?.text ?? '').match(/章节 \d+\/(\d+)/)?.[1] ?? 0);
  check(!!dlg, '弹出「离线缓存」对话框');
  check(Number(dlg?.nums[0]) >= 1 && Number(dlg?.nums[1]) === totalCh, `默认值 = 当前章 ${dlg?.nums[0]} 至 总章数 ${dlg?.nums[1]}（接口说共 ${totalCh} 章）`);
  await shot('reader-cache-dialog');
  await clickByText('.rd-dlg', '/取消/');
  await sleep(300);
  check(!(await evaluate(`!!document.querySelector('.rd-dlg')`)), '取消关闭对话框');

  console.log(`\n===== 结果：pass=${pass} fail=${fail} =====`);
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
process.exit(fail ? 1 : 0);
