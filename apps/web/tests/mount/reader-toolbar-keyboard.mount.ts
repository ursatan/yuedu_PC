// @vitest-environment jsdom
/**
 * R17 P0-2：阅读器标题栏收起后**键盘可达性**的挂载级回归锁。
 *
 * ## 为什么要有这一组
 * `#806` `D8` 的收起 = `opacity:0` + `pointer-events:none` + `inert`，整棵 `.se-head` 不可聚焦。
 * 收起后键盘用户 Tab 不到「目录 / 样式 / 朗读 / 关闭」，而 `Esc` 已被「逐层关闭」占用
 * （本轮不动）。修法是在顶部热区加一枚透明、可聚焦的唤出按钮，三条契约缺一不可：
 *
 *  ① 收起后唤出控件**存在**且可聚焦（`tabindex="0"`）、可访问名正确（`aria-label`）；
 *  ② `focus` / `Enter` / `Space` / `click` 任一都能唤出标题栏（这里锁 `focus` 与 `Enter`）；
 *  ③ 收起时焦点**不能留在 `inert` 子树里**（留在里面等于键盘用户被锁在不可交互区）。
 *
 * 刻意不断言：CSS 的 `opacity` / `pointer-events`（jsdom 不计算样式）、桌面壳 IPC。
 * 也不改 `headAutoHide` 的 3 秒计时与 `inert` 语义 —— 这两条是本轮硬约束。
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

function mountOverlay() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const r = useReaderStore();
  r.open = true;
  r.sourceId = 'src-1';
  r.chapter = { title: '第一章', paragraphs: ['第一段正文', '第二段正文'] };
  r.detail = { id: 'book-1', title: '测试书', chapters: [{ title: '第一章', payload: { url: 'u1' } }] };
  const w = mount(ReaderOverlay, {
    shallow: true,
    global: { plugins: [pinia] },
    attachTo: document.body,
  });
  wrapper = w;
  return { wrapper: w, r };
}

/** 模拟「鼠标移出热区 3 秒」⇒ 标题栏收起（与既有 reader-toolbar.mount 同一路径） */
async function collapseHead(w: VueWrapper): Promise<void> {
  vi.useFakeTimers();
  await w.find('.rd-head-dock').trigger('mouseleave');
  vi.advanceTimersByTime(3001);
  await w.vm.$nextTick();
  await w.vm.$nextTick();
  vi.useRealTimers();
}

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  env = installDomEnv();
  env.setViewport(1280, 800);
  // 有 hover 的设备才启用「移出 3 秒收起」（触屏常显）
  env.setMedia('(hover: hover)', true);
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  vi.useRealTimers();
  env.restore();
  localStorage.clear();
});

describe('R17 P0-2 标题栏收起后的键盘出口', () => {
  test('① 收起后唤出控件存在：tabindex=0、aria-label="显示阅读工具栏"', async () => {
    const { wrapper: w } = mountOverlay();
    // 展开态：不起作用（v-show 隐藏），也不进 Tab 序
    expect(w.find('.rd-head-reveal').exists()).toBe(true);
    expect(w.find('.rd-head-reveal').isVisible()).toBe(false);

    await collapseHead(w);
    expect(w.find('.se-head').classes()).toContain('rd-head-hidden');

    const entry = w.find('.rd-head-reveal');
    expect(entry.exists()).toBe(true);
    expect(entry.isVisible()).toBe(true);
    expect(entry.attributes('tabindex')).toBe('0');
    expect(entry.attributes('aria-label')).toBe('显示阅读工具栏');
    expect(entry.attributes('type')).toBe('button');
  });

  test('② focus / Enter 都能唤出标题栏（收起类与 inert 同时消失）', async () => {
    const { wrapper: w } = mountOverlay();
    await collapseHead(w);
    expect(w.find('.se-head').classes()).toContain('rd-head-hidden');
    expect(w.find('.se-head').attributes('inert')).toBe('true');

    // focus：键盘 Tab 到唤出控件即展开
    ;(w.find('.rd-head-reveal').element as HTMLButtonElement).focus();
    await w.vm.$nextTick();
    await w.vm.$nextTick();
    expect(w.find('.se-head').classes()).not.toContain('rd-head-hidden');
    expect(w.find('.se-head').attributes('inert')).toBeUndefined();

    // 再收起一次（先把焦点移出标题栏 —— 焦点在标题栏里时收起会按 ③ 的规则把焦点交回唤出入口，
    // 那一瞬间就会重新展开，测不到 Enter 这条路径），这次用 Enter 唤出
    ;(document.activeElement as HTMLElement | null)?.blur();
    await collapseHead(w);
    expect(w.find('.se-head').classes()).toContain('rd-head-hidden');
    await w.find('.rd-head-reveal').trigger('keydown', { key: 'Enter' });
    await w.vm.$nextTick();
    expect(w.find('.se-head').classes()).not.toContain('rd-head-hidden');
    expect(w.find('.se-head').attributes('inert')).toBeUndefined();
  });

  test('③ 收起后焦点不在 inert 子树里（聚焦标题栏按钮再收起 ⇒ 焦点被交出）', async () => {
    const { wrapper: w } = mountOverlay();
    // 先让焦点落在标题栏里的一枚按钮上
    const headBtn = w.find('.se-head button').element as HTMLButtonElement;
    headBtn.focus();
    expect(document.activeElement).toBe(headBtn);

    await collapseHead(w);

    // 契约：`[inert]` 子树里不能有焦点；焦点也不能凭空掉到 body（那是键盘断头路）
    const inertHost = document.querySelector('[inert]');
    expect(inertHost === null || !inertHost.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
  });
});
