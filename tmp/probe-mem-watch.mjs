/**
 * 内存 / 已跑源数 **对齐采样器**（2026-09-23）。
 *
 * 目的：判断服务端内存增长是「线性泄漏」（每源固定涨 N MB）还是「平台期」（缓存到顶就不涨）。
 * 做法：每 25s 读一次 `/api/diag` 的 `mem`，同时读出基线日志里**最后完成的源序号**，
 *       这样每一行都是「跑到第几个源时，堆用了多少」——直接能算 MB/源。
 *
 * 用法：基线与本采样器同一次调用内启动（见 tmp/run-*.sh 的说明）。
 */
import { readFileSync, existsSync } from 'node:fs';

const BASE = 'http://127.0.0.1:3000';
const LOG = 'tmp/baseline-probe.log';
const DONE_FILE = 'data/baseline/probe-mem-0923.json';
const LIMIT = 150;

function lastDone() {
  try {
    const lines = readFileSync(LOG, 'utf8').split('\n').filter((l) => /^\[\s*\d+\//.test(l));
    if (!lines.length) return `0/${LIMIT}`;
    const l = lines[lines.length - 1];
    return l.slice(1, l.indexOf(']')).trim();
  } catch {
    return `0/${LIMIT}`;
  }
}

console.log(' elapsed | sources    | heapUsed | heapTotal | limit | external |  rss   | uptime');
console.log('---------+------------+----------+-----------+-------+----------+--------+-------');
const t0 = Date.now();
let doneSeen = 0;
for (let i = 0; i < 40; i++) {
  const el = Math.round((Date.now() - t0) / 1000);
  try {
    const d = await (await fetch(`${BASE}/api/diag`)).json();
    const m = d.mem ?? {};
    console.log(
      `${String(el).padStart(7)}s | ${lastDone().padStart(10)} | ${String(m.heapUsedMB).padStart(6)}MB | ` +
        `${String(m.heapTotalMB).padStart(7)}MB | ${String(m.heapLimitMB).padStart(4)}M | ` +
        `${String(m.externalMB).padStart(6)}MB | ${String(m.rssMB).padStart(5)}MB | ${m.uptimeSec}s`,
    );
  } catch (e) {
    console.log(`${String(el).padStart(7)}s | ${lastDone().padStart(10)} | DIAG_FAIL ${String(e.message).slice(0, 50)}`);
  }
  if (existsSync(DONE_FILE)) {
    doneSeen++;
    if (doneSeen >= 3) {
      console.log('（基线已写出结果文件，采样结束）');
      break;
    }
  }
  await new Promise((r) => setTimeout(r, 25000));
}
