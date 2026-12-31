// @vitest-environment jsdom
/**
 * **工具条 / 顶栏状态**（`#221` 按钮固定 + `#806` `D8` 标题栏悬停显隐）的 DOM 契约基线。
 *
 * 为什么要先有它：这一组状态（`toolPins` / `moreOpen` / `toolSettingsOpen` / `miniPin` /
 * `lyricsFloatEnabled` / `headAutoHide` / `headHidden` …）要搬到 `composables/useReaderToolbar.ts`，
 * 而它们的对外表现**全在模板上与 localStorage 里**，jsdom 里只有这两处可观察量：
 *  · `yuedu.reader.toolbar.autohide` 缺键 ⇒ 默认 `true` ⇒ 阅读态标题栏初始常显、移出热区 3 秒后
 *    带 `rd-head-hidden` 收起（只切 opacity/`inert`，不改高度 —— 见 `headCollapsed` 上的纪律）；
 *  · `yuedu.reader.toolbar.pins` ⇒ 钉住的按钮才显示在标题栏；关掉的收进「更多」；
 *  · 「更多」菜单 / 「按钮显示设置」面板的挂载与卸载（`moreOpen` / `toolSettingsOpen`）。
 *
 * 不断言的部分：CSS 里的过渡与 `pointer-events`（jsdom 不算样式）、桌面壳 IPC（`isDesktop()` 恒 false）。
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

const AUTOHIDE_KEY = 'yuedu.reader.toolbar.autohide';
const PINS_KEY = 'yuedu.reader.toolbar.pins';
const MINI_PIN_KEY = 'yuedu.reader.mini.pin';

let wrapper: VueWrapper | null = null;
let env: DomEnv;

function mountOverlay(seed?: (r: ReaderStore) => void): { wrapper: VueWrapper; r: ReaderStore } {
  const pinia = createPinia();
  setActivePinia(pinia);
  const r = useReaderStore();
  r.open = true;
  r.sourceId = 'src-1';
  r.chapter = { title: '第一章', paragraphs: ['第一段正文', '第二段正文'] };
  r.detail = { id: 'book-1', title: '测试书', chapters: [{ title: '第一章', payload: { url: 'u1' } }] };
  seed?.(r);
  const w = mount(ReaderOverlay, {
    shallow: true,
    global: { plugins: [pinia] },
    attachTo: document.body,
  });
  wrapper = w;
  return { wrapper: w, r };
}

/** 打开「更多」→「按钮显示设置」（`toolSettingsOpen` 的面板在 `rd-more-setting` 里） */
async function openToolSettings(w: VueWrapper): Promise<void> {
  await w.find('.rd-more-wrap button').trigger('click');
  await w.find('.rd-more-setting').trigger('click');
  expect(w.find('.rd-toolset-mask').exists()).toBe(true);
}

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  env = installDomEnv();
  env.setViewport(1280, 800);
  // 有 hover 的设备：标题栏才启用「移出 3 秒收起」（触屏常显）
  env.setMedia('(hover: hover)', true);
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  vi.useRealTimers();
  env.restore();
  localStorage.clear();
});

