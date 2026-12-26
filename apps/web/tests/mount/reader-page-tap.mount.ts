// @vitest-environment jsdom
/**
 * `#224` **点正文左右两侧翻页**的 DOM 契约基线。
 *
 * 为什么要先有它：`onPageAreaClick`（连同它的私有判定与 `edgeFlash`）要整体搬到
 * `composables/useReaderPageTap.ts`，而它是一串**短路判定**：任何一条判错都会让
 * 「划完字立刻翻页」「点图片/链接翻页」「拖完卷曲又翻一页」这类回归悄悄回来。
 * jsdom 里能稳定锁住的只有「点哪儿 ⇒ 翻了没有」：
 *  · 左 1/4 = 上一页、右 1/4 = 下一页、中间误触区不翻；
 *  · `closest()` 命中的交互元素（`a` / `button` / `input` / `img` 的容器）不翻；
 *  · 有选区（刚划完词）不翻；
 *  · 卷曲拖拽松手后的 **350ms click 抑制窗口**（现状 `< 350`，窗口外立刻恢复翻页）。
 *
 * ⚠️ 第 ⑥ 条是**现状语义**的钉子：先读现有实现（`performance.now() - curl.dragEndAt() < 350`）
 *   再写断言；若现状与注释不一致，只记录、不顺带修。
 *
 * 不断言的部分：翻页动画本身（jsdom 不渲染）、`edgeFlash` 的视觉闪烁（只锁「有没有翻」）。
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

function mountOverlay(chapters = CHAPTERS): { wrapper: VueWrapper; r: ReaderStore } {
  const pinia = createPinia();
  setActivePinia(pinia);
  const r = useReaderStore();
  r.open = true;
  r.sourceId = 'src-1';
  r.chapterIdx = 0;
  r.chapter = { title: '第一章', paragraphs: ['第一段正文', '第二段正文', '第三段正文'] };
  r.detail = { id: 'book-1', title: '测试书', chapters };
  const w = mount(ReaderOverlay, {
    shallow: true,
    global: { plugins: [pinia] },
    attachTo: document.body,
  });
  wrapper = w;
  return { wrapper: w, r };
}

/** 挂载后切分页（挂载时就是 paged 会踩 `isHtmlChapter` 的 TDZ） */
async function enterPaged(w: VueWrapper, r: ReaderStore, pageAnim = 1): Promise<void> {
  r.prefs.pageAnim = pageAnim;
  r.viewMode = 'paged';
  await w.vm.$nextTick();
  // 真实定时器：重建是 120ms 节流 + 分帧测量
  for (let i = 0; i < 120; i += 1) {
    env.flushFrames(2);
    await w.vm.$nextTick();
    if (!w.find('.se-paged-wait').exists() && w.findAll('.se-paged-page').length > 0) return;
    await new Promise((res) => setTimeout(res, 20));
  }
  throw new Error('分页布局未就绪（基线无法建立）');
}

function currentPage(w: VueWrapper): number {
  return Number(w.find('.se-paged-page.se-paged-current').attributes('data-page'));
}

function totalPages(w: VueWrapper): number {
  return Number(w.find('[data-page-label]').text().split('/')[1]!.trim());
}

/** 在正文格上点一下（`clientX` 决定落在哪一档热区） */
async function clickBody(w: VueWrapper, clientX: number): Promise<void> {
  const body = w.find('.se-body');
  env.setSize(body.element, { width: 800, height: 600 });
  await body.trigger('click', { clientX });
  await w.vm.$nextTick();
}

beforeEach(() => {
  document.body.innerHTML = '';
  env = installDomEnv();
  env.setViewport(1280, 800);
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  vi.restoreAllMocks();
  env.restore();
  document.body.innerHTML = '';
});

