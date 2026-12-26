// @vitest-environment jsdom
/**
 * `ReaderOverlay.vue` 第 2~5 组的**挂载级基线**（REPORT §11.3 停手原因的补课）。
 *
 * 第 1 组（`useReaderSheet`）已在 `reader-overlay.mount.ts` 有基线；这里是准备往外搬的
 * 剩余 4 组各自「搬之前必须先能断言」的最小集合：
 *  · 第 2 组 目录（`useReaderChapters`）：章节数标题 / 正倒序 / 筛选空态三分 / 卷行 / 当前章
 *  · 第 3 组 滚动与翻页（`useReaderScroll`）：分页模式下点右侧 ⇒ 接下一章（`chOffset(1)`）
 *  · 第 4 组 键盘（`useReaderInput`）：→ 翻章、Enter 开目录、Esc 只退一层
 *  · 第 5 组 书签/标注（`useReaderMarks`）：空态文案、书签列表渲染、删除入参
 *
 * 能力补齐见 `./dom-env.ts`（ResizeObserver / 假几何 / 手动动画帧 / matchMedia / PointerEvent）。
 * 这里只锁**现有行为**：断言的都是用户看得见的文案、类名与 store 入参。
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

const CHAPTERS = [
  { title: '第一章 起始', payload: { url: 'u1' } },
  { title: '第二章 转折', payload: { url: 'u2' } },
  { title: '第三章 收束', payload: { url: 'u3' } },
];

/** 阅读态 + 目录面板打开（与 `reader-overlay.mount.ts` 同一手法：点标题栏「目录」） */
async function openToc(seed: (r: ReaderStore) => void = () => {}) {
  const ctx = mountOverlay((store) => {
    store.open = true;
    store.chapter = { title: '第一章 起始', paragraphs: ['正文'] };
    store.detail = { id: 'book-1', title: '测试书', chapters: CHAPTERS };
    seed(store);
  });
  const entry = ctx.wrapper.findAll('button').find((b) => b.text().includes('目录'));
  await entry!.trigger('click');
  return ctx;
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

describe('第 2 组 目录（useReaderChapters）基线', () => {
  test('1) 挂载即断言：目录标题带章节数「目录（3 章）」', async () => {
    const { wrapper: w } = await openToc();
    // 阅读态的目录在**侧栏**里：tab 文案就是「目录（N 章）」，与详情页内联标题同一份数据
    const tocTab = w.findAll('.rd-side-tab').find((b) => b.text().startsWith('目录'))!;
    expect(tocTab.text()).toBe('目录（3）');
    expect(w.findAll('.rd-toc .rd-ch').length).toBe(3);
  });

  test('2) 交互 payload：点「倒序」开关 ⇒ 列表整体反转（首项变末章）', async () => {
    const { wrapper: w } = await openToc();
    expect(w.findAll('.rd-toc .rd-ch')[0]!.text()).toContain('第一章 起始');
    await w.find('.rd-switch').trigger('click');
    const items = w.findAll('.rd-toc .rd-ch');
    expect(items[0]!.text()).toContain('第三章 收束');
    expect(items[2]!.text()).toContain('第一章 起始');
  });

  test('3) 筛选无命中 ⇒ 空态文案原样带筛选词', async () => {
    const { wrapper: w } = await openToc();
    await w.find('.rd-toc-filter').setValue('不存在的章');
    expect(w.findAll('.rd-toc .rd-ch').length).toBe(0);
    expect(w.find('.rd-toc .empty').text()).toBe('没有匹配「不存在的章」的章节');
  });

  test('4) `tocError` + 无章节 ⇒ 空态是「解析失败 + 原因」，不是静默空（`#161`）', async () => {
    const { wrapper: w } = await openToc((store) => {
      store.chapter = { title: '第一章', paragraphs: ['正文'] };
      store.detail = { id: 'book-1', title: '测试书', chapters: [], tocError: 'RULE_PARSE' };
    });
    // R53：`tocError` 里的引擎码要先翻人话（用户 2026-12-21：界面不许出现 `RULE_PARSE@parse` 这类内部串）
    expect(w.find('.rd-toc .empty').text()).toBe('目录解析失败：规则解析失败');
  });

  test('5) `tocError` + 有章节 ⇒ 一行轻提示「目录可能不全」，不占空态（`#769`）', async () => {
    const { wrapper: w } = await openToc((store) => {
      store.detail = { id: 'book-1', title: '测试书', chapters: CHAPTERS, tocError: 'PAGE_2_FAIL' };
    });
    expect(w.find('.rd-toc .empty').exists()).toBe(false);
    expect(w.find('.toc-warn').text()).toBe('目录可能不全：后续页请求失败');
  });

  test('6) 卷标题行渲染成 `.rd-vol`（不是可点的 `.rd-ch` 按钮）', async () => {
    const withVolume = [
      { title: '第一卷', isVolume: true, payload: {} },
      { title: '第一章', payload: { url: 'u1' } },
    ];
    const { wrapper: w } = await openToc((store) => {
      store.detail = { id: 'book-1', title: '测试书', chapters: withVolume };
    });
    expect(w.findAll('.rd-vol').length).toBe(1);
    expect(w.findAll('button.rd-ch').length).toBe(1);
  });

  test('7) 详情态（无正文）⇒ 当前章取书架进度 `lastReadIdx`，第 2 项高亮（`#294`）', () => {
    const { wrapper: w } = mountOverlay((store) => {
      store.open = true;
      store.chapter = null;
      store.detail = { id: 'book-1', title: '测试书', chapters: CHAPTERS };
      store.lastReadIdx = 1;
    });
    const items = w.findAll('.rd-toc .rd-ch');
    expect(items[1]!.classes()).toContain('is-cur');
    expect(items[0]!.classes()).not.toContain('is-cur');
  });
});

describe('第 3 组 滚动与翻页（useReaderScroll）基线', () => {
  test('1) 分页模式点正文右侧 ⇒ 页已到尾 ⇒ 接下一章：`chOffset(1)`（payload = 1）', async () => {
    const { wrapper: w, r } = mountOverlay((store) => {
      store.open = true;
      store.chapter = { title: '第一章', paragraphs: ['正文一', '正文二'] };
      store.detail = { id: 'book-1', title: '测试书', chapters: CHAPTERS };
    });
    // ⚠️ 必须在挂载**之后**切分页：挂载时就是 paged 会踩 `isHtmlChapter` 的 TDZ
    //   （`pagedActive` 在 368 行用到 3511 行的 `isHtmlChapter`，早期 watch 先读到它）。
    //   这是组件既有缺陷，不是本次测试引入的；基线不动它，只绕开。
    r.viewMode = 'paged';
    await w.vm.$nextTick();
    const body = w.find('.se-body');
    expect(body.exists()).toBe(true);
    // 假几何：正文格 800 宽 ⇒ clientX=700 落在右 12% ⇒ dir=+1（中间 0.38~0.62 是误触区）
    env.setSize(body.element, { width: 800, height: 600 });
    const spy = vi.spyOn(r, 'chOffset');
    await body.trigger('click', { clientX: 700 });
    expect(spy).toHaveBeenCalledWith(1);
  });

  test('2) 分页模式点正中间 ⇒ 不翻页（0.38~0.62 误触区，`#811`）', async () => {
    const { wrapper: w, r } = mountOverlay((store) => {
      store.open = true;
      store.chapter = { title: '第一章', paragraphs: ['正文一'] };
      store.detail = { id: 'book-1', title: '测试书', chapters: CHAPTERS };
    });
    r.viewMode = 'paged';
    await w.vm.$nextTick();
    const body = w.find('.se-body');
    env.setSize(body.element, { width: 800, height: 600 });
    const spy = vi.spyOn(r, 'chOffset');
    await body.trigger('click', { clientX: 400 });
    expect(spy).not.toHaveBeenCalled();
  });

  test('3) 详情态（无正文）点正文不翻页（分页偏好不适用于详情页，`#810`）', async () => {
    const { wrapper: w, r } = mountOverlay((store) => {
      store.open = true;
      store.chapter = null;
      store.detail = { id: 'book-1', title: '测试书', chapters: CHAPTERS };
    });
    r.viewMode = 'paged';
    await w.vm.$nextTick();
    const body = w.find('.se-body');
    env.setSize(body.element, { width: 800, height: 600 });
    const spy = vi.spyOn(r, 'chOffset');
    await body.trigger('click', { clientX: 700 });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('第 4 组 键盘（useReaderInput）基线', () => {
  test('1) 滚动模式按 → ⇒ 下一章：`chOffset(1)`', async () => {
    const { r } = mountOverlay((store) => {
      store.open = true;
      store.chapter = { title: '第一章', paragraphs: ['正文'] };
      store.detail = { id: 'book-1', title: '测试书', chapters: CHAPTERS };
      store.chapterIdx = 0;
    });
    const spy = vi.spyOn(r, 'chOffset');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(spy).toHaveBeenCalledWith(1);
  });

  test('2) 输入框里的按键不翻章（`INPUT` 早退）', () => {
    const { r } = mountOverlay((store) => {
      store.open = true;
      store.chapter = { title: '第一章', paragraphs: ['正文'] };
      store.detail = { id: 'book-1', title: '测试书', chapters: CHAPTERS };
      store.chapterIdx = 0;
    });
    const spy = vi.spyOn(r, 'chOffset');
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(spy).not.toHaveBeenCalled();
  });

  test('3) Enter ⇒ 打开目录面板（与点「☰」同一入口，`#1066`）', async () => {
    const { wrapper: w } = mountOverlay((store) => {
      store.open = true;
      store.chapter = { title: '第一章', paragraphs: ['正文'] };
      store.detail = { id: 'book-1', title: '测试书', chapters: CHAPTERS };
    });
    expect(w.find('.rd-toc').exists()).toBe(false);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await w.vm.$nextTick();
    expect(w.find('.rd-toc').exists()).toBe(true);
  });

  test('4) Esc 只退一层：目录开着时 Esc 关目录，不关浮层（`#459` 层级栈）', async () => {
    const { wrapper: w, r } = mountOverlay((store) => {
      store.open = true;
      store.chapter = { title: '第一章', paragraphs: ['正文'] };
      store.detail = { id: 'book-1', title: '测试书', chapters: CHAPTERS };
    });
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await w.vm.$nextTick();
    expect(w.find('.rd-toc').exists()).toBe(true);
    const closeSpy = vi.spyOn(r, 'close');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await w.vm.$nextTick();
    expect(w.find('.rd-toc').exists()).toBe(false);
    expect(r.open).toBe(true);
    expect(closeSpy).not.toHaveBeenCalled();
  });
});

describe('第 5 组 书签 / 标注（useReaderMarks）基线', () => {
  function bookmark(time: number, chapterName: string, content: string) {
    return {
      time, bookName: '测试书', chapterIndex: 0, chapterPos: 0, chapterName, content,
    } as never;
  }

  test('1) 挂载即断言：书签 tab 空态文案原样', async () => {
    const { wrapper: w } = await openToc();
    await w.findAll('.rd-side-tab').find((b) => b.text().includes('书签'))!.trigger('click');
    expect(w.find('.rd-bm-list .empty').text()).toBe('还没有书签。阅读时选中文字即可加入书签。');
  });

  test('2) 书签列表按时间倒序渲染，条目带章名与正文片段', async () => {
    const { wrapper: w } = await openToc((store) => {
      store.bookmarks.push(bookmark(1000, '第一章', '早的书签'), bookmark(2000, '第二章', '晚的书签'));
    });
    await w.findAll('.rd-side-tab').find((b) => b.text().includes('书签'))!.trigger('click');
    const rows = w.findAll('.rd-bm');
    expect(rows.length).toBe(2);
    expect(rows[0]!.find('.rd-bm-ch').text()).toBe('第二章');
    expect(rows[0]!.find('.rd-bm-text').text()).toBe('晚的书签');
  });

  test('3) 交互 payload：点「删除」⇒ `removeBookmark(time)` 收到该条时间戳', async () => {
    const { wrapper: w, r } = await openToc((store) => {
      store.bookmarks.push(bookmark(1234, '第一章', '待删'));
    });
    await w.findAll('.rd-side-tab').find((b) => b.text().includes('书签'))!.trigger('click');
    const spy = vi.spyOn(r, 'removeBookmark');
    const del = w.findAll('.rd-bm button').find((b) => b.text() === '删除')!;
    await del.trigger('click');
    expect(spy).toHaveBeenCalledWith(1234);
  });

  test('4) 标注 tab 空态文案原样', async () => {
    const { wrapper: w } = await openToc();
    await w.findAll('.rd-side-tab').find((b) => b.text().includes('标注'))!.trigger('click');
    expect(w.find('.rd-bm-list .empty').text()).toBe('还没有标注。阅读时选中文字即可高亮或写笔记。');
  });
});
