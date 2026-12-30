// @vitest-environment jsdom
/**
 * `#849` 「仿真」档卷曲（`curl*`）的 **DOM 契约基线**。
 *
 * 为什么要先有它：这一组 30+ 个函数要搬到 `composables/useReaderCurl.ts`，但它们几乎全是
 * 「读写 DOM + 驱动 rAF」的时序代码，jsdom 里没有真实渲染，没法断言"看起来一样"。
 * 能稳定锁住的只有**翻页动作前后的对外可观察量**：
 *  · 覆盖层容器 `.se-paged-curl` 的存在/显隐（`--on` = 动画窗口内）；
 *  · 传给卷曲引擎的稳定参数（`direction` / `progress` / `width` / `height` / `dpr` / `grid`）；
 *  · 卷曲期间**页码与页 DOM 不动**（动画结束后才改页码，见 `finishPageCurl` 的纪律）。
 *
 * 不断言的部分（时序噪声，搬移前后都不稳定）：
 *  · canvas 像素内容（jsdom 的 `getContext('2d')` 恒 null，纹理永远是空画布）；
 *  · `progress` 的中间帧（依赖真实 rAF 时刻）。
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

const CHAPTERS = [
  { title: '第一章', payload: { url: 'u1' } },
  { title: '第二章', payload: { url: 'u2' } },
];

let wrapper: VueWrapper | null = null;
let env: DomEnv;

function mountOverlay(seed: (r: ReaderStore) => void): { wrapper: VueWrapper; r: ReaderStore } {
  const pinia = createPinia();
  setActivePinia(pinia);
  const r = useReaderStore();
  seed(r);
  const w = mount(ReaderOverlay, {
    shallow: true,
    global: { plugins: [pinia] },
    attachTo: document.body,
  });
  wrapper = w;
  return { wrapper: w, r };
}

/** 章节三段正文 ⇒ 假几何下每段正好一页（`dom-env` 的块高恒 600 = 页高） */
function seedReading(r: ReaderStore): void {
  r.open = true;
  r.sourceId = 'src-1';
  r.chapter = { title: '第一章', paragraphs: ['第一段正文', '第二段正文', '第三段正文'] };
  r.detail = { id: 'book-1', title: '测试书', chapters: CHAPTERS };
}

/** 挂载后再切分页（挂载时就是 paged 会踩 `isHtmlChapter` 的 TDZ，见 Task 5） */
async function enterPaged(w: VueWrapper, r: ReaderStore, pageAnim: number): Promise<void> {
  r.prefs.pageAnim = pageAnim;
  r.viewMode = 'paged';
  await w.vm.$nextTick();
  // 重建是 120ms 节流 + 分帧测量：泵帧 + 等定时器，直到页表就绪
  for (let i = 0; i < 120; i += 1) {
    env.flushFrames(2);
    await w.vm.$nextTick();
    if (!w.find('.se-paged-wait').exists() && w.findAll('.se-paged-page').length > 0) return;
    await new Promise((res) => setTimeout(res, 20));
  }
  throw new Error('分页布局未就绪（基线无法建立）');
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
});

describe('卷曲 DOM 契约（搬到 useReaderCurl 的前置基线）', () => {
  test('1) 仿真档点「下一页」⇒ 覆盖层出现且带 `--on`，参数稳定（direction=1 / progress=0）', async () => {
    const { wrapper: w, r } = mountOverlay(seedReading);
    await enterPaged(w, r, 2);

    // 卷曲覆盖层在首次翻页前不挂载（`curlMounted=false`）
    expect(w.find('.se-paged-curl').exists()).toBe(false);
    const beforePage = w.find('.se-paged-page.se-paged-current').attributes('data-page');

    await w.find('[data-page-next]').trigger('click');
    await w.vm.$nextTick();

    const curl = w.find('.se-paged-curl');
    expect(curl.exists()).toBe(true);
    expect(curl.classes()).toContain('se-paged-curl--on');

    // 传给 PageCurl 的稳定参数（shallow 桩会透出 props 属性）
    const attrs = curl.find('page-curl-stub').attributes();
    expect(attrs).toMatchObject({
      direction: '1',
      progress: '0',
      width: '800',
      height: '600',
      dpr: '1',
      grid: '20,10',
      front: '[object HTMLCanvasElement]',
      back: '[object HTMLCanvasElement]',
      next: '[object HTMLCanvasElement]',
    });

    // ★ 卷曲期间页码与页 DOM 都不动（先播完动画再改页码）
    expect(w.find('.se-paged-page.se-paged-current').attributes('data-page')).toBe(beforePage);
  });

  test('2) 动画收尾 ⇒ `--on` 移除、页码 +1，覆盖层仍常驻（下次翻页不再重建）', async () => {
    const { wrapper: w, r } = mountOverlay(seedReading);
    await enterPaged(w, r, 2);
    const total = Number(w.find('[data-page-label]').text().split('/')[1]!.trim());
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    await w.find('[data-page-next]').trigger('click');
    await w.vm.$nextTick();
    expect(w.find('.se-paged-curl').classes()).toContain('se-paged-curl--on');
    expect(w.find('[data-page-label]').text()).toBe(`1 / ${total}`);

    // rAF 的进度用 performance.now：把时钟推到动画窗口之外再泵一帧收尾
    now.mockReturnValue(2000);
    env.flushFrames(3);
    await w.vm.$nextTick();

    expect(w.find('.se-paged-curl').exists()).toBe(true);
    expect(w.find('.se-paged-curl').classes()).not.toContain('se-paged-curl--on');
    expect(w.find('[data-page-label]').text()).toBe(`2 / ${total}`);
    now.mockRestore();
  });

  test('3) 非仿真档（滑动）翻页 ⇒ 不出现卷曲覆盖层（卷曲只属于第 2 档）', async () => {
    const { wrapper: w, r } = mountOverlay(seedReading);
    await enterPaged(w, r, 1);
    const total = Number(w.find('[data-page-label]').text().split('/')[1]!.trim());
    await w.find('[data-page-next]').trigger('click');
    await w.vm.$nextTick();
    expect(w.find('.se-paged-curl').exists()).toBe(false);
    expect(w.find('[data-page-label]').text()).toBe(`2 / ${total}`);
  });
});
