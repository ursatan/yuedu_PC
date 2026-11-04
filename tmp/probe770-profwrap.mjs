import fs from 'node:fs';
import path from 'node:path';
import inspector from 'node:inspector';

const outDir = process.env.PROF_OUT || 'tmp/prof770';
const session = new inspector.Session();
session.connect();
let started = false;
const post = (m, p) => new Promise((res, rej) => session.post(m, p ?? {}, (e, r) => (e ? rej(e) : res(r))));
await post('Profiler.enable');
await post('Profiler.setSamplingInterval', { interval: 500 });
await post('Profiler.start');
started = true;

const stopAndExit = async () => {
  // server-bundle 自己也有 SIGINT 钩子（flushSync + process.exit）—— 先摘掉，否则我们在写盘前就被 exit
  process.removeAllListeners('SIGINT');
  process.removeAllListeners('SIGTERM');
  if (!started) process.exit(0);
  started = false;
  try {
    const { profile } = await post('Profiler.stop');
    fs.mkdirSync(outDir, { recursive: true });
    const f = path.join(outDir, 'one.cpuprofile');
    fs.writeFileSync(f, JSON.stringify(profile));
    console.log(`[prof] wrote ${f} nodes=${profile.nodes.length}`);
  } catch (e) {
    console.error('[prof] stop failed', e);
  }
  process.exit(0);
};
process.on('SIGINT', stopAndExit);
process.on('SIGTERM', stopAndExit);
// Windows 上父进程的 child.kill('SIGINT') 实际是 TerminateProcess（信号不会送达）⇒ 用定时自停兜底
const stopAfter = Number(process.env.PROF_STOP_AFTER_MS ?? '20000');
setTimeout(() => { void stopAndExit(); }, stopAfter).unref?.();
await import('file:///f:/yuedu_PC/apps/desktop/server-bundle.mjs');
