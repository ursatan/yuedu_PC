// @vitest-environment jsdom
/**
 * **阅读进度**（`totalPct` / `totalPctText` / `updateProgress` / `scrolledDown`）的 DOM 契约基线。
 *
 * 为什么要先有它：这一组（`curImg` / `readRatio` / `totalCh` / `comicImgCount` / `totalPct` /
 * `totalPctText` / `updateProgress` / `progressRaf` / `onPanelScroll`）要搬到
 * `composables/useReaderProgress.ts`。它的可观察量只有一个落点 —— **页脚右侧那一段**
 * （`tipFooterRight` 默认 = `{页码}/{总页数}  {阅读进度}`；滚动模式没有「页」，所以只有进度）。
 *
 * 每条断言都写清「哪个用户动作 → 哪个可观察量」：
 *  · 在正文里滚动（`onPanelScroll` → rAF → `updateProgress`）⇒ 页脚进度按「可见正文比例」变；
 *  · 内容不足一屏 / 已读到底                       ⇒ 本章算 100%，进度 = (章序 + 1) / 总章数；
 *  · 点下一章（`chapterIdx` 变）                   ⇒ 页脚左侧章名与右侧进度一起换；
 *  · 总章数很大（200 章）                          ⇒ 进度文本按「<1% 两位、<10% 一位、其余取整」显示。
 *
 * 几何用 `./dom-env.ts` 的假矩形：`getBoundingClientRect().bottom - 内容 top` 就是「已读高度」，
 * 这里只给 `.se-body`（视口 600 高）与 `.rd-content`（内容高）设尺寸，**不改被测逻辑**。
 *
 * 不断言的部分：真实滚动位移（jsdom 不排版）、漫画章的「当前图 / 总图数」分支
 * （那要 `.rd-imgwrap[data-cch]` 的可见性判定，属第 3 组漫画滚动的地盘）、
 * 以及小窗模式下的 `data-small-progress`（要先进小窗态，与本块判据无关）。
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

/** 与 `ReaderTipBar` 同形的最小替身：只把三段文本挂出来（被断言的仍是父组件算的值） */
const TIP_STUB = {
  props: ['zone', 'left', 'middle', 'right'],
  template:
    '<div class="tip-stub" :data-zone="zone">' +
    '<span class="tip-left">{{ left }}</span>' +
    '<span class="tip-middle">{{ middle }}</span>' +
    '<span class="tip-right">{{ right }}</span>' +
    '</div>',
};

function chaptersOf(n: number): Array<{ title: string; payload: { url: string } }> {
  return Array.from({ length: n }, (_, i) => ({ title: `第${i + 1}章`, payload: { url: `u${i + 1}` } }));
}

let wrapper: VueWrapper | null = null;
let env: DomEnv;

function mountOverlay(seed: (r: ReaderStore) => void): { wrapper: VueWrapper; r: ReaderStore } {
  const pinia = createPinia();
  setActivePinia(pinia);
  const r = useReaderStore();
  r.open = true;
  r.sourceId = 'src-1';
  r.viewMode = 'scroll';
  r.detail = { id: 'book-1', title: '测试书', kind: 'book', chapters: chaptersOf(4) };
  r.chapterIdx = 0;
  r.chapter = { title: '第1章', paragraphs: ['第一段正文', '第二段正文'] };
  seed(r);
  const w = mount(ReaderOverlay, {
    shallow: true,
    global: { plugins: [pinia], stubs: { ReaderTipBar: TIP_STUB } },
    attachTo: document.body,
  });
  wrapper = w;
  return { wrapper: w, r };
}

/** 页脚右侧那一段 = 当前生效的「阅读进度」文本 */
function progressText(w: VueWrapper): string {
  const bar = w.find('.tip-stub[data-zone="footer"]');
  expect(bar.exists(), '页脚应当渲染（footerMode 默认 0）').toBe(true);
  return bar.find('.tip-right').text();
}

