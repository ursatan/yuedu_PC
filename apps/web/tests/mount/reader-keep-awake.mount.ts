// @vitest-environment jsdom
/**
 * B8 **屏幕常亮**（Screen Wake Lock）的「进阅读就申请 / 退阅读就释放」契约基线。
 *
 * 为什么要先有它：组件里那一条
 * `watch(() => [r.open, keepAwakePref.value], …, { immediate: true })` 要搬到
 * `composables/useReaderKeepAwake.ts`。`utils/keep-awake.ts` 本体**不动**（获取/重取/释放
 * 的细节仍由它负责），本块只锁**调用时机与参数**：
 *  · 浮层打开 + 偏好开 ⇒ 申请（`setReaderAwake(true)`）；
 *  · 关浮层 ⇒ 释放（`setReaderAwake(false)`）；
 *  · 偏好关 ⇒ 始终释放，且 `immediate: true` 的**首次调用**也必须发生（挂载即结算一次）。
 *
 * 断言方式：把 `setReaderAwake` 换成 spy（模块其余部分用原实现），只观察外部可证的调用。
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

const { setAwake } = vi.hoisted(() => ({ setAwake: vi.fn() }));
vi.mock('../../src/utils/keep-awake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils/keep-awake')>();
  return { ...actual, setReaderAwake: setAwake };
});

const ReaderOverlay = (await import('../../src/components/ReaderOverlay.vue')).default;
const { useReaderStore } = await import('../../src/stores/reader');
const { keepAwakePref } = await import('../../src/utils/keep-awake');

type ReaderStore = ReturnType<typeof useReaderStore>;

let wrapper: VueWrapper | null = null;
let env: DomEnv;

function mountOverlay(open: boolean): { wrapper: VueWrapper; r: ReaderStore } {
  const pinia = createPinia();
  setActivePinia(pinia);
  const r = useReaderStore();
  r.open = open;
  r.sourceId = 'src-1';
  r.chapterIdx = 0;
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

beforeEach(() => {
  document.body.innerHTML = '';
  env = installDomEnv();
  env.setViewport(1280, 800);
  setAwake.mockClear();
  keepAwakePref.value = false;
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  vi.restoreAllMocks();
  env.restore();
  document.body.innerHTML = '';
  keepAwakePref.value = false;
});

describe('屏幕常亮（搬到 useReaderKeepAwake 的前置基线）', () => {
  test('1) 浮层打开 + 偏好开 ⇒ 申请一次常亮（含 immediate 首次调用）', async () => {
    keepAwakePref.value = true;
    mountOverlay(true);
    await Promise.resolve();

    expect(setAwake.mock.calls).toEqual([[true]]);
  });

  test('2) 关浮层 ⇒ 释放', async () => {
    keepAwakePref.value = true;
    const { wrapper: w, r } = mountOverlay(true);
    await Promise.resolve();
    expect(setAwake).toHaveBeenLastCalledWith(true);

    r.open = false;
    await w.vm.$nextTick();
    expect(setAwake).toHaveBeenLastCalledWith(false);
    expect(setAwake).toHaveBeenCalledTimes(2);
  });

  test('3) 偏好关 ⇒ 始终释放（挂载即调用一次 false）', async () => {
    keepAwakePref.value = false;
    const { wrapper: w } = mountOverlay(true); // 浮层开着，但用户没开常亮
    await Promise.resolve();
    expect(setAwake.mock.calls).toEqual([[false]]);

    // 运行中开偏好 ⇒ 申请；再关 ⇒ 释放（开关本身就是「立即生效」）
    keepAwakePref.value = true;
    await w.vm.$nextTick();
    expect(setAwake).toHaveBeenLastCalledWith(true);
    keepAwakePref.value = false;
    await w.vm.$nextTick();
    expect(setAwake).toHaveBeenLastCalledWith(false);
  });
});
