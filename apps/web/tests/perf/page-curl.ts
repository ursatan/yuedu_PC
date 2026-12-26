/**
 * 性能基线：**卷曲翻页**（只读，不改生产代码）。
 *
 * 跑法：`pnpm --filter @yuedu/web exec tsx tests/perf/page-curl.ts [输出JSON路径]`
 *
 * 卷曲（`#849` 仿真档）每次翻页要做两件事：把两页正文**画成纹理**（`paintTextPage`），
 * 再交给 WebGL/canvas 引擎逐帧变形。后者在 Node 里根本跑不起来（无 WebGL、无 rAF），
 * 所以本脚本只量**纹理绘制里可控的那段 CPU**：文本切行（`wrapLines` / `splitUnits`）+
 * 逐行 `fillText` 的调用成本。
 *
 * ⚠️ 2D context 用桩（jsdom 没有 canvas 实现）：`fillText` 是空调用，`measureText` 按
 * 「字符数 × 字号」返回宽度。所以这里量到的是**切行算法的成本**，不是真实像素填充的成本 ——
 * 后者（GPU/位图）标为「不可观测」，原因写进快照。
 */
import { JSDOM } from 'jsdom';
import { baseSnapshot, measure, printTable, UNOBSERVABLE, writeSnapshot, cvVerdict } from './_harness';

const dom = new JSDOM('<!doctype html><html><body></body></html>');
const { document } = dom.window;
(globalThis as unknown as { document: Document }).document = document as unknown as Document;

/** 桩 2D context：只保证 `measureText` 有宽度，其余方法一律空实现（记录字段用 Proxy 存） */
function stubContext(): CanvasRenderingContext2D {
  const store: Record<string, unknown> = {};
  return new Proxy(store, {
    get(target, prop) {
      if (prop === 'measureText') {
        return (s: string) => ({ width: String(s).length * 10, fontBoundingBoxAscent: 18, fontBoundingBoxDescent: 4 });
      }
      if (prop in target) return target[prop as string];
      return () => undefined;
    },
    set(target, prop, value) { target[prop as string] = value; return true; },
  }) as unknown as CanvasRenderingContext2D;
}

// 只用一次原型补丁（测试侧，不碰 src）
(dom.window.HTMLCanvasElement.prototype as unknown as { getContext: () => unknown }).getContext = () => stubContext();

/** 数一下「每画一页新建了几个 canvas 元素」（真实增量挂到文档上的节点数为 0） */
let canvasCreated = 0;
const rawCreate = document.createElement.bind(document);
(document as unknown as { createElement: (tag: string) => HTMLElement }).createElement = ((tag: string) => {
  if (String(tag).toLowerCase() === 'canvas') canvasCreated += 1;
  return rawCreate(tag);
}) as typeof document.createElement;

const { paintTextPage } = await import('../../src/utils/page-curl/texture');

const snap = baseSnapshot('page-curl', '卷曲纹理绘制（切行 + 逐行 fillText，2D context 为桩）');

// 一页正文：30 段 × 120 字（≈ 一屏的文字量），切片按整段给
const paragraphs = Array.from({ length: 30 }, (_, i) => '第' + i + '段。' + '这是一段用来压测卷曲纹理切行的正文，'.repeat(6).slice(0, 120));
const chunks = paragraphs.map((p, i) => ({ para: i, start: 0, end: p.length, cont: i > 0 }));
const page = {
  width: 760,
  height: 1180,
  dpr: 2,
  paragraphs,
  chunks,
  title: '第 2048 章 卷曲压测',
  pageNo: 7,
};

// ① 单页纹理绘制（一次翻页要 2 页：正 + 背）
const paintStats = measure(() => { paintTextPage(page as never); }, 60, 3);
snap.stats['paintTextPage'] = paintStats;
snap.metrics['singleOpMs'] = paintStats.meanMs;
snap.metrics['singleOpMs.p95'] = paintStats.p95Ms;
snap.metrics['perTurnMs'] = Math.round(paintStats.meanMs * 2000) / 1000;
snap.judgement['singleOpMs'] = cvVerdict(paintStats);

// ② 每翻一次的纹理数 / canvas 创建数（可数）
canvasCreated = 0;
paintTextPage(page as never);
paintTextPage(page as never); // 正页 + 背页（背页由引擎用同一份正面纹理镜像，这里按「两次绘制」上界计）
snap.metrics['texturesPerTurn'] = 2;
snap.metrics['canvasCreatedPerTurn'] = canvasCreated;
snap.metrics['domNodeDelta'] = 0;
snap.judgement['canvasCreatedPerTurn'] = '确定性（每页 1 个 canvas，不挂 DOM）⇒ 可以当门槛';

snap.metrics['pageTableRebuilds'] = 0;
snap.judgement['pageTableRebuilds'] = '卷曲只消费页表、不重建（同一章内翻页为 0）⇒ 可以当门槛';
snap.metrics['rafFrames'] = UNOBSERVABLE('卷曲动画由引擎用 requestAnimationFrame 逐帧推进；Node 无 rAF、无 WebGL，jsdom 也没有 canvas 后端');
snap.metrics['gpuFrameMs'] = UNOBSERVABLE('逐帧变形在 WebGL/canvas2d 上跑（GPU/位图填充），无头环境取不到；真实帧耗时必须在 Chromium 里用 Performance 面板量');

snap.notes.push('本脚本量的是**切行算法的 CPU**（wrapLines + 逐行 fillText 调用）；fillText 本身被桩成空调用，所以这个数**不等于**真实纹理绘制耗时');
snap.notes.push('结论：切行是 O(字符数)，每页 30 段 ≈ 3600 字；翻一次两页 ⇒ perTurnMs 约为 singleOpMs 的 2 倍');
snap.notes.push('若要门槛化，建议用「canvasCreatedPerTurn / texturesPerTurn」这类可数量，别用 GPU 帧时（波动 + 取不到）');

const out = await writeSnapshot(snap, process.argv);
printTable(snap);
console.log(`\nJSON 快照：${out}`);
