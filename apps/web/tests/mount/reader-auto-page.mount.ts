// @vitest-environment jsdom
/**
 * B8 **自动翻页**（分页模式）的 DOM / 定时器契约基线。
 *
 * 为什么要先有它：`autoPageOn` / `autoPageTimer` / `clearAutoPageTimer` / `stopAutoPage` /
 * `scheduleAutoPage` / `tickAutoPage` / `toggleAutoPage` 与卸载清表要整体搬到
 * `composables/useReaderAutoPage.ts`，而它们几乎全是「定时器 + 状态机」的时序代码。
 * jsdom 里没有真实渲染，能稳定锁住的只有**到点之后的可观察结果**：
 *  · 开关只认分页模式；非分页时不开，并给出**逐字**的 warn 文案；
 *  · 到点翻**一页**（不是一档连翻多页）；页表测量中 ⇒ **顺延一档**、不叠加翻页；
 *  · 标签页隐藏 ⇒ 停；末章末页 ⇒ 停 + 逐字提示；卸载 ⇒ 计时器被清（不再触发）。
 *
 * ⚠️ 非分页用例里按钮带 `disabled`（`!pagedActive`）：真实用户点不动，但 `toggleAutoPage()`
 *   的判定仍是可观察行为 —— 这里用 `dispatchEvent` 直接投递 click 来锁住那段文案与「不开」。
 *   只有这一处绕过 `disabled`，其余用例都走真实点击。
 *
 * ⚠️ 假计时器下 `measureChapterPages` 的 rAF 分片不会自己跑 ⇒ 进入分页后要「泵帧 + 推进定时器」
 *   把「字体晚到 / 尺寸变化」触发的补建排空，否则用例会从 `measuring` 状态开始（第 4 条除外，
 *   它是故意把测量挂住的）。
 *
 * 不断言的部分：真实的翻页动画（jsdom 不渲染）、真实墙钟（一律假计时器）。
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

/** 页表测量闸门：`hold.on` 时把 `measureChapterPages` 挂住，用来制造「测量中」 */
const { hold } = vi.hoisted(() => ({ hold: { on: false, pending: [] as Array<() => void> } }));
vi.mock('../../src/utils/paged-layout', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils/paged-layout')>();
  return {
    ...actual,
    measureChapterPages: async (input: Parameters<typeof actual.measureChapterPages>[0]) => {
      if (hold.on) await new Promise<void>((res) => { hold.pending.push(res); });
      return actual.measureChapterPages(input);
    },
  };
});

const ReaderOverlay = (await import('../../src/components/ReaderOverlay.vue')).default;
const { useReaderStore } = await import('../../src/stores/reader');
const { useToasts } = await import('../../src/toast');
const { autoPageInterval } = await import('../../src/utils/auto-page');

type ReaderStore = ReturnType<typeof useReaderStore>;

/** 样式面板替身：只渲染 `#anim` 插槽，`mode` 由用例指定（真实面板按 `viewMode` 算） */
let panelMode: 'scroll' | 'paged' = 'scroll';
const STYLE_PANEL_STUB = {
  data: () => ({ mode: panelMode }),
  template: '<div class="rsp-stub"><slot name="anim" :mode="mode" /></div>',
};

const CHAPTERS_ONE = [{ title: '第一章', payload: { url: 'u1' } }];

let wrapper: VueWrapper | null = null;
let env: DomEnv;

function mountOverlay(viewMode: 'scroll' | 'paged'): { wrapper: VueWrapper; r: ReaderStore } {
  const pinia = createPinia();
  setActivePinia(pinia);
  const r = useReaderStore();
  r.open = true;
  r.sourceId = 'src-1';
  r.viewMode = viewMode;
  r.chapterIdx = 0; // 单章书的最后一章（`-1` 会被 `tickAutoPage` 当成「还有下一章」）
  r.chapter = { title: '第一章', paragraphs: ['第一段正文', '第二段正文', '第三段正文'] };
  r.detail = { id: 'book-1', title: '测试书', chapters: CHAPTERS_ONE };
  const w = mount(ReaderOverlay, {
    shallow: true,
    global: { plugins: [pinia], stubs: { ReadStylePanel: STYLE_PANEL_STUB } },
    attachTo: document.body,
  });
  wrapper = w;
  return { wrapper: w, r };
}

