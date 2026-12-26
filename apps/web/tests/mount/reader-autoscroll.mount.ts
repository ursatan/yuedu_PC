// @vitest-environment jsdom
/**
 * `#808` `D9` **自动滚动**的 DOM / 帧契约基线。
 *
 * 为什么要先有它：`autoScrollOn` / `stopAutoScroll` / `tickAutoScroll` / 两个 `watch` 要搬到
 * `composables/useReaderAutoScroll.ts`，而它们是**「按帧匀速下滚 + 谁都能喊停」**的时序代码，
 * jsdom 里没有真实渲染，能稳定锁住的只有三件事：
 *  · 开关按下后 `requestAnimationFrame` 真的被排上（用 `dom-env` 的手动泵帧 `flushFrames()`）；
 *  · 每帧按「帧间隔」换算后调用滚动容器的 `scrollBy(0, px)`，且**步长与速度档位成正比**；
 *  · 「切到分页 / 开始朗读 / 再点一次开关」都会立刻停（rAF 撤掉，之后泵帧不再出现 `scrollBy`）。
 *
 * ⚠️ 步长断言用 `vi.spyOn(body, 'scrollBy')` 而不是 `dom-env` 的 `scrollCalls`：
 *   `tickAutoScroll` 调的是**双参形式** `scrollBy(0, dy)`，而 `dom-env` 的记录只认
 *   `scrollBy({ top })` / `scrollBy(n)` 两种签名（记录到的是水平量 `0`）——
 *   这里只加一个实例级 spy，**不改 `dom-env` 本身**（其它 mount 用例仍吃原记录）。
 *
 * 不断言的部分：真实的滚动视觉效果（jsdom 不滚）、`scrollTop` 的实际增长（同上），
 * 以及 toast 的具体措辞（那是 `toast` 桩的事，不属于本块判据）。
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
const { useReadAloudStore } = await import('../../src/stores/read-aloud');

type ReaderStore = ReturnType<typeof useReaderStore>;
type AlStore = ReturnType<typeof useReadAloudStore>;

const SPEED_KEY = 'yuedu.reader.autoscroll.speed';

let wrapper: VueWrapper | null = null;
let env: DomEnv;

/**
 * `ReadStylePanel` 在挂载用例里默认被打桩（`shallow`），而自动滚动的开关/滑块**只存在于它的
 * `#anim` 具名插槽**里。这里给一个「只渲染 anim 插槽、`mode` 固定 scroll」的替身 ——
 * 替身只负责把插槽内容挂出来，被断言的状态仍是阅读页自己的。
 */
const STYLE_PANEL_STUB = {
  props: ['target'],
  template: '<div class="rsp-stub"><slot name="anim" mode="scroll" /></div>',
};

function mountOverlay(): { wrapper: VueWrapper; r: ReaderStore; al: AlStore } {
  const pinia = createPinia();
  setActivePinia(pinia);
  const r = useReaderStore();
  const al = useReadAloudStore();
  r.open = true;
  r.sourceId = 'src-1';
  r.viewMode = 'scroll';
  r.chapter = { title: '第一章', paragraphs: ['第一段正文', '第二段正文', '第三段正文'] };
  r.detail = { id: 'book-1', title: '测试书', chapters: [{ title: '第一章', payload: { url: 'u1' } }] };
  const w = mount(ReaderOverlay, {
    shallow: true,
    global: { plugins: [pinia], stubs: { ReadStylePanel: STYLE_PANEL_STUB } },
    attachTo: document.body,
  });
  wrapper = w;
  return { wrapper: w, r, al };
}

/** 打开 `更多 → 样式`，让 `ReadStylePanel` 的 `#anim` 插槽进 DOM */
async function openStyleAnim(w: VueWrapper): Promise<void> {
  await w.find('.rd-more-wrap button').trigger('click');
  await w.find('.rd-more [data-more="style"]').trigger('click');
  expect(w.find('.rsp-stub').exists()).toBe(true);
  expect(w.find('[data-style-autoscroll="on"]').exists()).toBe(true);
}

/** 正文可滚（600 高 / 3000 内容高）+ 给 `scrollBy` 装实例级 spy */
function armScroller(w: VueWrapper): { body: HTMLElement; by: ReturnType<typeof vi.spyOn> } {
  const body = w.find('.se-body').element as HTMLElement;
  env.setSize(body, { width: 800, height: 600, scrollHeight: 3000, scrollTop: 0 });
  const by = vi.spyOn(body, 'scrollBy');
  return { body, by };
}

