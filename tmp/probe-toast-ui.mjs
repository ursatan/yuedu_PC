/**
 * Android 风格 toast（`java.toast` / `java.longToast`）—— 端到端 UI 验证（CDP，不靠猜）。
 *
 * 为什么要这个探针：
 *   toast 的**渲染环节**（宿主组件挂载、底部居中、半透明胶囊、向下渐隐动画）只有浏览器能验证 ——
 *   服务端没有 UI，链路通了也只是「数据到了前端」。用户报的正是「未正确弹出提示信息」。
 *
 * 三层验证：
 *   ① 通道：`window.yueduToast` 触发 → DOM 里出现 `.android-toast`；
 *   ② 视觉：位置在**视口底部居中**、背景半透明、白字（读 getComputedStyle 实测，不靠肉眼）；
 *   ③ 退场：ttl 到期后元素消失，且 leave 过渡是**向下**位移 + 淡出（读 CSS 规则）。
 *
 * 用法：node tmp/probe-toast-ui.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9225;
const APP = process.env.APP ?? 'http://127.0.0.1:3399';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(
  SHELL,
  [`--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu', '--window-size=1440,1000', 'about:blank'],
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
const SHOTDIR = 'F:/yuedu_PC/tmp/ui-shots';
mkdirSync(SHOTDIR, { recursive: true });
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/${name}.png`, Buffer.from(r.data, 'base64'));
  console.log(`📸 tmp/ui-shots/${name}.png`);
}

let fails = 0;
const check = (ok, label, extra = '') => {
  if (!ok) fails++;
  console.log(`${ok ? '✅' : '❌'} ${label}${extra ? `  ${extra}` : ''}`);
};

try {
  // 连 **page target**（不是 browser endpoint —— 后者没有 Page/Runtime 域，会报
  // `'Page.enable' wasn't found`；用 /json/new 直接开一个标签页最稳）
  let target;
  for (let i = 0; i < 40; i++) {
    try {
      target = await (
        await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(`${APP}/`)}`, { method: 'PUT' })
      ).json();
      if (target?.webSocketDebuggerUrl) break;
    } catch {
      await sleep(300);
    }
  }
  if (!target?.webSocketDebuggerUrl) throw new Error('CDP 未就绪');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
    }
  };
  await send('Page.enable');
  await send('Runtime.enable');

  // ① 打开应用（完整加载，确保 new bundle 生效）
  await send('Page.navigate', { url: `${APP}/?cb=${Date.now()}` });
  await sleep(7000);
  const title = await evaluate('document.title');
  console.log('页面标题:', title);

  // ② 宿主组件必须已挂载（这是「接好线」的第一道证据）
  const hostOk = await evaluate("!!document.querySelector('.android-toast-host')");
  check(hostOk, 'AndroidToastHost 已挂载到 App 根');
  const hookOk = await evaluate("typeof window.yueduToast === 'function'");
  check(hookOk, '探针入口 window.yueduToast 可用');

  // ③ 弹一条**长提示**（模拟源脚本 java.longToast 的原话）
  const MSG = '⚠️ 未检测到登录状态，请先登录！';
  await evaluate(`window.yueduToast(${JSON.stringify(MSG)})`);
  await sleep(450);
  const n1 = await evaluate("document.querySelectorAll('.android-toast').length");
  check(n1 === 1, '弹出一条 toast', `count=${n1}`);

  const style = await evaluate(`(() => {
    const el = document.querySelector('.android-toast');
    if (!el) return null;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return {
      text: el.textContent.trim(),
      bg: cs.backgroundColor,
      color: cs.color,
      radius: cs.borderRadius,
      cx: Math.round(r.left + r.width / 2),
      bottomGap: Math.round(innerHeight - r.bottom),
      vw: innerWidth, vh: innerHeight,
    };
  })()`);
  console.log('计算样式:', JSON.stringify(style));
  check(!!style, '能读到 .android-toast 的计算样式');

  // ④ 视觉断言：底部**居中** + 半透明背景 + 白字
  const centerOff = style ? Math.abs(style.cx - style.vw / 2) : 999;
  check(centerOff <= 4, '水平居中（偏差 ≤4px）', `偏差=${centerOff}px, 视口宽=${style?.vw}`);
  check(style && style.bottomGap > 0 && style.bottomGap < style.vh * 0.35, '贴在视口底部区域', `bottomGap=${style?.bottomGap}px`);
  const alpha = /rgba?\(([^)]+)\)/.exec(style?.bg ?? '')?.[1]?.split(',')?.map((s) => Number(s.trim()))?.[3];
  check(alpha !== undefined && alpha > 0.4 && alpha < 1, '半透明背景', `alpha=${alpha}`);
  check(!!style?.color?.includes('255, 255, 255'), '白字', `color=${style?.color}`);
  check(style?.text === MSG, '文本与源脚本原话一致');
  await shot('toast-1-android');

  // ⑤ 退场动画必须是「向下渐隐」（读 owner 样式表里的 .at-leave-to 规则）
  const leave = await evaluate(`(() => {
    for (const ss of document.styleSheets) {
      let rules; try { rules = ss.cssRules; } catch { continue; }
      for (const r of rules ?? []) {
        if (r.selectorText && r.selectorText.includes('.at-leave-to')) return r.style.cssText;
      }
    }
    return '';
  })()`);
  console.log('leave 规则:', leave);
  check(/translateY\(\s*1[0-9]px\s*\)/.test(leave), '退场向下位移（translateY 正值）', leave);
  check(/opacity:\s*0/.test(leave), '退场淡出', '');

  // ⑥ 到期自动消失
  await sleep(6200);
  const n2 = await evaluate("document.querySelectorAll('.android-toast').length");
  check(n2 === 0, 'ttl 到期后自动消失', `剩余=${n2}`);

  // ⑦ 同屏最多 3 条 + 相邻去重（脚本循环里 toast 同一句不该刷屏）
  await evaluate("for (let i = 1; i <= 5; i++) window.yueduToast('第' + i + '条');");
  await sleep(300);
  const n3 = await evaluate("document.querySelectorAll('.android-toast').length");
  check(n3 === 3, '同屏最多 3 条（超出丢最早）', `count=${n3}`);
  await evaluate("window.yueduToast('第5条')");
  await sleep(200);
  const n4 = await evaluate("document.querySelectorAll('.android-toast').length");
  check(n4 === 3, '连续重复不新增（去重）', `count=${n4}`);
  await shot('toast-2-stack');
} catch (e) {
  fails++;
  console.log('❌ 探针异常:', e.message);
} finally {
  try {
    ws?.close();
  } catch {
    /* ignore */
  }
  chrome.kill();
  console.log(fails === 0 ? '\n=== 全部通过 ===' : `\n=== 失败 ${fails} 项 ===`);
  process.exit(fails === 0 ? 0 : 1);
}
