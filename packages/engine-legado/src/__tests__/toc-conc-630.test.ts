/**
 * `#630` 目录并发「按路由选档」的回归锁（纯函数，无网络）。
 *
 * 为什么单独立测：这个决策有**四条安全规则**，任何一条写错都会造成真实事故：
 *  ① 显式 `YUEDU_TOC_CONC` 没生效 ⇒ 用户调优/回退通道失效；
 *  ② 短目录也去探测 ⇒ 每本书多一次无意义求值；
 *  ③ 拿不到路由统计却按 worker 放开并发 ⇒ L1 源重现 `#480-a` stall 34s；
 *  ④ 硬顶没兜住 ⇒ 收益递减区间的调度开销被打开。
 * 实测依据见 `model/toc-concurrency.ts` 头注释与 `tmp/probe-toc-conc-630.mts`。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  TOC_ADAPT_MIN_CHAPTERS,
  TOC_CONC_HARD_MAX,
  TOC_CONC_L1,
  TOC_CONC_WORKER_DEFAULT,
  parseExplicitConc,
  parseMaxWorkerConc,
  resolveTocConc,
} from '../model/toc-concurrency';

test('#630 显式 YUEDU_TOC_CONC 完全禁用自适应（哪怕探测结果是 worker 路）', () => {
  const d = resolveTocConc({ explicit: 8, chapters: 1612, probe: { l1: 0, worker: 3 } });
  assert.equal(d.route, 'explicit');
  assert.equal(d.conc, 8);
  // 小数 / 负数防御
  assert.equal(resolveTocConc({ explicit: 2.9, chapters: 1612 }).conc, 2);
  assert.equal(resolveTocConc({ explicit: -5, chapters: 1612, probe: { l1: 1, worker: 0 } }).route, 'l1');
});

test('#630 解析 YUEDU_TOC_CONC：空 / 0 / 非数 ⇒ 自适应（undefined）', () => {
  assert.equal(parseExplicitConc(undefined), undefined);
  assert.equal(parseExplicitConc(''), undefined);
  assert.equal(parseExplicitConc('   '), undefined);
  assert.equal(parseExplicitConc('0'), undefined);
  assert.equal(parseExplicitConc('abc'), undefined);
  assert.equal(parseExplicitConc('16'), 16);
});

test('#630 短目录不探测，用保守值 4', () => {
  const d = resolveTocConc({ chapters: TOC_ADAPT_MIN_CHAPTERS - 1, probe: { l1: 0, worker: 5 } });
  assert.equal(d.route, 'short');
  assert.equal(d.conc, TOC_CONC_L1);
});

test('#630 worker 路由（worker 涨、L1 没涨）⇒ 上限档 16', () => {
  const d = resolveTocConc({ chapters: 1612, probe: { l1: 0, worker: 6 } });
  assert.equal(d.route, 'worker');
  assert.equal(d.conc, TOC_CONC_WORKER_DEFAULT);
});

test('#630 L1 路由（L1 涨）⇒ 保持 4，绝不放宽', () => {
  const d = resolveTocConc({ chapters: 1612, probe: { l1: 6, worker: 0 } });
  assert.equal(d.route, 'l1');
  assert.equal(d.conc, TOC_CONC_L1);
  // 混合（既走了 worker 也走了 L1）⇒ 视为 L1，最保守
  assert.equal(resolveTocConc({ chapters: 1612, probe: { l1: 1, worker: 5 } }).conc, TOC_CONC_L1);
});

test('#630 拿不到统计 / 探测章无 JS 求值 ⇒ 4（判定不了就最保守）', () => {
  assert.equal(resolveTocConc({ chapters: 1612 }).route, 'unknown');
  assert.equal(resolveTocConc({ chapters: 1612 }).conc, TOC_CONC_L1);
  const none = resolveTocConc({ chapters: 1612, probe: { l1: 0, worker: 0 } });
  assert.equal(none.route, 'unknown');
  assert.equal(none.conc, TOC_CONC_L1);
});

test('#630 YUEDU_TOC_CONC_MAX 覆盖 worker 档，并 clamp 到 1~64', () => {
  assert.equal(resolveTocConc({ chapters: 1612, probe: { l1: 0, worker: 1 }, maxWorkerConc: '8' }).conc, 8);
  assert.equal(resolveTocConc({ chapters: 1612, probe: { l1: 0, worker: 1 }, maxWorkerConc: '999' }).conc, TOC_CONC_HARD_MAX);
  assert.equal(resolveTocConc({ chapters: 1612, probe: { l1: 0, worker: 1 }, maxWorkerConc: '0' }).conc, TOC_CONC_WORKER_DEFAULT);
  assert.equal(parseMaxWorkerConc('abc'), TOC_CONC_WORKER_DEFAULT);
  assert.equal(parseMaxWorkerConc(undefined), TOC_CONC_WORKER_DEFAULT);
  assert.equal(parseMaxWorkerConc('2.7'), 2);
});
