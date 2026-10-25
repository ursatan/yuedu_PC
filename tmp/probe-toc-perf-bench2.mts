/**
 * 定位「真实目录求值 9.8ms/章」vs「微基准 1.17ms/次」的差异来源。
 *
 * 变量两组：
 *   ① bindings 体积（真实 book 快照 ~15KB vs 两个短字符串）
 *   ② 并发度（1 / 4 / 8 / 16）
 */
import fs from 'node:fs';

import { createWorkerSandboxPool } from '../packages/core/src/index';

const N = 800;
const src = JSON.parse(
  fs.readFileSync('data/sources/book-482/https___api-bc.wtzw.com_____API.json', 'utf8'),
) as Record<string, unknown>;
const jsLib = String(src['jsLib'] ?? '');

const CH_URL = `'data:;base64,'+java.base64Encode(cid+'/'+cmd5)+',{"type":"qm"}';`;
// 模拟七猫 bookData 规模：v5 详情 15.9KB，解析后含 sections
const bigBook: Record<string, unknown> = {};
for (let i = 0; i < 120; i++) bigBook[`f${i}`] = `value-${i}-`.repeat(10);
bigBook['sections'] = Array.from({ length: 20 }, (_, i) => ({ title: `s${i}`, books: Array.from({ length: 10 }, (_, j) => ({ id: j, title: `b${j}` })) }));
const bigJson = JSON.stringify(bigBook).length;

async function bench(label: string, conc: number, bindings: Record<string, unknown>) {
  const pool = createWorkerSandboxPool({ size: 4, defaultTimeoutMs: 10_000 });
  const t0 = performance.now();
  let cursor = 0;
  const w = async () => {
    for (;;) {
      const i = cursor++;
      if (i >= N) return;
      await pool.eval({
        code: CH_URL,
        lib: jsLib,
        bindings: { cid: String(17059185630001 + i), cmd5: '225e6b3ab7af5a83d0814a34e5055ef4', ...bindings },
      });
    }
  };
  await Promise.all(Array.from({ length: conc }, w));
  const ms = performance.now() - t0;
  await pool.dispose?.();
  console.log(`${label}: ${ms.toFixed(0)}ms / ${N} = ${(ms / N).toFixed(2)}ms/次 (conc=${conc})`);
}

console.log(`=== bookData 模拟体积 ${(bigJson / 1024).toFixed(1)}KB ===`);
for (const conc of [1, 4, 8, 16]) await bench(`小 bindings`, conc, {});
for (const conc of [1, 4, 8, 16]) await bench(`大 bindings(${(bigJson / 1024).toFixed(0)}KB)`, conc, { __yueduBookFields: bigBook });
process.exit(0);
