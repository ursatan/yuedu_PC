/**
 * 性能基线：**无限滚动**（只读，不改生产代码）。
 *
 * 跑法：`pnpm --filter @yuedu/web exec tsx tests/perf/infinite-scroll.ts [输出JSON路径]`
 *
 * 无限滚动在 `.se-body` 的 `scroll` 回调里每个动画帧判一次「该不该加载上一章 / 下一章」——
 * 判定本体是纯函数 `infTriggerOf`（`composables/useReaderInfinite`），DOM 只是把结果落地。
 * 因此这里能稳定采样的是：
 *  ① 单次触发判定的耗时（**批量折算成 µs/次**：单次低于计时器分辨率，直接 measure 会得到 0）；
 *  ② 一串真实滚动轨迹（下到底 + 回到顶各 400 帧）里的判定次数与加载决策次数；
 *  ③ 明确记录「重建页表 / DOM 节点增量 / rAF 帧数」为何不可观测。
 */
import { baseSnapshot, measure, printTable, UNOBSERVABLE, writeSnapshot, cvVerdict } from './_harness';

const { infTriggerOf } = await import('../../src/composables/useReaderInfinite');

const snap = baseSnapshot('infinite-scroll', '滚动触发判定（infTriggerOf）');

const clientHeight = 800;
/** 内容高 = 可滚 6000 + 一屏 + 余量 ⇒ 滚到底时「提前一屏」判据真的会命中 */
const scrollHeight = 6000 + clientHeight + 600;
const MAX_TOP = scrollHeight - clientHeight;

interface Frame { scrollTop: number; scrollHeight: number; clientHeight: number; hasPrev: boolean; hasNext: boolean; armedUp: boolean }

/** 一帧：0..399 下到底，400..799 回到顶（与真实「往下读、再往回翻」同一形状） */
function frameAt(i: number, armedUp: boolean): Frame {
  const phase = i % 800;
  const top = phase < 400 ? Math.round((phase / 399) * MAX_TOP) : Math.round((1 - (phase - 400) / 399) * MAX_TOP);
  // `hasPrev/hasNext` 是「已经拼过上一/下一章」——真实轨迹里由加载结果决定，这里由调用方回填
  return { scrollTop: Math.max(0, top), scrollHeight, clientHeight, hasPrev: false, hasNext: false, armedUp };
}

// ① 单次判定耗时：一次跑 10 万帧再折算（单次 ~ns 级，逐次计时会被分辨率吃掉）
const BATCH = 100_000;
const batchStats = measure(() => {
  for (let i = 0; i < BATCH; i += 1) infTriggerOf(frameAt(i, true) as never);
}, 5, 1);
snap.stats['triggerBatch100k'] = batchStats;
const perOpUs = Math.round((batchStats.meanMs / BATCH) * 1000 * 1000) / 1000;
snap.metrics['singleOpUs'] = perOpUs;
snap.metrics['opsPerSec'] = Math.round(1000 / (batchStats.meanMs / BATCH));
snap.judgement['singleOpUs'] = cvVerdict(batchStats);

// ② 一串真实轨迹：判了多少次、决定加载了几次
//    `hasPrev/hasNext` 是「已经拼过相邻章」⇒ 加载后置真；离开边缘区后复位（相当于交接完继续往下读）
{
  let loadPrev = 0;
  let loadNext = 0;
  let hasPrev = false;
  let hasNext = false;
  let armed = false;
  for (let i = 0; i < 800; i += 1) {
    const f = { ...frameAt(i, armed), hasPrev, hasNext };
    const r = infTriggerOf(f as never);
    if (r.loadPrev) { loadPrev += 1; hasPrev = true; }
    if (r.loadNext) { loadNext += 1; hasNext = true; }
    // 离开边缘区（既不在顶部 200px、也不在底部一屏）⇒ 复位「已拼接」标记
    if (f.scrollTop > 200 && f.scrollHeight - f.scrollTop - f.clientHeight > f.clientHeight) {
      hasPrev = false;
      hasNext = false;
    }
    // 真实实现里 armedUp 由「离开顶部」置真、由「回到顶部」复位（见 useReaderInfinite 的 infArmedUp）
    if (f.scrollTop > 200) armed = true;
    else if (f.scrollTop === 0) armed = false;
  }
  snap.metrics['decisions'] = 800;
  snap.metrics['loadPrevDecisions'] = loadPrev;
  snap.metrics['loadNextDecisions'] = loadNext;
  snap.judgement['loadPrevDecisions'] = '确定性（纯状态机，同样轨迹同结果）⇒ 可以当门槛';
}

snap.metrics['pageTableRebuilds'] = 0;
snap.judgement['pageTableRebuilds'] = '该链路不建页表（滚动模式恒 0）⇒ 可以当门槛';
snap.metrics['domNodeDelta'] = UNOBSERVABLE('判定是纯函数，DOM 增量发生在 Vue 模板渲染阶段（Node 无渲染管线）；本轮禁止在 src/ 生产路径加计时器/计数器');
snap.metrics['rafFrames'] = UNOBSERVABLE('真实实现每帧判一次（`onPageScroll` → requestAnimationFrame）；Node 没有 rAF，jsdom 的假几何也画不出「提前一屏」的真实距离');

snap.notes.push('单次判定是常数级（几条比较），成本可忽略 —— 这条链路的性能风险在「前插占位条后的滚动位置恢复」，那要真实排版才能量');
snap.notes.push('800 帧轨迹里的加载决策次数锁定「同一轨迹 ⇒ 同一决策」；改了阈值（200px / 1 屏 / armedUp）会立刻体现在这里');
snap.notes.push('单次耗时用「10 万帧批量 ÷ 次数」折算：逐次 performance.now() 会被计时器分辨率吃掉（上一版就量到 0ms）');

const out = await writeSnapshot(snap, process.argv);
printTable(snap);
console.log(`\nJSON 快照：${out}`);