async function openStyleAnim(w: VueWrapper): Promise<void> {
  await w.find('.rd-more-wrap button').trigger('click');
  await w.find('.rd-more [data-more="style"]').trigger('click');
  expect(w.find('.rsp-stub').exists()).toBe(true);
}

/** 假计时器下排空在途重建：泵 rAF + 推进定时器 */
async function settle(w: VueWrapper, rounds = 20): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    env.flushFrames(3);
    await vi.advanceTimersByTimeAsync(20);
    await w.vm.$nextTick();
  }
}

/** 挂载后切分页（挂载时就是 paged 会踩 `isHtmlChapter` 的 TDZ） */
async function enterPaged(w: VueWrapper, r: ReaderStore): Promise<void> {
  r.prefs.pageAnim = 1;
  r.viewMode = 'paged';
  await w.vm.$nextTick();
  for (let i = 0; i < 200; i += 1) {
    env.flushFrames(3);
    await vi.advanceTimersByTimeAsync(20);
    await w.vm.$nextTick();
    if (!w.find('.se-paged-wait').exists() && w.findAll('.se-paged-page').length > 0) {
      await settle(w);
      return;
    }
  }
  throw new Error('分页布局未就绪（基线无法建立）');
}

function pageLabel(w: VueWrapper): string {
  return w.find('[data-page-label]').text().trim();
}

function totalPages(w: VueWrapper): number {
  return Number(pageLabel(w).split('/')[1]!.trim());
}

function currentPage(w: VueWrapper): number {
  return Number(w.find('.se-paged-page.se-paged-current').attributes('data-page'));
}