describe('两侧热区翻页（搬到 useReaderPageTap 的前置基线）', () => {
  test('1) 点左侧 1/4 ⇒ 上一页', async () => {
    const { wrapper: w, r } = mountOverlay();
    await enterPaged(w, r);
    await clickBody(w, 700);
    expect(currentPage(w)).toBe(2);

    await clickBody(w, 100);
    expect(currentPage(w)).toBe(1);
  });

  test('2) 点右侧 1/4 ⇒ 下一页', async () => {
    const { wrapper: w, r } = mountOverlay();
    await enterPaged(w, r);
    expect(currentPage(w)).toBe(1);

    await clickBody(w, 700);
    expect(currentPage(w)).toBe(2);
  });

  test('3) 点中间误触区 ⇒ 不翻页', async () => {
    const { wrapper: w, r } = mountOverlay();
    await enterPaged(w, r);
    await clickBody(w, 400); // 0.5 ∈ [0.38, 0.62]
    expect(currentPage(w)).toBe(1);
    expect(totalPages(w)).toBeGreaterThanOrEqual(2);
  });

  test('4) 点在交互元素上 ⇒ 不翻页（`closest()` 一次判掉）', async () => {
    const { wrapper: w, r } = mountOverlay();
    await enterPaged(w, r);
    const host = w.find('.se-paged-view').element;

    // 逐个交互元素：`closest()` 命中排除表 ⇒ 右侧 1/4 也不翻
    for (const tag of ['a', 'button', 'input', 'textarea'] as const) {
      const el = document.createElement(tag);
      host.appendChild(el);
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 700 }));
      await w.vm.$nextTick();
      expect(currentPage(w)).toBe(1);
      el.remove();
    }
    // 图片：正文里的图在 `.rd-media` 容器内（`closest('.rd-media')` 命中 ⇒ 不翻）
    const media = document.createElement('div');
    media.className = 'rd-media';
    media.appendChild(document.createElement('img'));
    host.appendChild(media);
    media.querySelector('img')!.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 700 }));
    await w.vm.$nextTick();
    expect(currentPage(w)).toBe(1);
    media.remove();
  });

  test('5) 有选区（刚划完词）⇒ 不翻页', async () => {
    const { wrapper: w, r } = mountOverlay();
    await enterPaged(w, r);

    const content = w.find('.se-paged-page.se-paged-current .rd-content').element;
    const range = document.createRange();
    range.selectNodeContents(content);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    expect(sel.isCollapsed).toBe(false);
    try {
      await clickBody(w, 700);
      expect(currentPage(w)).toBe(1);
    } finally {
      sel.removeAllRanges();
    }
    // 选区清掉后恢复翻页（证明「不翻」确实是选区判据，不是别的原因）
    await clickBody(w, 700);
    expect(currentPage(w)).toBe(2);
  });

  test('6) 卷曲拖拽尾 350ms 的 click 抑制窗口（现状 `< 350`）', async () => {
    // 单章书：拖到右边界时没有「下一章」可预载 ⇒ 只记账不翻页（纯锁抑制窗口）
    const { wrapper: w, r } = mountOverlay([CHAPTERS[0]!]);
    await enterPaged(w, r, 1);
    // 翻到最后一页：右拖的目标页越界 ⇒ 走「拖出去只记账、松手不翻」的分支，
    // 这样能只锁「抑制窗口」本身，不掺一次真的卷曲翻页。
    while (currentPage(w) < totalPages(w)) {
      await w.find('[data-page-next]').trigger('click');
      await w.vm.$nextTick();
    }
    const last = currentPage(w);
    // 到最后一页后再切「仿真」档：真卷曲才允许拖拽翻页（用 1 档翻页免 rAF 动画）
    r.prefs.pageAnim = 2;
    await w.vm.$nextTick();

    const view = w.find('.se-paged-view');
    const now = vi.spyOn(performance, 'now');
    now.mockReturnValue(5000);
    for (const ev of [
      new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: 400, clientY: 300 }),
      new PointerEvent('pointermove', { bubbles: true, pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: 380, clientY: 300 }),
      new PointerEvent('pointerup', { bubbles: true, pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: 380, clientY: 300 }),
    ]) {
      view.element.dispatchEvent(ev);
    }
    await w.vm.$nextTick();
    expect(currentPage(w)).toBe(last);

    // 拖拽结束：切回「滑动」档，让下面的 click 立刻改页码（仿真档会交给卷曲动画，页码要等 rAF）
    r.prefs.pageAnim = 1;
    await w.vm.$nextTick();

    // 拖拽松手后 100ms 的 click ⇒ 落在 350ms 抑制窗口内，不翻
    now.mockReturnValue(5100);
    await clickBody(w, 100);
    expect(currentPage(w)).toBe(last);

    // 边界：349ms 仍在窗口内（现状是严格小于 `< 350`）
    now.mockReturnValue(5349);
    await clickBody(w, 100);
    expect(currentPage(w)).toBe(last);

    // 正好 350ms ⇒ 窗口已过，恢复翻页
    now.mockReturnValue(5350);
    await clickBody(w, 100);
    expect(currentPage(w)).toBe(last - 1);
    now.mockRestore();
  });
});
