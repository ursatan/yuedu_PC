// @vitest-environment jsdom
/**
 * `#R14` **正文 `<iframe>` 的 `sandbox` 属性回归锁**（用户 2026-12-17 定稿：只锁现状，不调值）。
 *
 * 为什么值不能动（任务书 §5.1）：
 *  · **不加 `allow-same-origin`**：`srcdoc` 子文档一旦拿到它就会**继承父页 origin**，等于把
 *    「源站页面」当可信同源 —— 它能读本仓 `localStorage`、能直调 `/api/*`（含 `#154` 收紧前的
 *    所有面）。`allow-scripts` + `allow-same-origin` 同时给时，沙箱**形同不存在**；
 *  · **不删 `allow-popups`**：源站 `target=_blank` 的「打开原站/下载」会失效（`#446` 实测教训）。
 *
 * 断言只看**外部可证**的属性串：含 `allow-scripts`，不含
 * `allow-same-origin` / `allow-top-navigation` / `allow-modals`。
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
vi.mock('../../src/utils/web-doc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils/web-doc')>();
  return { ...actual, fetchWebPage: async () => ({ raw: '', doc: '' }) };
});

const ReaderOverlay = (await import('../../src/components/ReaderOverlay.vue')).default;
const { useReaderStore } = await import('../../src/stores/reader');

let wrapper: VueWrapper | null = null;
let env: DomEnv;

beforeEach(() => {
  document.body.innerHTML = '';
  env = installDomEnv();
  env.setViewport(1280, 800);
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  env.restore();
  document.body.innerHTML = '';
});

describe('正文 iframe 的 sandbox（#R14 只加锁，不改值）', () => {
  test('含 allow-scripts；不含 allow-same-origin / allow-top-navigation / allow-modals', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const r = useReaderStore();
    r.open = true;
    r.sourceId = 'src-sandbox';
    r.viewMode = 'scroll';
    r.chapterIdx = 0;
    r.chapter = { title: '第一章', html: '<p>正文</p>', htmlBaseUrl: 'https://book.example/ch1' };
    r.detail = { id: 'book-sandbox', title: '测试书', chapters: [{ title: '第一章', payload: { url: 'https://book.example/ch1' } }] };
    wrapper = mount(ReaderOverlay, { shallow: true, global: { plugins: [pinia] }, attachTo: document.body });
    await wrapper.vm.$nextTick();

    const frame = wrapper.find('iframe.rd-html-frame');
    expect(frame.exists()).toBe(true);
    const attrs = String(frame.attributes('sandbox') ?? '');
    const flags = attrs.split(/\s+/).filter(Boolean);

    expect(flags).toContain('allow-scripts');
    expect(flags).not.toContain('allow-same-origin');
    expect(flags).not.toContain('allow-top-navigation');
    expect(flags).not.toContain('allow-modals');
    // 现状里必须保留的（源站「打开原站 / 下载」依赖它，`#446`）
    expect(flags).toContain('allow-popups');
  });
});