function toastTexts(): string[] {
  return useToasts().items.value.map((t) => `${t.level}:${t.text}`);
}

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  env = installDomEnv();
  env.setViewport(1280, 800);
  autoPageInterval.value = 4; // 最短档，推进量可预期
  panelMode = 'scroll';
  hold.on = false;
  hold.pending.length = 0;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  env.restore();
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('自动翻页（搬到 useReaderAutoPage 的前置基线）', () => {
  test('1) 非分页模式开 ⇒ 不开，且给逐字 warn 文案', async () => {
    panelMode = 'paged'; // 面板停在「分页」子 Tab，但阅读器仍是滚动模式
    const { wrapper: w } = mountOverlay('scroll');
    await openStyleAnim(w);

    const btn = w.find('[data-style-autopage="on"]');
    expect(btn.exists()).toBe(true);
    expect(btn.attributes('aria-checked')).toBe('false');
    expect(btn.attributes('disabled')).toBeDefined();

    useToasts().items.value = [];
    btn.element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await w.vm.$nextTick();

    expect(btn.attributes('aria-checked')).toBe('false');
    expect(toastTexts()).toContain('warn:自动翻页只在分页模式下可用');
  });

  test('2) 分页模式开 ⇒ `autoPageOn === true`（开关 aria-checked 同步）', async () => {
    panelMode = 'paged';
    const { wrapper: w, r } = mountOverlay('scroll');
    await enterPaged(w, r);
    await openStyleAnim(w);

    const btn = w.find('[data-style-autopage="on"]');
    expect(btn.attributes('disabled')).toBeUndefined();
    expect(btn.attributes('aria-checked')).toBe('false');

    await btn.trigger('click');
    expect(w.find('[data-style-autopage="on"]').attributes('aria-checked')).toBe('true');
  });

  test('3) 到点只翻一页（假计时器推进一档）', async () => {
    panelMode = 'paged';
    const { wrapper: w, r } = mountOverlay('scroll');
    await enterPaged(w, r);
    await openStyleAnim(w);
    const total = totalPages(w);
    expect(total).toBeGreaterThanOrEqual(2);
    expect(pageLabel(w)).toBe(`1 / ${total}`);

    await w.find('[data-style-autopage="on"]').trigger('click');
    // 差 1ms 不翻
    await vi.advanceTimersByTimeAsync(autoPageInterval.value * 1000 - 1);
    expect(currentPage(w)).toBe(1);
    // 到点 ⇒ 恰好 +1（不是一档连翻）
    await vi.advanceTimersByTimeAsync(1);
    await w.vm.$nextTick();
    expect(currentPage(w)).toBe(2);
    expect(pageLabel(w)).toBe(`2 / ${total}`);
  });

  test('4) 页表测量中 ⇒ 顺延一档、不叠加翻页', async () => {
    panelMode = 'paged';
    const { wrapper: w, r } = mountOverlay('scroll');
    await enterPaged(w, r);
    await openStyleAnim(w);

    await w.find('[data-style-autopage="on"]').trigger('click');

    // 把下一轮重建挂住 ⇒ `paged.measuring` 为真（旧页表仍 ready）
    hold.on = true;
    r.prefs.textSize = Number(r.prefs.textSize ?? 20) + 4; // 排版签名变了才会真重建（否则命中缓存不算测量）
    await w.vm.$nextTick();
    env.fireResize();
    await vi.advanceTimersByTimeAsync(200);
    await w.vm.$nextTick();

    // 到点两档都不翻页（顺延），也没累加成「停了」
    await vi.advanceTimersByTimeAsync(autoPageInterval.value * 1000);
    await w.vm.$nextTick();
    expect(currentPage(w)).toBe(1);
    await vi.advanceTimersByTimeAsync(autoPageInterval.value * 1000);
    await w.vm.$nextTick();
    expect(currentPage(w)).toBe(1);
    expect(w.find('[data-style-autopage="on"]').attributes('aria-checked')).toBe('true');

    // 放行测量 ⇒ 下一档只翻一页（顺延的那一档没有被叠加）
    for (const res of hold.pending.splice(0)) res();
    hold.on = false;
    await vi.advanceTimersByTimeAsync(0);
    await w.vm.$nextTick();
    await vi.advanceTimersByTimeAsync(autoPageInterval.value * 1000);
    await w.vm.$nextTick();
    expect(currentPage(w)).toBe(2);
  });

  test('5) 标签页隐藏 ⇒ 停（不再翻页，开关回落）', async () => {
    panelMode = 'paged';
    const { wrapper: w, r } = mountOverlay('scroll');
    await enterPaged(w, r);
    await openStyleAnim(w);
    await w.find('[data-style-autopage="on"]').trigger('click');
    expect(w.find('[data-style-autopage="on"]').attributes('aria-checked')).toBe('true');

    const prev = Object.getOwnPropertyDescriptor(document, 'hidden');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    try {
      await vi.advanceTimersByTimeAsync(autoPageInterval.value * 1000);
      await w.vm.$nextTick();
      expect(currentPage(w)).toBe(1);
      expect(w.find('[data-style-autopage="on"]').attributes('aria-checked')).toBe('false');
      // 停就是真停：再推进两档也不翻
      await vi.advanceTimersByTimeAsync(autoPageInterval.value * 2000);
      await w.vm.$nextTick();
      expect(currentPage(w)).toBe(1);
    } finally {
      if (prev) Object.defineProperty(document, 'hidden', prev);
      else delete (document as unknown as Record<string, unknown>).hidden;
    }
  });

  test('6) 末章末页 ⇒ 停 + 逐字提示；卸载 ⇒ 计时器被清（不再触发）', async () => {
    panelMode = 'paged';
    const { wrapper: w, r } = mountOverlay('scroll');
    await enterPaged(w, r);
    await openStyleAnim(w);

    // 翻到最后一页（单章 = 全书最后一章）
    while (currentPage(w) < totalPages(w)) {
      await w.find('[data-page-next]').trigger('click');
      await w.vm.$nextTick();
    }
    const last = currentPage(w);
    await settle(w);

    useToasts().items.value = [];
    await w.find('[data-style-autopage="on"]').trigger('click');
    await vi.advanceTimersByTimeAsync(autoPageInterval.value * 1000);
    await w.vm.$nextTick();

    expect(w.find('[data-style-autopage="on"]').attributes('aria-checked')).toBe('false');
    expect(currentPage(w)).toBe(last);
    expect(toastTexts()).toContain('info:已到全书末尾，自动翻页停止');

    // 再开一次 → 卸载：计时器必须被清掉
    await w.find('[data-style-autopage="on"]').trigger('click');
    expect(w.find('[data-style-autopage="on"]').attributes('aria-checked')).toBe('true');
    useToasts().items.value = [];
    const timersBefore = vi.getTimerCount();
    w.unmount();
    wrapper = null;
    // 若计时器没被清，4 秒后会在「末章末页」再触发一次 ⇒ 冒出一条提示
    await vi.advanceTimersByTimeAsync(autoPageInterval.value * 2000);
    expect(vi.getTimerCount()).toBeLessThan(timersBefore);
    expect(toastTexts()).toHaveLength(0);
  });
});
