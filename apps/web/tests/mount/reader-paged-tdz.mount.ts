// @vitest-environment jsdom
/**
 * TDZ 回归基线：**挂载时已经是分页档**（`viewMode === 'paged'`）+ 章节已就绪。
 *
 * 修复前的症状：`useReaderCurl` 在 setup 期注册
 * `watch(() => [pageAnim.value, pagedActive.value], …)`，watch 注册时会**立刻求值**一次 source，
 * 于是读到 `pagedActive`（`ReaderOverlay.vue` 中比 `isHtmlChapter` 更早声明），
 * 而 `isHtmlChapter` 还在 TDZ ⇒ `ReferenceError: Cannot access 'isHtmlChapter' before initialization`
 * ⇒ 整个阅读器挂载失败（白屏）。
 *
 * 短路条件解释了为什么平时看不出来：`pagedActive = isPaged && !!r.chapter && …`。
 * 挂载时才加载章节（`r.chapter` 为空）⇒ 读不到 `isHtmlChapter` ⇒ 不炸。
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

/** 章节已就绪 + 偏好已是分页档 ⇒ 命中 TDZ 的短路条件 */
function seedPagedWithChapter(r: ReaderStore): void {
  r.open = true;
  r.sourceId = 'src-1';
  r.chapter = { title: '第一章', paragraphs: ['第一段正文', '第二段正文', '第三段正文'] };
  r.detail = { id: 'book-1', title: '测试书', chapters: CHAPTERS };
  r.viewMode = 'paged';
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

describe('挂载即分页档（TDZ 回归）', () => {
  test('1) 章节已就绪时挂载不抛 ReferenceError', () => {
    expect(() => mountOverlay(seedPagedWithChapter)).not.toThrow();
    expect(wrapper).not.toBeNull();
    expect(document.body.innerHTML.length).toBeGreaterThan(0);
  });

  test('2) 挂载后切回滚动档不抛（watch 仍然生效）', async () => {
    const { wrapper: w, r } = mountOverlay(seedPagedWithChapter);
    r.viewMode = 'scroll';
    await w.vm.$nextTick();
    expect(w.find('.rd-overlay').exists() || document.body.innerHTML.length > 0).toBe(true);
  });
});
