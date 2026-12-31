/**
 * R118（F-24）：目录**分批渲染**（窗口化）的行为锁。
 *
 * 背景（R115 实测）：5,467 章的目录一次性铺开 = **33,967 个 DOM 节点**、渲染段 586 ms、
 * 点「ⓘ 详情」到看得见 ≈1.5 s。数据本身不慢（本地命中 60 ms），慢在一次性建 DOM。
 *
 * 这里锁三条判据（缺一条就会出现「省了但用不了」）：
 *  ① 首屏只渲染 200 行；
 *  ② 当前章（书架进度 `lastReadIdx`）在窗口外时，窗口必须**挪到目标附近**（而不是从头铺到目标）；
 *  ③ 筛选时铺满命中项（用户就是在找章，窗口化会让「筛到了却看不见」）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computed, reactive } from 'vue';
import { useReaderChapters } from '../src/composables/useReaderChapters';

const TOTAL = 5467;

function makeReader(lastReadIdx = -1) {
  const chapters = Array.from({ length: TOTAL }, (_, i) => ({ title: `第${i + 1}章 标题${i + 1}`, payload: { i } }));
  return reactive({
    detail: { chapters },
    tocTitleAt: (i: number) => chapters[i]?.title ?? '',
    chapter: null as unknown,
    chapterIdx: -1,
    lastReadIdx,
    currentKey: 'book-a',
  });
}

function setup(lastReadIdx = -1) {
  const r = makeReader(lastReadIdx);
  const audio = reactive({ index: -1 });
  const toc = useReaderChapters({
    r: r as never,
    audio: audio as never,
    isAudio: computed(() => false),
    playingThis: computed(() => false),
  });
  return { r, toc };
}

test('R118 ①首屏只渲染 200 行（5,467 章的目录不再一次性铺开）', () => {
  const { toc } = setup();
  assert.equal(toc.tocShown.value.length, 200, '首屏必须只渲染 200 行');
  assert.equal(toc.tocList.value.length, TOTAL, '数据仍要完整（计数/筛选依赖它）');
  assert.equal(toc.tocWindowed.value, true);
  assert.equal(toc.tocHasMore.value, true);
  assert.equal(toc.tocHasPrev.value, false);
});

test('R118 ②当前章在第 5,000 章 ⇒ 窗口挪到目标附近（不是从头铺到目标）', () => {
  const { toc } = setup(5000);
  const shown = toc.tocShown.value;
  assert.ok(
    shown.some(({ i }) => i === 5000),
    '当前章必须被渲染出来（否则高亮/自动滚动都失效）',
  );
  assert.ok(shown.length <= 600, `窗口要不大于 600 行，实际 ${shown.length}`);
  assert.ok(shown[0]!.i >= 4900, `窗口起点要贴近目标，实际从 ${shown[0]!.i} 开始`);
  assert.equal(toc.tocHasPrev.value, true, '目标之前的章节要能往回翻');
  assert.equal(toc.tocHasMore.value, false, '窗口已经在尾部（4900+600 > 5467）⇒ 后面没有了');
});

test('R118 ③筛选时铺满命中项（不能「筛到了却看不见」）', () => {
  const { toc } = setup();
  toc.tocFilter.value = '标题5000';
  const shown = toc.tocShown.value;
  assert.equal(shown.length, toc.tocList.value.length, '筛选结果必须全部渲染');
  assert.equal(shown.length, 1);
  assert.equal(shown[0]!.i, 4999, '命中的是第 5000 章（下标 4999）');
  assert.equal(toc.tocWindowed.value, false, '筛选态不算窗口化，不该显示「已显示 N/M」');
});

test('R118 ④触底续 400 行；「回到第 1 章」复位到首屏', () => {
  const { toc } = setup();
  toc.tocLoadMore();
  assert.equal(toc.tocShown.value.length, 600, '首屏 200 + 续 400');
  toc.tocLoadMore();
  assert.equal(toc.tocShown.value.length, 1000);
  toc.tocLoadHead();
  assert.equal(toc.tocShown.value.length, 200, '回到第 1 章 = 复位到首屏窗口');
  assert.equal(toc.tocHasPrev.value, false);
});

test('R118 ⑤正序/倒序切换后仍在窗口内（目标按下标反查，不按位置）', () => {
  const { toc } = setup(5000);
  toc.tocDesc.value = true;
  const shown = toc.tocShown.value;
  assert.ok(shown.some(({ i }) => i === 5000), '倒序后当前章仍必须可见');
  assert.ok(shown.length <= 600, `倒序后窗口同样要受限，实际 ${shown.length}`);
});
