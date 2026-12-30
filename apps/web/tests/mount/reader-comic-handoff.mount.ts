// @vitest-environment jsdom
/**
 * **漫画三章拼接：预取下一章 + 交界交接**的可观察行为基线（R8 Task 4，只加测试）。
 *
 * ## 这块在做什么（`#841` / `#907` / `#910`）
 * 漫画（`detail.kind === 'image'`）滚动阅读时，当前章后面会**预取并追加下一章**；
 * 当下一章的分隔条进入视口顶部交接带（≤120px 且 ≤1/4 视口高）时交接：
 * 把下一章变成当前章（`openChapter`），并按锚点**补偿一次 `scrollTop`**，
 * 让用户停在原处，而不是被拨回新章章首。
 *
 * ## 只锁用户可观察量
 *  · **预取时机**：打开（换到）某一章之后，才去取**下一章**（不是上一章、不是更远）；
 *  · **交接不跳变**：交界进入交接带后确实发出切章请求，且 `scrollTop` 不被归零；
 *  · **失败不白屏**：邻章取不到 ⇒ 当前章图片占位仍在 DOM 里，滚动不抛错。
 *
 * 不联网：`loadNeighborChapter` / `openChapter` 都用桩（本基线不验证取章实现）。
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { VueWrapper } from '@vue/test-utils';
import { installDomEnv, type DomEnv } from './dom-env';

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));

vi.mock('../../src/utils/chapter-cache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils/chapter-cache')>();
  return {
    ...actual,
    cachedChapterKeys: async () => new Set<string>(),
    chapterCacheUsageOf: async () => ({ chapters: 0, bytes: 0 }),
    onChapterCacheChange: () => () => {},
  };
});
vi.mock('../../src/utils/audio-cache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils/audio-cache')>();
  return { ...actual, fetchAudioCacheStatus: async () => null };
});

const ReaderOverlay = (await import('../../src/components/ReaderOverlay.vue')).default;
const { useReaderStore } = await import('../../src/stores/reader');

type ReaderStore = ReturnType<typeof useReaderStore>;

let wrapper: VueWrapper | null = null;
let env: DomEnv;

const chapters = [
  { title: '第1章', payload: { url: 'u1' } },
  { title: '第2章', payload: { url: 'u2' } },
  { title: '第3章', payload: { url: 'u3' } },
];

/** 图片型详情的阅读态（`comicMerge` 打开 = 三章拼接） */
function mountComic(): { wrapper: VueWrapper; r: ReaderStore } {
  const pinia = createPinia();
  setActivePinia(pinia);
  const r = useReaderStore();
  r.open = true;
  r.sourceId = 'src-r8';
  r.comicMerge = true;
  r.detail = { id: 'comic-r8', title: '漫画书', kind: 'image', chapters };
  r.chapterIdx = 0;
  r.chapter = { title: '第1章', paragraphs: ['c1-1.jpg', 'c1-2.jpg'] };
  const w = mount(ReaderOverlay, {
    shallow: true,
    global: { plugins: [pinia] },
    attachTo: document.body,
  });
  wrapper = w;
  return { wrapper: w, r };
}

/** 模拟“打开第 N 章”（先改 chapterIdx 再改 chapter，与 store 的顺序一致） */
async function openChapterAt(r: ReaderStore, idx: number, w: VueWrapper): Promise<void> {
  r.chapterIdx = idx;
  r.chapter = { title: chapters[idx]!.title, paragraphs: [`c${idx + 1}-1.jpg`, `c${idx + 1}-2.jpg`] };
  await w.vm.$nextTick();
  await w.vm.$nextTick();
  await w.vm.$nextTick();
  await new Promise((res) => setTimeout(res, 0));
}

/** 正文滚一下（`onPageScroll` → 同一帧里跑漫画交接判定） */
async function scrollBody(w: VueWrapper, top: number): Promise<void> {
  const body = w.find('.se-body').element;
  env.setSize(body, { scrollTop: top });
  body.dispatchEvent(new Event('scroll'));
  await w.vm.$nextTick();
  env.flushFrames();
  await w.vm.$nextTick();
  await new Promise((res) => setTimeout(res, 0));
}

