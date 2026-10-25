/**
 * `#629` **单次 eval 成本归因**（受控微基准，避开网络与 wall-time 噪声）。
 *
 * 动机：真链路对标探针在同一配置下波动 3.7~6.7ms/章，已无法判别差异。
 * 这里只做「同一个池 + 同一段 code + 同一个 56KB lib」的纯求值循环（无 HTTP），
 * 每组跑 REPEAT 次取**最小值**（最小值最接近「无外部负载时的真实成本」）。
 *
 * 用法：
 *   npx tsx tmp/probe-eval-cost-629.mts
 *   YUEDU_JS_LIBBIND=minimal npx tsx tmp/probe-eval-cost-629.mts
 *   YUEDU_JS_LIBSCOPE_CACHE=0 npx tsx tmp/probe-eval-cost-629.mts
 *   YUEDU_JS_VM=0 npx tsx tmp/probe-eval-cost-629.mts
 *   PROBE_NO_LIB=1 npx tsx tmp/probe-eval-cost-629.mts   // 对照：不带 lib
 */
import fs from 'node:fs';

import { createWorkerSandboxPool } from '../packages/core/src/index';

const N = Number(process.env['PROBE_N'] ?? 600);
const REPEAT = Number(process.env['PROBE_REPEAT'] ?? 3);
const CONC = 4;

const src = JSON.parse(
  fs.readFileSync('data/sources/book-482/https___api-bc.wtzw.com_____API.json', 'utf8'),
) as Record<string, unknown>;
const jsLib = String(src['jsLib'] ?? '');
const useLib = process.env['PROBE_NO_LIB'] !== '1' ? jsLib : '';

/** 最小 bindings：java 桥由 worker 内置注入，这里不能覆盖（覆盖会让 base64Encode 消失） */
const BINDINGS: Record<string, unknown> = { cid0: 'x' };

/**
 * 「真链路规模」bindings 档（PROBE_BIG_SRC=1）：模拟目录求值时每章携带的整份章节表。
 * 七猫 tocUrl 返回 1612 项 ⇒ src = 该数组。用于验证「bindings 体积 ⇒ eval 延迟」关系。
 */
const bigSrc = Array.from({ length: 1612 }, (_, i) => ({
  id: 17059185630001 + i,
  content_md5: '225e6b3ab7af5a83d0814a34e5055ef4',
  chapter_name: `第${i + 1}章 占位标题`,
  word_count: 3149,
  is_vip: 0,
  update_time: '2026-10-01 10:00:00',
}));
const BIG_BINDINGS: Record<string, unknown> = {
  cid0: 'x',
  $: bigSrc[0],
  result: bigSrc,
  src: bigSrc,
  baseUrl: 'https://api-ks.wtzw.com/api/v1/chapter/chapter-list',
  __yueduBookFields: { id: 1784832, name: 'x', author: 'y' },
  __yueduChapterFields: {},
  __yueduRssFields: {},
  title: '第一章论坛里的故事。',
  key: '',
  page: undefined,
};
const BIND = process.env['PROBE_BIG_SRC'] === '1' ? BIG_BINDINGS : BINDINGS;

/** 与七猫 chapterUrl 规则同形的脚本（含 java.base64Encode 调用） */
const CODE = `var cid='{{cid}}';var cmd5='225e6b3ab7af5a83d0814a34e5055ef4';'data:;base64,'+java.base64Encode(cid+'/'+cmd5)+',{"type":"qm"}';`;

async function once(): Promise<number> {
  const pool = createWorkerSandboxPool({ size: CONC, defaultTimeoutMs: 20_000 });
  // 预热：把 lib 编译、worker 启动等一次性成本挪出计量
  await pool.eval({ code: '1', lib: useLib, bindings: BIND });
  const t0 = performance.now();
  let cursor = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const i = cursor++;
      if (i >= N) return;
      await pool.eval({
        code: CODE.replace('{{cid}}', String(17059185630001 + i)),
        lib: useLib,
        bindings: BIND,
      });
    }
  };
  await Promise.all(Array.from({ length: CONC }, worker));
  const ms = performance.now() - t0;
  await pool.dispose?.();
  return ms / N;
}

const rss = () => Math.round(process.memoryUsage().rss / 1024 / 1024);
const rssStart = rss();
const runs: number[] = [];
for (let r = 0; r < REPEAT; r++) {
  runs.push(await once());
  console.log(`  round${r + 1}: ${runs[runs.length - 1]!.toFixed(3)}ms/次  heapMB=${Math.round(process.memoryUsage().heapUsed / 1024 / 1024)} rssMB=${rss()}`);
}
console.log(`  rss 起点=${rssStart}MB 终点=${rss()}MB Δ=${rss() - rssStart}MB  N=${N} REPEAT=${REPEAT} 总 eval=${N * REPEAT}`);
const best = Math.min(...runs);
const env = [
  process.env['YUEDU_JS_LIBBIND'] ? `LIBBIND=${process.env['YUEDU_JS_LIBBIND']}` : '',
  process.env['YUEDU_JS_LIBSCOPE_CACHE'] ? `LIBSCOPE_CACHE=${process.env['YUEDU_JS_LIBSCOPE_CACHE']}` : '',
  process.env['YUEDU_JS_VM'] ? `VM=${process.env['YUEDU_JS_VM']}` : '',
  process.env['PROBE_NO_LIB'] ? 'NO_LIB=1' : '',
]
  .filter(Boolean)
  .join(' ');

console.log(
  `lib=${useLib.length}B conc=${CONC} N=${N} ${env || '(默认)'} => best ${best.toFixed(3)}ms/次  ` +
    `runs=[${runs.map((r) => r.toFixed(2)).join(', ')}]`,
);
process.exit(0);
