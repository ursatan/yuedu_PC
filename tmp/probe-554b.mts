/**
 * `#554` 诊断探针 2（一次性，不入库）——回答三个问题：
 * ① release 后那 11 个 chrome 进程**多久才死**（0/2/5/10/20s 采样，带命令行确认是我们这个 profile）；
 * ② 立刻重开（60s 宽限）最终能不能拿到端口、多久；
 * ③ 重开失败时，半成品浏览器进程是否还活着（决定重试前是否必须先杀）。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquire, release, setBrowserProfileRoot } from '../apps/server/src/browser-session';
import { findFullChromium } from '../packages/core/src/net/render';

const exe = findFullChromium();
if (!exe) {
  console.log('NO_FULL_CHROMIUM');
  process.exit(0);
}

/** 带命令行列 chrome 进程（PowerShell CIM；wmic 在新 Windows 已 deprecated） */
function chromeDetail(tag: string): void {
  const ps = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | ForEach-Object { $_.ProcessId.ToString() + ' | ' + ($_.CommandLine -replace '.*--user-data-dir=([^\\\" ]+).*','profile=$1') }",
    ],
    { encoding: 'utf8' },
  );
  const lines = (ps.stdout ?? '').split('\n').map((s) => s.trim()).filter(Boolean);
  console.log(`[${tag}] chrome procs=${lines.length}`);
  for (const l of lines.slice(0, 14)) console.log('   ', l);
}

const root = mkdtempSync(join(tmpdir(), 'probe-554b-'));
setBrowserProfileRoot(root);
const key = 'probe-554b';

const t1 = Date.now();
await acquire(key, { exe, headless: true });
console.log(`acquire#1 ok ${Date.now() - t1}ms`);
await release(key, { keepProfile: true });
console.log('released');

for (const wait of [0, 2000, 3000, 5000, 10000]) {
  await new Promise((r) => setTimeout(r, wait));
  chromeDetail(`t+${wait}ms later`);
  console.log(`   stalePort=${existsSync(join(root, key, 'DevToolsActivePort'))}`);
}

// 宽限 60s 重开，看到底多久能拿到端口
const t2 = Date.now();
try {
  const b = await acquire(key, { exe, headless: true });
  console.log(`acquire#2 ok reused=${b.reused} after ${Date.now() - t2}ms`);
  await release(key, { keepProfile: true });
} catch (e) {
  console.log(`acquire#2 FAILED after ${Date.now() - t2}ms: ${(e as Error).message}`);
  chromeDetail('after-fail');
  try {
    const files = readdirSync(join(root, key));
    console.log('profile files:', files.filter((f) => /Singleton|DevTools|Local State|Last/i.test(f)).join(', '));
  } catch {
    /* ignore */
  }
}
console.log('DONE');
