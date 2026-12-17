// @vitest-environment jsdom
/**
 * **`sourceUiOpen` 源界面弹层**的 DOM 契约基线（R8 Task 3，只加测试）。
 *
 * ## 这块在做什么
 * 源脚本要求弹出面板（七猫：段评 / 本章说 / 神评 / 书评）时，正文 iframe 报
 * `{yueduSourceUi:{click,type}}` ⇒ 宿主去引擎侧求值（`evalSourceUi`）拿 `browserUrl`
 * ⇒ 用 `<InAppBrowser compact>` 盖一层，关掉就回原文（`#583`）。
 *
 * ## 只锁用户可观察量
 *  · **打开**：`{url,title}` 落位到面板；`type` 未知时标题缺省「源界面」；
 *  · **关闭**：`@close` 后 `sourceUiOpen` 清空、面板从 DOM 消失（不再渲染）；
 *  · **串扰**：连续两次打开（不同 click 码）各自落位，不残留上一份；
 *  · 非本组件正文 iframe 发来的报文一律忽略（`#444` 多宿主串扰）。
 *
 * 不联网：`evalSourceUi` 用桩返回固定的 data URL（面板本身不在本基线范围）。
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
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

/** 引擎侧求值桩：`browserUrl` 带回 click 码，便于断言「哪一次点击落位到面板」 */
const evalSourceUi = vi.fn(async (_sid: string, opts: { code?: string; event?: string }) => ({
  browserUrl: `data:text/html,${opts.code ?? opts.event ?? 'none'}`,
  toasts: [] as string[],
}));
vi.mock('../../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api')>();
  return { ...actual, evalSourceUi: (...args: never[]) => (evalSourceUi as unknown as (...a: never[]) => unknown)(...args) };
});

const ReaderOverlay = (await import('../../src/components/ReaderOverlay.vue')).default;
const InAppBrowser = (await import('../../src/components/InAppBrowser.vue')).default;
const { useReaderStore } = await import('../../src/stores/reader');

type ReaderStore = ReturnType<typeof useReaderStore>;

let wrapper: VueWrapper | null = null;
let env: DomEnv;

/** HTML 正文章：源界面面板由正文 iframe 的报文触发 */
function mountHtml(): { wrapper: VueWrapper; r: ReaderStore; frame: HTMLIFrameElement } {
  const pinia = createPinia();
  setActivePinia(pinia);
  const r = useReaderStore();
  r.open = true;
  r.sourceId = 'src-r8';
  r.chapter = { title: '第一章', html: '<p>站点正文</p>' };
  r.detail = { id: 'book-r8', title: '测试书', chapters: [{ title: '第一章', payload: { url: 'u1' } }] };
  const w = mount(ReaderOverlay, {
    shallow: true,
    global: { plugins: [pinia] },
    attachTo: document.body,
  });
  wrapper = w;
  const frame = w.find('iframe.rd-html-frame').element as HTMLIFrameElement;
  return { wrapper: w, r, frame };
}

/** 正文 iframe 报「源自绘按钮被点」（`#R14`：沙箱 iframe 的报文 origin 恒为 'null'） */
function clickSourceUi(frame: HTMLIFrameElement, click: string, type: string): void {
  const cw = frame.contentWindow as Window;
  window.dispatchEvent(new MessageEvent('message', { data: { yueduSourceUi: { click, type } }, source: cw, origin: 'null' }));
}

/** 当前面板（shallow ⇒ `InAppBrowser` 是桩，但 props 仍在） */
function panel(w: VueWrapper) {
  const c = w.findComponent(InAppBrowser);
  return c.exists() ? c : null;
}

beforeEach(() => {
  document.body.innerHTML = '';
  evalSourceUi.mockClear();
  env = installDomEnv();
  env.setViewport(1280, 800);
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  env.restore();
  vi.restoreAllMocks();
});

describe('源界面弹层（`#583`）：落位 / 关闭 / 串扰', () => {
  test('1) 源按钮被点 ⇒ 面板带 {url,title} 落位；type 未知时标题缺省「源界面」', async () => {
    const { wrapper: w, frame } = mountHtml();
    await w.vm.$nextTick();
    expect(panel(w)).toBeNull();

    // 已知类型：标题按 type 映射
    clickSourceUi(frame, 'cb-review', 'qm-review');
    await flushPromises();
    await w.vm.$nextTick();
    expect(panel(w)?.props('url')).toBe('data:text/html,cb-review');
    expect(panel(w)?.props('title')).toBe('书评');

    // 关闭后再用未知类型打开 ⇒ 标题缺省「源界面」
    panel(w)!.vm.$emit('close');
    await w.vm.$nextTick();
    clickSourceUi(frame, 'cb-unknown', 'no-such-type');
    await flushPromises();
    await w.vm.$nextTick();
    expect(panel(w)?.props('url')).toBe('data:text/html,cb-unknown');
    expect(panel(w)?.props('title')).toBe('源界面');
  });

  test('2) 面板 @close ⇒ 清空且不再渲染', async () => {
    const { wrapper: w, frame } = mountHtml();
    await w.vm.$nextTick();
    clickSourceUi(frame, 'cb-close', 'qmpl');
    await flushPromises();
    await w.vm.$nextTick();
    const p = panel(w);
    expect(p).toBeTruthy();

    p!.vm.$emit('close');
    await w.vm.$nextTick();
    expect(panel(w)).toBeNull();
    // 再点同一枚按钮仍能重新打开（关闭只清状态，不把入口废掉）
    clickSourceUi(frame, 'cb-reopen', 'qmpl');
    await flushPromises();
    await w.vm.$nextTick();
    expect(panel(w)?.props('url')).toBe('data:text/html,cb-reopen');
  });

  test('3) 不同来源连续打开不互相覆盖（各次 click 码都进自己的面板）', async () => {
    const { wrapper: w, frame } = mountHtml();
    await w.vm.$nextTick();
    clickSourceUi(frame, 'cb-first', 'qmpl-chapter-preview');
    await flushPromises();
    await w.vm.$nextTick();
    expect(panel(w)?.props('url')).toBe('data:text/html,cb-first');
    expect(panel(w)?.props('title')).toBe('本章说');

    // 第二个来源（另一枚按钮）在面板仍开着时再点：必须换成它自己的地址/标题
    clickSourceUi(frame, 'cb-second', 'qmpl-god');
    await flushPromises();
    await w.vm.$nextTick();
    expect(w.findAllComponents(InAppBrowser).filter((c) => c.exists())).toHaveLength(1);
    expect(panel(w)?.props('url')).toBe('data:text/html,cb-second');
    expect(panel(w)?.props('title')).toBe('神评');
    // 引擎侧每次都用当前源的身份求值（不串到别的源）
    expect(evalSourceUi.mock.calls.map((c) => c[0])).toEqual(['src-r8', 'src-r8']);
  });

  test('4) 非本组件正文 iframe 的报文 ⇒ 完全忽略（`#444` 串扰回归）', async () => {
    const { wrapper: w } = mountHtml();
    await w.vm.$nextTick();
    window.dispatchEvent(new MessageEvent('message', {
      data: { yueduSourceUi: { click: 'cb-alien', type: 'qmpl' } },
      source: {} as Window,
    }));
    await flushPromises();
    await w.vm.$nextTick();
    expect(panel(w)).toBeNull();
    expect(evalSourceUi).not.toHaveBeenCalled();
  });
});
