/**
 * `#554` 复现探针（一次性，不入库）——量化「killSession 后立刻用同一 profile 重开」的竞争：
 * ① 每轮 acquire → release → 立刻再 acquire，量第二次的耗时/成败；
 * ② 每轮后报：DevToolsActivePort 是否残留、当前 chrome 进程数；
 * ③ 变异轮：release 后先睡 1.5s 再重开，验证「等一会就好」是否成立。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquire, release, setBrowserProfileRoot } from '../apps/server/src/browser-session';
import { findFullChromium } from '../packages/core/src/net/render';

const exe = findFullChromium();
if (!exe) {
  console.log('NO_FULL_CHROMIUM');
  process.exit(0);
}
console.log('exe:', exe);

function chromeProcs(): number {
  const r = spawnSync('tasklist', ['/FI', 'IMAGENAME eq chrome.exe', '/NH'], { encoding: 'utf8' });
  return (r.stdout ?? '').split('\n').filter((l) => l.includes('chrome.exe')).length;
}

const root = mkdtempSync(join(tmpdir(), 'probe-554-'));
setBrowserProfileRoot(root);
const key = 'probe-554';

for (let round = 1; round <= 6; round++) {
  const delay = round % 2 === 0 ? 1500 : 0; // 偶数轮先睡 1.5s
  const t1 = Date.now();
  await acquire(key, { exe, headless: true });
  const t2 = Date.now();
  await release(key, { keepProfile: true });
  const t3 = Date.now();
  if (delay) await new Promise((r) => setTimeout(r, delay));
  const stalePort = existsSync(join(root, key, 'DevToolsActivePort'));
  const procs = chromeProcs();
  try {
    const b = await acquire(key, { exe, headless: true });
    const t4 = Date.now();
    console.log(
      `round ${round} delay=${delay}ms: #1=${t2 - t1}ms release=${t3 - t2}ms #2=${t4 - t3}ms ok reused=${b.reused} stalePort=${stalePort} chromeProcs@release=${procs}`,
    );
    await release(key, { keepProfile: true });
  } catch (e) {
    const t4 = Date.now();
    console.log(
      `round ${round} delay=${delay}ms: #1=${t2 - t1}ms release=${t3 - t2}ms #2=FAILED after ${t4 - t3}ms: ${(e as Error).message} stalePort=${stalePort} chromeProcs@release=${procs}`,
    );
  }
}
console.log('DONE');
