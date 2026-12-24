/**
 * 性能基线：**长章节翻页**（只读，不改生产代码）。
 *
 * 跑法：`pnpm --filter @yuedu/web exec tsx tests/perf/chapter-paging.ts [输出JSON路径]`
 *
 * 这条链路真正的「一次翻页」是「改 curPage → 换切片 → 挂 DOM → 浏览器排版」，其中
 *  · **切页表测量**（`measureChapterPages`）要真实排版引擎（离屏盒 + `getBoundingClientRect`），
 *    Node/jsdom 里 rect 恒 0 ⇒ 量出来的页数没有意义 ⇒ 记为「不可观测」；
 *  · **版式签名判定**（`pagedSignature`：宽高 + 排版量 + 章 id + 全章文本 FNV 指纹）是**纯函数**，
 *    且是每次滚动/重建请求的必经之路（签名没变就跳过重建）⇒ 它是这条链路在 Node 里唯一
 *    可稳定采样的 CPU 成本，也是「重建页表次数」的判定依据。
 *
 * 因此本脚本取三样：
 *  ① 单次签名判定耗时（2000 段 / 约 120 万字的长章节）；
 *  ② 「滚动 200 次、每 20 次改一次字号」这一串请求里**实际会重建页表的次数**（签名变化次数）；
 *  ③ 明确记录「页表测量 / DOM 节点增量 / rAF 帧数」为何不可观测。
 */
import { baseSnapshot, measure, printTable, UNOBSERVABLE, writeSnapshot, cvVerdict } from './_harness';

const { pagedSignature } = await import('../../src/utils/paged-layout');

/** 长章节：2000 段 × 600 字 ≈ 120 万字（比常见网文单章长一个数量级，用来放大签名成本） */
const PARAS = 2000;
const PARA_LEN = 600;
const paragraphs = Array.from({ length: PARAS }, (_, i) => `第${i}段。` + '正文内容'.repeat(Math.ceil(PARA_LEN / 4)).slice(0, PARA_LEN));

const styleVars: Record<string, string> = {
  '--rd-fs': '21px',
  '--rd-lh': 'calc(1em + 12px)',
  '--rd-ls': '0.1em',
  '--rd-ps': '2px',
  '--rd-indent': '2em',
  '--rd-fw': '400',
  '--rd-pt': '6px', '--rd-pr': '16px', '--rd-pb': '6px', '--rd-pl': '16px',
  '--rd-title-fs': 'inherit',
};

const baseInput = {
  chapterKey: 'book-1|chapter-2048',
  paragraphs,
  title: { text: '第 2048 章 长章节压测', mode: 0 } as { text: string; mode: number },
  width: 760,
  height: 1180,
  styleVars,
};

const snap = baseSnapshot('chapter-paging', `版式签名判定（${PARAS} 段 / ${(PARAS * PARA_LEN / 10000).toFixed(0)} 万字）`);

// ① 单次签名判定
const sigStats = measure(() => { pagedSignature(baseInput as never); }, 30);
snap.stats['signatureOnce'] = sigStats;
snap.metrics['singleOpMs'] = sigStats.meanMs;
snap.metrics['singleOpMs.p95'] = sigStats.p95Ms;
snap.judgement['singleOpMs'] = cvVerdict(sigStats);

// ② 重建次数：滚动 200 次，每 20 次改一次字号
{
  let rebuilds = 0;
  let lastSig = '';
  for (let i = 0; i < 200; i += 1) {
    const fs20 = i % 20 === 0;
    const v = fs20 ? String(20 + (i / 20) % 8) : '21';
    const input = { ...baseInput, styleVars: { ...styleVars, '--rd-fs': `${v}px` } };
    const sig = pagedSignature(input as never);
    if (sig !== lastSig) { rebuilds += 1; lastSig = sig; }
  }
  snap.metrics['pageTableRebuilds'] = rebuilds;
  snap.judgement['pageTableRebuilds'] = '确定性（同一章节/同一排版量下签名恒定）⇒ 可以当门槛';
}

snap.metrics['domNodeDelta'] = UNOBSERVABLE('本脚本只跑纯函数；`measureChapterPages` 的离屏测量盒在 Node 里没有排版（rect 恒 0），挂 DOM 的增量不代表真实渲染');
snap.metrics['rafFrames'] = UNOBSERVABLE('切页时的让帧（`yieldEvery`）只在浏览器里跑；Node 没有 requestAnimationFrame，且本轮禁止在 src/ 生产路径加计时器');

snap.notes.push('真实页表测量（每章切多少页、重建耗时）必须在 Chromium 里量：离屏盒 + getBoundingClientRect 才是真值');
snap.notes.push('单次签名判定的成本 ≈ 全章字符数 × 常数（FNV-1a 逐字符），可用于判断「长章节下滚动是否会被签名判定拖慢」');
snap.notes.push(`长章节：${PARAS} 段 / 约 ${(PARAS * PARA_LEN / 10000).toFixed(0)} 万字；签名里含全章文本指纹，故成本随字数线性`);

const out = await writeSnapshot(snap, process.argv);
printTable(snap);
console.log(`\nJSON 快照：${out}`);