beforeEach(() => {
  document.body.innerHTML = '';
  env = installDomEnv();
  env.setViewport(1280, 800);
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  env.restore();
  vi.restoreAllMocks();
});

describe('漫画三章交接：预取 / 交接不跳变 / 失败不白屏', () => {
  test('1) 预取时机：换到第 2 章之后才取**下一章（第 3 章）**，挂载时不预取', async () => {
    const { wrapper: w, r } = mountComic();
    const load = vi.spyOn(r, 'loadNeighborChapter').mockResolvedValue({
      idx: 2, title: '第3章', paragraphs: ['c3-1.jpg'], subContent: '', uiMarks: [],
    });
    await w.vm.$nextTick();
    await new Promise((res) => setTimeout(res, 0));
    expect(load).not.toHaveBeenCalled(); // 换章（watch r.chapter）才触发，不是挂载就预取

    await openChapterAt(r, 1, w);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(2); // 只取下一章，不多取
  });

  test('2) 交界进入交接带 ⇒ 发出切章请求，且滚动位置不被归零（当前页不跳变）', async () => {
    const { wrapper: w, r } = mountComic();
    const load = vi.spyOn(r, 'loadNeighborChapter').mockResolvedValue({
      idx: 2, title: '第3章', paragraphs: ['c3-1.jpg'], subContent: '', uiMarks: [],
    });
    // 交接时切章：按真实 store 的顺序改 chapterIdx / chapter（让拼接槽位真正换位）
    const open = vi.spyOn(r, 'openChapter').mockImplementation(async (ch: { title: string }) => {
      const idx = chapters.findIndex((c) => c.title === ch.title);
      r.chapterIdx = idx;
      r.chapter = { title: ch.title, paragraphs: [`c${idx + 1}-1.jpg`, `c${idx + 1}-2.jpg`] };
    }) as unknown as typeof r.openChapter;

    await openChapterAt(r, 1, w);
    expect(load).toHaveBeenCalledWith(2);
    await w.vm.$nextTick();

    // 第 3 章已作为拼接段渲染（分隔条 = `[data-ccch="2"]`）
    expect(w.findAll('[data-ccch="2"]').length).toBe(1);
    const body = w.find('.se-body').element;
    env.setSize(body, { height: 600, scrollHeight: 4000, scrollTop: 500 });
    // 分隔条相对视口顶 = -el.scrollTop - (-body.scrollTop) = 100 ⇒ 落在交接带（≤120）
    env.setSize(w.find('[data-ccch="2"]').element, { height: 30, scrollTop: 400 });

    await scrollBody(w, 500);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(chapters[2], { cache: 'read' });
    expect(r.chapterIdx).toBe(2);
    // 关键：交接后视口仍停在原处（不是新章章首 0）
    expect(w.find('.se-body').element.scrollTop).toBe(500);
  });

  test('3) 邻章取不到 ⇒ 当前章图片占位仍在（不白屏），滚动不抛错', async () => {
    const { wrapper: w, r } = mountComic();
    const load = vi.spyOn(r, 'loadNeighborChapter').mockRejectedValue(new Error('network down'));

    await openChapterAt(r, 1, w);
    expect(load).toHaveBeenCalledWith(2);
    await w.vm.$nextTick();

    // 当前章的图片占位仍渲染（两张），没有因为预取失败被清空
    const wraps = w.findAll('.rd-comic .rd-imgwrap[data-cch]');
    expect(wraps.length).toBe(2);
    expect(w.find('.rd-comic').exists()).toBe(true);

    // 继续滚动不抛错，占位不消失
    await scrollBody(w, 300);
    expect(w.findAll('.rd-comic .rd-imgwrap[data-cch]').length).toBe(2);
    expect(w.find('.rd-comic').text()).not.toBe('');
  });
});
