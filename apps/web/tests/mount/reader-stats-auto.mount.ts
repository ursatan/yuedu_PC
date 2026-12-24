// @vitest-environment jsdom
/**
 * **自动翻页会话 → 本地日桶**（`autoStatsRunning → settleAutoStats → addReadingMs`）的挂载级回归锁。
 *
 * 为什么还要这一份（R12 已有 `tests/read-stats-auto.test.ts`）：那 6 条只测纯函数
 * `settleAutoPageSession(startedAt, endedAt)`，**接线**完全没覆盖 —— 纯函数算对了，
 * 但只要 `autoStatsRunning` 的依赖漏一项、`settleAutoStats` 忘记 `addReadingMs`、
 * 或 `watch` 的 `immediate` 丢了，用户看到的就是「读了 40 分钟，统计里 0 分钟」，而且不报错。
 * 这里只锁**现状**（R12 已落地的「> 30s 整段计入」口径），不是新功能：
 *  · 20s 会话 ⇒ 日桶增量 0（没到门槛）；
 *  · 40s 会话 ⇒ 日桶增量 40,000ms（整段，不是只算超过 30s 的 10s）；
 *  · 会话中隐藏 10s ⇒ 隐藏段不落账，恢复后是**新会话**（短会话仍记 0）；
 *  · 会话中切章 ⇒ **不拆会话**（依赖里没有 `chapterIdx`）；
 *  · 关闭浮层 ⇒ **立即结算**并停表（不残留计时，不会等卸载才补账）。
 *
 * ## 为什么用挂载而不是纯函数
 * 结算时刻来自 `Date.now()`、落账走 `utils/read-stats.ts` 的 `localStorage` 日桶，
 * 会话边界来自 `watch` 对 computed 的响应 —— 这三段只有挂载才能一起证。
 *
 * ## 容差从哪来（±1s）
 * 假计时器把 `Date.now()` 推进得**精确**，但落账是一次性的：
 * `addReadingMs` 按 `Math.floor(ms / 1000)` 落**整秒**（见 `read-stats.ts`），
 * 会话起点是 `watch` 回调执行的时刻（click 之后的一个微任务），终点是 click 回调里的
 * `Date.now()` ⇒ 两次取值之间可能差 0~1ms，向下取整后表现为 ±1 秒。
 * 另外进入分页模式要泵若干帧（`enterPaged`），这段耗时属于**普通阅读**统计，
 * 所以每条用例都以「开自动翻页之后」的日桶为基线做差，不让它污染自动会话的增量。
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
const { autoPageInterval } = await import('../../src/utils/auto-page');
const { todaySec } = await import('../../src/utils/read-stats');

type ReaderStore = ReturnType<typeof useReaderStore>;

/** 样式面板替身：只渲染 `#anim` 插槽（自动翻页开关住在里面），`mode` 固定分页 */
const STYLE_PANEL_STUB = {
  data: () => ({ mode: 'paged' }),
  template: '<div class="rsp-stub"><slot name="anim" :mode="mode" /></div>',
};

const CHAPTERS = [
  { title: '第一章', payload: { url: 'u1' } },
  { title: '第二章', payload: { url: 'u2' } },
  { title: '第三章', payload: { url: 'u3' } },
];
/** 够多段 ⇒ 分页后不止一页，30s 那次自动翻页不会撞到章末（避免多引入一条「续章」路径） */
const LONG_PARAS = Array.from({ length: 40 }, (_, i) => `第 ${i + 1} 段正文内容，用来撑出多页。`);

let wrapper: VueWrapper | null = null;
let env: DomEnv;

function boot(): { wrapper: VueWrapper; r: ReaderStore } {
  const pinia = createPinia();
  setActivePinia(pinia);
  const r = useReaderStore();
  r.open = true;
  r.sourceId = 'src-1';
  r.viewMode = 'scroll';
  r.chapterIdx = 0;
  r.chapter = { title: '第一章', paragraphs: LONG_PARAS };
  r.detail = { id: 'book-1', title: '测试书', chapters: CHAPTERS };
  r.prefs.pageAnim = 1;
  const w = mount(ReaderOverlay, {
    shallow: true,
    global: { plugins: [pinia], stubs: { ReadStylePanel: STYLE_PANEL_STUB } },
    attachTo: document.body,
  });
  wrapper = w;
  return { wrapper: w, r };
}

/** 假计时器下排空在途重建：泵 rAF + 推进定时器 */
async function settle(w: VueWrapper, rounds = 20): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    env.flushFrames(3);
    await vi.advanceTimersByTimeAsync(20);
    await w.vm.$nextTick();
  }
}

