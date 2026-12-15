// @vitest-environment jsdom
/**
 * `ReaderOverlay.vue` **挂载级基线**（REPORT §7.1 的前置）。
 *
 * 为什么先要这一层：这个组件 1.07 万行、零 props（状态全在 pinia `reader` store），
 * 后续要按 6 组 composables 往外搬。搬之前必须能「挂起来就断言」——
 * 否则任何一次搬移都只能靠人眼，回归了也不知道。
 *
 * 本文件只锁**现有行为**（不新增功能、不改文案）：
 *  · 6 条「挂载即断言」：开/关、详情态、阅读态、标题文案、目录按钮、关闭按钮；
 *  · 3 条「交互 payload」：点目录项 → `openChapter` 的入参；点关闭 → `reset()`；目录筛选 → 列表收窄。
 *
 * 隔离手段（都只为让 jsdom 能挂起来，不改变被断言的逻辑）：
 *  · `vue-router` 只用到 `useRouter().push` ⇒ 直接替身；
 *  · IndexedDB 相关（章节缓存 / 音频缓存）在 jsdom 里不可用 ⇒ 替身成空实现；
 *  · 子组件用 `shallow` 打桩（它们的表现不在本次基线范围内）。
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { VueWrapper } from '@vue/test-utils';

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));

// jsdom 没有 IndexedDB：章节缓存（`#489` 云朵标记）与音频缓存都替身成空实现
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

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
});

describe('ReaderOverlay 挂载即断言（行为基线）', () => {
  test('1) 关闭态：不渲染面板（根节点 `div.se-mask` 不存在）', () => {
    const { wrapper: w } = mountOverlay((r) => { r.open = false; });
    expect(w.find('.se-mask').exists()).toBe(false);
  });

  test('2) 打开 + 无正文：渲染详情态遮罩（`se-mask-detail`）', () => {
    const { wrapper: w } = mountOverlay((r) => {
      r.open = true;
      r.chapter = null;
    });
    const mask = w.find('.se-mask');
    expect(mask.exists()).toBe(true);
    expect(mask.classes()).toContain('se-mask-detail');
    expect(mask.classes()).not.toContain('rd-view');
  });

  test('3) 详情态标题栏固定文案「书籍详情」（书名/作者在信息区，不在标题栏）', () => {
    const { wrapper: w } = mountOverlay((r) => {
      r.open = true;
      r.chapter = null;
      r.detail = { title: '测试书', subtitle: '测试作者' };
    });
    expect(w.find('.se-head').text()).toContain('书籍详情');
    expect(w.find('.se-head').text()).not.toContain('测试书');
  });

  test('4) 阅读态：遮罩带 `rd-view`（阅读配色/背景只在阅读态生效，详情态不吃阅读配色）', () => {
    const { wrapper: w } = mountOverlay((r) => {
      r.open = true;
      r.chapter = { title: '第一章', paragraphs: ['正文'] };
    });
    const mask = w.find('.se-mask');
    expect(mask.classes()).toContain('rd-view');
    expect(mask.classes()).not.toContain('se-mask-detail');
  });

  test('5) 阅读态标题栏有「目录 / 书签」入口（openSide("toc")）', () => {
    const { wrapper: w } = mountOverlay((r) => {
      r.open = true;
      r.chapter = { title: '第一章', paragraphs: ['正文'] };
    });
    const tocBtn = w.findAll('button').find((b) => b.text().includes('目录'));
    expect(tocBtn, '阅读态必须有目录入口').toBeTruthy();
    expect(tocBtn!.attributes('title') ?? '').toContain('目录 / 书签');
  });

  test('6) 关闭按钮存在且是「退最上层」的唯一按钮入口（`data-small-close`）', () => {
    const { wrapper: w } = mountOverlay((r) => {
      r.open = true;
      r.chapter = { title: '第一章', paragraphs: ['正文'] };
    });
    const closeBtn = w.find('button[data-small-close]');
    expect(closeBtn.exists()).toBe(true);
    expect(closeBtn.text()).toBe('关闭');
  });
});

describe('ReaderOverlay 交互 payload（行为基线）', () => {
  test('1) 点目录项 ⇒ openChapter 收到 `{ title, payload }`（payload 原样透传，不换形）', async () => {
    const chapters = [
      { title: '第一章', payload: { url: 'https://example.com/1' } },
      { title: '第二章', payload: { url: 'https://example.com/2' } },
    ];
    const { wrapper: w, r } = mountOverlay((store) => {
      store.open = true;
      store.chapter = { title: '第一章', paragraphs: ['正文'] };
      store.detail = { id: 'book-1', title: '测试书', chapters };
    });
    const spy = vi.spyOn(r, 'openChapter').mockResolvedValue(undefined as never);
    // 打开右侧目录（模板里同一个 `openSide('toc')`）
    const tocEntry = w.findAll('button').find((b) => b.text().includes('目录'))!;
    await tocEntry.trigger('click');
    const items = w.findAll('.rd-toc .rd-ch');
    expect(items.length).toBe(2);
    await items[1]!.trigger('click');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith({ title: '第二章', payload: { url: 'https://example.com/2' } });
  });

  test('2) 已在书架的书写正文时点关闭 ⇒ 退一层（`reset()` 回详情，不整关）', async () => {
    const { wrapper: w, r } = mountOverlay((store) => {
      store.open = true;
      store.chapter = { title: '第一章', paragraphs: ['正文'] };
      store.detail = { id: 'book-1', title: '测试书', chapters: [{ title: '第一章', payload: { url: 'u1' } }] };
    });
    // 已在书架 ⇒ 不弹 `#490`「是否加入书架」，直接走 `closeTopLayer` 的退层语义
    r.shelf.push({ key: r.currentKey, title: '测试书', notShelf: false } as never);
    const resetSpy = vi.spyOn(r, 'reset');
    const closeSpy = vi.spyOn(r, 'close');
    await w.find('button[data-small-close]').trigger('click');
    expect(resetSpy).toHaveBeenCalledTimes(1);
    expect(closeSpy).not.toHaveBeenCalled();
    expect(r.open).toBe(true);
    expect(r.chapter).toBe(null);
  });

  test('3) 目录筛选框输入 ⇒ 列表按显示层标题收窄（筛选串原样参与匹配）', async () => {
    const chapters = [
      { title: '第一章 起始', payload: { url: 'https://example.com/1' } },
      { title: '第二章 转折', payload: { url: 'https://example.com/2' } },
      { title: '番外 后记', payload: { url: 'https://example.com/3' } },
    ];
    const { wrapper: w } = mountOverlay((store) => {
      store.open = true;
      store.chapter = { title: '第一章 起始', paragraphs: ['正文'] };
      store.detail = { id: 'book-1', title: '测试书', chapters };
    });
    const tocEntry = w.findAll('button').find((b) => b.text().includes('目录'))!;
    await tocEntry.trigger('click');
    expect(w.findAll('.rd-toc .rd-ch').length).toBe(3);
    const filter = w.find('.rd-toc-filter');
    expect(filter.exists()).toBe(true);
    await filter.setValue('第二章');
    const left = w.findAll('.rd-toc .rd-ch');
    expect(left.length).toBe(1);
    expect(left[0]!.text()).toContain('第二章 转折');
  });
});