/** 给正文与内容设假几何，并像用户滚动那样触发一次 `scroll`（经 rAF 落到 `updateProgress`） */
async function scrollTo(w: VueWrapper, contentHeight: number, scrollTop = 0): Promise<void> {
  const body = w.find('.se-body').element as HTMLElement;
  env.setSize(body, { width: 800, height: 600, scrollHeight: Math.max(600, contentHeight), scrollTop });
  const content = w.find('.rd-content').element as HTMLElement;
  env.setSize(content, { width: 800, height: contentHeight });
  body.dispatchEvent(new Event('scroll'));
  env.flushFrames(1);
  await w.vm.$nextTick();
}

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  env = installDomEnv();
  env.setViewport(1280, 800);
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  vi.restoreAllMocks();
  env.restore();
  localStorage.clear();
});

describe('阅读进度（搬到 useReaderProgress 的前置基线）', () => {
  test('1) 长章节读到视口底部 ⇒ 进度 = (章序 + 可见比例) / 总章数', async () => {
    // 用户动作：在 4 章的书里读第 3 章，正文共 5 屏、当前只读到第 1 屏
    // 可观察量：页脚进度 `(2 + 600/3000) / 4 = 55%`
    const { wrapper: w } = mountOverlay((r) => { r.chapterIdx = 2; r.chapter = { title: '第3章', paragraphs: ['正文'] }; });
    await scrollTo(w, 3000);
    expect(progressText(w)).toBe('/  55%');
  });

  test('2) 内容不足一屏（已读到底）⇒ 本章算 100%，进度 = (章序 + 1) / 总章数', async () => {
    // 用户动作：读一个只有半屏的短章（没法再往下滚）
    // 可观察量：页脚进度 `3 / 4 = 75%`
    const { wrapper: w } = mountOverlay((r) => { r.chapterIdx = 2; r.chapter = { title: '第3章', paragraphs: ['正文'] }; });
    await scrollTo(w, 600);
    expect(progressText(w)).toBe('/  75%');
  });

  test('3) 点下一章 ⇒ 页脚左侧章名与右侧进度同时更新', async () => {
    // 用户动作：从第 3 章翻到第 1 章
    // 可观察量：页脚左段换章名；右段 `(0 + 0.2) / 4 = 5.0%`
    const { wrapper: w, r } = mountOverlay((store) => { store.chapterIdx = 2; store.chapter = { title: '第3章', paragraphs: ['正文'] }; });
    await scrollTo(w, 3000);
    expect(progressText(w)).toBe('/  55%');

    r.chapterIdx = 0;
    r.chapter = { title: '第1章', paragraphs: ['正文'] };
    await w.vm.$nextTick();
    await scrollTo(w, 3000);
    const footer = w.find('.tip-stub[data-zone="footer"]');
    expect(footer.find('.tip-left').text()).toBe('第1章');
    expect(progressText(w)).toBe('/  5.0%');
  });

  test('4) 进度文本位数自适应：<1% 两位、<10% 一位、其余取整（2170 章的书不会长期显示 0%）', async () => {
    // 用户动作：分别在 200 章 / 4 章的书里读到同样的位置
    // 可观察量：进度文本的位数（这条口径是「第 1 章读到底也只有 0.046%」那次修复的判据）
    const big = mountOverlay((r) => { r.detail = { id: 'b2', title: '长书', kind: 'book', chapters: chaptersOf(200) }; });
    await scrollTo(big.wrapper, 3000);
    expect(progressText(big.wrapper)).toBe('/  0.10%'); // (0 + 0.2) / 200 = 0.1%
    big.wrapper.unmount();
    wrapper = null;

    const small = mountOverlay(() => {});
    await scrollTo(small.wrapper, 3000);
    expect(progressText(small.wrapper)).toBe('/  5.0%'); // (0 + 0.2) / 4 = 5%
  });
});