/** 挂载后切分页（挂载时就是 paged 会踩 `isHtmlChapter` 的 TDZ，与既有基线同一做法） */
async function enterPaged(w: VueWrapper, r: ReaderStore): Promise<void> {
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

async function openStyleAnim(w: VueWrapper): Promise<void> {
  await w.find('.rd-more-wrap button').trigger('click');
  await w.find('.rd-more [data-more="style"]').trigger('click');
  expect(w.find('.rsp-stub').exists()).toBe(true);
}

/** 点开关（开/关都走它），并等 `watch` 落定 */
async function clickAutoPage(w: VueWrapper): Promise<void> {
  await w.find('[data-style-autopage="on"]').trigger('click');
  await w.vm.$nextTick();
}

function autoPageChecked(w: VueWrapper): string | undefined {
  return w.find('[data-style-autopage="on"]').attributes('aria-checked');
}

/** 建好「分页模式 + 样式面板打开」的现场，返回当页日桶秒数 */
async function setupPaged(): Promise<{ w: VueWrapper; r: ReaderStore }> {
  const { wrapper: w, r } = boot();
  await enterPaged(w, r);
  await openStyleAnim(w);
  return { w, r };
}

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  env = installDomEnv();
  env.setViewport(1280, 800);
  autoPageInterval.value = 30; // 最长档：会话内最多一次翻页，避免把翻页/续章噪声带进断言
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

describe('自动翻页会话 → 本地日桶（R12 口径的挂载级回归锁）', () => {
  test('1) 开自动翻页 20s 后停止 ⇒ 日桶增量 0（没到 30s 门槛）', async () => {
    const { w } = await setupPaged();
    await clickAutoPage(w);
    expect(autoPageChecked(w)).toBe('true');
    const base = todaySec();

    await vi.advanceTimersByTimeAsync(20_000);
    await clickAutoPage(w);
    expect(autoPageChecked(w)).toBe('false');

    expect(todaySec() - base).toBe(0);
  });

  test('2) 开自动翻页 40s 后停止 ⇒ 日桶增量 40,000ms（整段计入，±1s 容差见文件头）', async () => {
    const { w } = await setupPaged();
    await clickAutoPage(w);
    const base = todaySec();

    await vi.advanceTimersByTimeAsync(40_000);
    await clickAutoPage(w);

    const delta = todaySec() - base;
    expect(delta).toBeGreaterThanOrEqual(39);
    expect(delta).toBeLessThanOrEqual(41);
    expect(delta * 1000).toBe(40_000);
  });

  test('3) 会话中隐藏 10s 再恢复 ⇒ 隐藏段不落账，恢复起新会话（只记可见段）', async () => {
    const { w } = await setupPaged();
    await clickAutoPage(w);
    const base = todaySec();

    // 可见 40s（> 30s ⇒ 整段结算）
    await vi.advanceTimersByTimeAsync(40_000);

    const prevHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      await w.vm.$nextTick();
      expect(todaySec() - base).toBe(40);

      // 隐藏 10s：不产生会话（不计入）
      await vi.advanceTimersByTimeAsync(10_000);
      expect(todaySec() - base).toBe(40);

      // 恢复可见 ⇒ 起**新会话**；它只有几秒，≤ 30s ⇒ 仍记 0
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
      await w.vm.$nextTick();
      expect(autoPageChecked(w)).toBe('true');
      await vi.advanceTimersByTimeAsync(5_000);
      await clickAutoPage(w);
      expect(todaySec() - base).toBe(40);
    } finally {
      if (prevHidden) Object.defineProperty(document, 'hidden', prevHidden);
      else delete (document as unknown as Record<string, unknown>).hidden;
    }
  });

  test('4) 会话中切章不拆会话（20s + 切章 + 20s ⇒ 仍记 40s）', async () => {
    const { w, r } = await setupPaged();
    await clickAutoPage(w);
    const base = todaySec();

    await vi.advanceTimersByTimeAsync(20_000);

    // 切章：只换 store 里的当前章（与目录点击的落点一致），自动翻页开关必须保持开着
    r.chapterIdx = 1;
    r.chapter = { title: '第二章', paragraphs: LONG_PARAS };
    await w.vm.$nextTick();
    expect(autoPageChecked(w)).toBe('true');

    await vi.advanceTimersByTimeAsync(20_000);
    await clickAutoPage(w);

    const delta = todaySec() - base;
    expect(delta).toBeGreaterThanOrEqual(39);
    expect(delta).toBeLessThanOrEqual(41);
    expect(delta * 1000).toBe(40_000);
  });

  test('5) 关闭浮层（r.open=false）⇒ 立即结算并停表（不残留计时）', async () => {
    const { w, r } = await setupPaged();
    await clickAutoPage(w);
    const base = todaySec();

    await vi.advanceTimersByTimeAsync(40_000);
    const timersBefore = vi.getTimerCount();

    r.open = false;
    await w.vm.$nextTick();

    // 立即结算：不等卸载、不等下一次心跳
    expect(todaySec() - base).toBe(40);
    // 停表：`watch(r.open)` 会在同一次 flush 里 `stopAutoPage()`（清自动翻页计时器）。
    // 订阅/上报类计时器会随浮层卸载与结算各自增删，所以这里只锁「没有变多」——
    // 真正的停表证据是下面「再推进也绝不出现第二笔 40s 结算」。
    expect(vi.getTimerCount()).toBeLessThanOrEqual(timersBefore);

    // 再推进 10s：不会出现第二笔 40s 结算（剩余增量只可能来自普通阅读心跳，且 ≤ 10s）
    const afterClose = todaySec();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(todaySec() - afterClose).toBeLessThanOrEqual(10);
    expect(todaySec() - base).toBeLessThanOrEqual(50);
  });
});