/** 泵两帧：第 1 帧只记起点（`dt = 0`），第 2 帧按 `ts - last` 换算 */
function pumpFrames(): void {
  vi.spyOn(performance, 'now').mockReturnValue(1000);
  env.flushFrames(1);
  vi.spyOn(performance, 'now').mockReturnValue(1050);
  env.flushFrames(1);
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

describe('自动滚动（搬到 useReaderAutoScroll 的前置基线）', () => {
  test('1) 滚动态点开关 ⇒ 按帧 `scrollBy(0, px)`（步长随 dt 换算），再点一次即停', async () => {
    const { wrapper: w } = mountOverlay();
    await openStyleAnim(w);
    const { by } = armScroller(w);

    const sw = w.find('[data-style-autoscroll="on"]');
    expect(sw.attributes('aria-checked')).toBe('false');
    await sw.trigger('click');
    expect(w.find('[data-style-autoscroll="on"]').attributes('aria-checked')).toBe('true');

    pumpFrames();
    await w.vm.$nextTick();

    const frames = by.mock.calls as unknown as Array<[number, number]>;
    expect(frames.length).toBeGreaterThan(1); // 至少「记起点」+「真的滚」两帧
    // 速度 1 px/帧 @60fps，`dt = 50ms` 已到上限 ⇒ 步长 = 1 × 50/16.67 ≈ 3
    expect(frames.at(-1)![0]).toBe(0);
    expect(frames.at(-1)![1]).toBeCloseTo(3, 5);

    // 再点一次 ⇒ 停：`aria-checked` 回落，泵帧不再 scrollBy
    await w.find('[data-style-autoscroll="on"]').trigger('click');
    expect(w.find('[data-style-autoscroll="on"]').attributes('aria-checked')).toBe('false');
    const count = by.mock.calls.length;
    vi.spyOn(performance, 'now').mockReturnValue(2000);
    env.flushFrames(3);
    expect(by.mock.calls.length).toBe(count);
  });

  test('2) 速度档位 ⇒ 写 `yuedu.reader.autoscroll.speed`，且每帧步长跟着变大', async () => {
    const { wrapper: w } = mountOverlay();
    await openStyleAnim(w);
    const { by } = armScroller(w);

    await w.find('[data-style-autoscroll="speed"]').setValue('3');
    expect(localStorage.getItem(SPEED_KEY)).toBe('3');
    expect(w.find('.rd-style-autoscroll').text()).toContain('速度 3 px/帧');

    await w.find('[data-style-autoscroll="on"]').trigger('click');
    pumpFrames();
    const frames = by.mock.calls as unknown as Array<[number, number]>;
    expect(frames.at(-1)![1]).toBeCloseTo(9, 5); // 3 px/帧 × (50/16.67) = 9
  });

  test('3) 切到分页 ⇒ 自动停（rAF 撤掉，泵帧不再 scrollBy）', async () => {
    const { wrapper: w, r } = mountOverlay();
    await openStyleAnim(w);
    const { by } = armScroller(w);

    await w.find('[data-style-autoscroll="on"]').trigger('click');
    pumpFrames();
    expect(by.mock.calls.length).toBeGreaterThan(1);

    r.viewMode = 'paged';
    await w.vm.$nextTick();
    const on = w.find('[data-style-autoscroll="on"]');
    if (on.exists()) expect(on.attributes('aria-checked')).toBe('false');

    const count = by.mock.calls.length;
    vi.spyOn(performance, 'now').mockReturnValue(3000);
    env.flushFrames(3);
    await w.vm.$nextTick();
    expect(by.mock.calls.length).toBe(count);
  });

  test('4) 朗读开始 ⇒ 自动停（`al.isPlaying` 的 watch）', async () => {
    const { wrapper: w, al } = mountOverlay();
    await openStyleAnim(w);
    const { by } = armScroller(w);

    await w.find('[data-style-autoscroll="on"]').trigger('click');
    expect(w.find('[data-style-autoscroll="on"]').attributes('aria-checked')).toBe('true');

    al.state = 'playing';
    await w.vm.$nextTick();
    expect(w.find('[data-style-autoscroll="on"]').attributes('aria-checked')).toBe('false');

    const count = by.mock.calls.length;
    vi.spyOn(performance, 'now').mockReturnValue(4000);
    env.flushFrames(3);
    expect(by.mock.calls.length).toBe(count);
  });
});