describe('工具条 / 顶栏状态（搬到 useReaderToolbar 的前置基线）', () => {
  test('1) 缺键 ⇒ 自动收起默认开启；阅读态初始常显，移出热区 3 秒后带 `rd-head-hidden` 收起', async () => {
    const { wrapper: w } = mountOverlay();
    expect(localStorage.getItem(AUTOHIDE_KEY)).toBeNull();

    // 初始常显：`rd-head-open` 在、`rd-head-hidden` 不在、也没有 `inert`
    expect(w.find('.rd-head-dock').classes()).toContain('rd-head-open');
    expect(w.find('.se-head').classes()).not.toContain('rd-head-hidden');
    expect(w.find('.se-head').attributes('inert')).toBeUndefined();

    vi.useFakeTimers();
    await w.find('.rd-head-dock').trigger('mouseleave');
    // 3 秒内还在（延迟常量 `HEAD_HIDE_DELAY = 3000`）
    vi.advanceTimersByTime(2999);
    await w.vm.$nextTick();
    expect(w.find('.se-head').classes()).not.toContain('rd-head-hidden');

    vi.advanceTimersByTime(1);
    await w.vm.$nextTick();
    expect(w.find('.se-head').classes()).toContain('rd-head-hidden');
    expect(w.find('.rd-head-dock').classes()).not.toContain('rd-head-open');
    expect(w.find('.se-head').attributes('inert')).toBe('true');
    vi.useRealTimers();

    // 移入热区 ⇒ 立刻露出（`revealHead`）
    await w.find('.rd-head-dock').trigger('mouseenter');
    expect(w.find('.se-head').classes()).not.toContain('rd-head-hidden');
  });

  test('2) 关掉自动收起开关 ⇒ 写 `yuedu.reader.toolbar.autohide=0`，且标题栏不再收起', async () => {
    const { wrapper: w } = mountOverlay();
    await openToolSettings(w);

    const sw = w.find('[data-toolset="headAutoHide"]');
    expect(sw.attributes('aria-checked')).toBe('true'); // 缺键 = 默认开
    await sw.trigger('click');
    expect(localStorage.getItem(AUTOHIDE_KEY)).toBe('0');
    expect(w.find('[data-toolset="headAutoHide"]').attributes('aria-checked')).toBe('false');

    vi.useFakeTimers();
    await w.find('.rd-head-dock').trigger('mouseleave');
    vi.advanceTimersByTime(5000);
    await w.vm.$nextTick();
    expect(w.find('.se-head').classes()).not.toContain('rd-head-hidden');
    vi.useRealTimers();
  });

  test('3) 「更多」按钮 ⇒ 菜单挂载/卸载（`moreOpen`），且 📌 只钉在常显按钮上', async () => {
    const { wrapper: w } = mountOverlay();
    expect(w.find('.rd-more').exists()).toBe(false);

    const moreBtn = w.findAll('button').find((b) => b.text().includes('更多'))!;
    await moreBtn.trigger('click');
    const menu = w.find('.rd-more');
    expect(menu.exists()).toBe(true);

    // 默认钉住的是 刷新/朗读/搜索/样式（`DEFAULT_PINS`）⇒ 前四项之外的没有 📌
    expect(w.find('.rd-more [data-more="refresh"] .rd-more-pin').exists()).toBe(true);
    expect(w.find('.rd-more [data-more="cache"] .rd-more-pin').exists()).toBe(false);

    await moreBtn.trigger('click');
    expect(w.find('.rd-more').exists()).toBe(false);
  });

  test('4) 钉住「缓存」⇒ `yuedu.reader.toolbar.pins` 落盘 + 标题栏多出该按钮', async () => {
    const { wrapper: w } = mountOverlay();
    expect(w.findAll('button').some((b) => b.text().includes('缓存'))).toBe(false);

    await openToolSettings(w);
    await w.find('[data-toolset="cache"]').trigger('click');

    const saved = JSON.parse(localStorage.getItem(PINS_KEY) ?? '{}') as Record<string, boolean>;
    expect(saved.cache).toBe(true);
    expect(w.find('[data-toolset="cache"]').attributes('aria-checked')).toBe('true');

    // 面板关掉后，标题栏上出现「⬇ 缓存」（`pinnedTools` 只按 `toolPins` 过滤）
    await w.find('.rd-toolset-x').trigger('click');
    expect(w.find('.rd-toolset-mask').exists()).toBe(false);
    expect(w.findAll('.se-head button').some((b) => b.text().includes('缓存'))).toBe(true);
  });

  test('5) 钉住「小窗阅读」⇒ `yuedu.reader.mini.pin=1` + 标题栏出现 `data-small-toggle`', async () => {
    const { wrapper: w } = mountOverlay();
    expect(w.find('[data-small-toggle]').exists()).toBe(false);

    await openToolSettings(w);
    await w.find('[data-toolset="miniPin"]').trigger('click');
    expect(localStorage.getItem(MINI_PIN_KEY)).toBe('1');

    await w.find('.rd-toolset-x').trigger('click');
    expect(w.find('[data-small-toggle]').exists()).toBe(true);
  });
});
