// @vitest-environment jsdom
/**
 * **站点浮层对齐**（`#377①`，`onPageScroll` 上的一块）的 DOM 契约基线（R7 Task 4）。
 *
 * ## 这块在做什么
 * HTML 正文 iframe 被撑到内容全高 ⇒ 站点脚本按「文档高」算的弹层位置会落在文档中段
 * （用户实测 yckceo 的「生成」弹层要滚很久才看到）。父页把「可见带顶部」换算成
 * iframe 坐标系里的 `yueduVpTop` 回灌，桥里写成 CSS 变量。
 *
 * ## 只锁用户可观察量
 *  · **触发条件**：正文 iframe 发来 `{yueduLayer}` 报文 ⇒ 父页向该 iframe postMessage `{yueduVpTop}`；
 *    非本报文来源（`#444` 的多宿主串扰）必须被忽略；
 *  · **跟随滚动**：浮层出现过之后，正文每滚一次就按新几何重算并重推（`T = MARGIN - bandRelTop`）；
 *  · **关闭路径**：正文不再是 HTML（iframe 卸载）⇒ 不再回灌（不报错、不空转）。
 *
 * 不断言的部分：iframe 内部 CSS 变量真的生效（那是 `html-layer-bridge.test.ts` 的桥脚本职责）、
 * 站点自己的弹层动画。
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

function mountChapter(chapter: { title: string; html?: string; paragraphs?: string[] }): {
  wrapper: VueWrapper;
  r: ReaderStore;
} {
  const pinia = createPinia();
  setActivePinia(pinia);
  const r = useReaderStore();
  r.open = true;
  r.sourceId = 'src-r7';
  r.chapter = chapter;
  r.detail = { id: 'book-r7', title: '测试书', chapters: [{ title: chapter.title, payload: { url: 'u1' } }] };
  const w = mount(ReaderOverlay, {
    shallow: true,
    global: { plugins: [pinia] },
    attachTo: document.body,
  });
  wrapper = w;
  return { wrapper: w, r };
}

function layerMessages(spy: { mock: { calls: unknown[][] } }): unknown[] {
  return spy.mock.calls.map((c) => (c[0] as { yueduVpTop?: unknown })?.yueduVpTop);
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
  vi.restoreAllMocks();
});

describe('站点浮层（`#377①`）：触发条件 / 跟随滚动 / 关闭路径', () => {
  test('1) 正文 iframe 发来 yueduLayer ⇒ 父页按可见带几何回灌 yueduVpTop', async () => {
    const { wrapper: w } = mountChapter({ title: '第一章', html: '<p>站点正文</p>' });
    await w.vm.$nextTick();

    const frame = w.find('iframe.rd-html-frame').element as HTMLIFrameElement;
    expect(frame).toBeTruthy();
    const cw = frame.contentWindow as Window & { postMessage: (m: unknown, t: string) => void };
    expect(cw).toBeTruthy();
    const spy = vi.spyOn(cw, 'postMessage').mockImplementation((() => {}) as never);

    // 可见带顶 = .se-body 顶；iframe 与它同顶 ⇒ bandRelTop=0 ⇒ vpTop = MARGIN(28)
    env.setSize(w.find('.se-body').element, { height: 600, scrollTop: 0 });
    env.setSize(frame, { height: 800 });

    window.dispatchEvent(new MessageEvent('message', { data: { yueduLayer: { count: 1 } }, source: cw, origin: 'null' }));
    await w.vm.$nextTick();

    expect(layerMessages(spy)).toContain(28);
    // 目标是本组件的正文 iframe，不能广播到别的窗口
    expect(spy.mock.calls.every((c) => c[1] === '*')).toBe(true);
  });

  test('2) 浮层出现后：正文每滚一次就按新几何重推（不是只推一次）', async () => {
    const { wrapper: w } = mountChapter({ title: '第一章', html: '<p>站点正文</p>' });
    await w.vm.$nextTick();
    const frame = w.find('iframe.rd-html-frame').element as HTMLIFrameElement;
    const cw = frame.contentWindow as Window & { postMessage: (m: unknown, t: string) => void };
    const spy = vi.spyOn(cw, 'postMessage').mockImplementation((() => {}) as never);

    const body = w.find('.se-body').element;
    env.setSize(body, { height: 600, scrollTop: 0 });
    env.setSize(frame, { height: 800 });
    window.dispatchEvent(new MessageEvent('message', { data: { yueduLayer: { count: 1 } }, source: cw, origin: 'null' }));
    await w.vm.$nextTick();
    expect(layerMessages(spy)).toContain(28);

    // 滚过 100px ⇒ iframe 顶相对可见带顶下移 100 ⇒ vpTop 被钳到 0（MARGIN - 100 < 0）
    env.setSize(body, { scrollTop: 100 });
    body.dispatchEvent(new Event('scroll'));
    await w.vm.$nextTick();
    expect(layerMessages(spy).at(-1)).toBe(0);
  });

  test('3) 非本报文来源（另一个 iframe/宿主）⇒ 完全忽略（`#444` 串扰回归）', async () => {
    const { wrapper: w } = mountChapter({ title: '第一章', html: '<p>站点正文</p>' });
    await w.vm.$nextTick();
    const frame = w.find('iframe.rd-html-frame').element as HTMLIFrameElement;
    const cw = frame.contentWindow as Window & { postMessage: (m: unknown, t: string) => void };
    const spy = vi.spyOn(cw, 'postMessage').mockImplementation((() => {}) as never);

    window.dispatchEvent(new MessageEvent('message', { data: { yueduLayer: { count: 1 } }, source: {} as Window }));
    await w.vm.$nextTick();
    expect(spy).not.toHaveBeenCalled();
  });

  test('4) 关闭路径：正文不再渲染 iframe ⇒ 滚动不再回灌（不空转、不报错）', async () => {
    const { wrapper: w, r } = mountChapter({ title: '第一章', html: '<p>站点正文</p>' });
    await w.vm.$nextTick();
    const frame = w.find('iframe.rd-html-frame').element as HTMLIFrameElement;
    const cw = frame.contentWindow as Window & { postMessage: (m: unknown, t: string) => void };
    const spy = vi.spyOn(cw, 'postMessage').mockImplementation((() => {}) as never);
    const body = w.find('.se-body').element;
    env.setSize(body, { height: 600, scrollTop: 0 });
    window.dispatchEvent(new MessageEvent('message', { data: { yueduLayer: { count: 1 } }, source: cw, origin: 'null' }));
    await w.vm.$nextTick();
    const before = spy.mock.calls.length;
    expect(before).toBeGreaterThan(0);

    // 换到纯文本章：HTML 分支卸载 ⇒ iframe 从 DOM 里消失
    r.chapter = { title: '第二章', paragraphs: ['纯文本正文'] };
    await w.vm.$nextTick();
    expect(w.find('iframe.rd-html-frame').exists()).toBe(false);

    env.setSize(body, { scrollTop: 240 });
    body.dispatchEvent(new Event('scroll'));
    await w.vm.$nextTick();
    expect(spy.mock.calls.length).toBe(before);
  });
});
