// @vitest-environment jsdom
/**
 * **`onPageScroll` 残余胶水**（`ReaderOverlay.vue` 的 `#224` 正文格滚动回调）的 DOM 契约基线。
 *
 * 本轮要把这 29 行（收起两个文字菜单 → 站点浮层回灌 → `scrolledDown` 判据 →
 * 同一帧交给 `scheduleProgress`）原样搬到 `composables/useReaderScrollHost.ts`。
 * 搬之前先把**用户可观察量**钉住，否则搬完只能说「测试还是绿的」，说不清行为没变。
 *
 * 五条判据（每条都写清「哪个动作 → 哪个可观察量」）：
 *  ① 正文滚 30px ⇒ 页眉不收起；滚到 41px ⇒ 收起（`scrolledDown` 的 40px 阈值，经 `headerVisible` 观察）；
 *  ② 右键菜单开着时滚正文 ⇒ 菜单关闭（`#807`：光标锚定的菜单离开语境）；
 *  ③ 划词菜单开着时滚正文 ⇒ 菜单关闭（`#815`：与右键菜单同一关闭条件）；
 *  ④ 站点浮层出现过（`yueduLayer`）后滚正文 ⇒ 向正文 iframe 重推 `yueduVpTop`（`#377①`）；
 *  ⑤ 分页模式（`pagedActive`）滚正文 ⇒ **不排进度帧**（`#825`：分页没有纵向滚动，回调里不许测量）。
 *     本组带一条对照组：同样的滚动在**滚动模式**下必须排出 ≥1 帧 —— 否则「0 帧」可能是因为
 *     测试根本没把滚动送到回调里。
 *
 * 不断言的部分：真实滚动位移与排版（jsdom 不排版，几何由 `./dom-env.ts` 的假矩形给）、
 * 进度帧里的几何计算（`useReaderProgress` 自己的基线）、菜单的具体文案（`reader-text-menus` 的基线）。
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

/** 页眉 / 页脚的替身：只把 `zone` 挂出来（`rd-tip-off` 靠 class 透传到根节点） */
const TIP_STUB = {
  props: ['zone', 'left', 'middle', 'right'],
  template: '<div class="tip-stub" :data-zone="zone"></div>',
};

let wrapper: VueWrapper | null = null;
let env: DomEnv;

function mountChapter(
  chapter: { title: string; html?: string; paragraphs?: string[] },
  seed?: (r: ReaderStore) => void,
): { wrapper: VueWrapper; r: ReaderStore } {
  const pinia = createPinia();
  setActivePinia(pinia);
  const r = useReaderStore();
  r.open = true;
  r.sourceId = 'src-r10';
  r.chapter = chapter;
  r.detail = { id: 'book-r10', title: '测试书', chapters: [{ title: chapter.title, payload: { url: 'u1' } }] };
  seed?.(r);
  const w = mount(ReaderOverlay, {
    shallow: true,
    global: { plugins: [pinia], stubs: { ReaderTipBar: TIP_STUB } },
    attachTo: document.body,
  });
  wrapper = w;
  return { wrapper: w, r };
}

/** 页眉是否被「自动隐藏」（`headerMode = 0` 默认档，判据来自 `scrolledDown`） */
function headerHidden(w: VueWrapper): boolean {
  const header = w.find('.tip-stub[data-zone="header"]');
  expect(header.exists(), '页眉应当渲染（headerMode 默认 0）').toBe(true);
  return header.classes().includes('rd-tip-off');
}

/** 像用户滚动那样：改 `scrollTop` 再派发 `scroll`（`.se-body` 上只有 `@scroll` → `onPageScroll`） */
async function scrollBody(w: VueWrapper, scrollTop: number): Promise<HTMLElement> {
  const body = w.find('.se-body').element as HTMLElement;
  env.setSize(body, { height: 600, scrollTop });
  body.dispatchEvent(new Event('scroll'));
  await w.vm.$nextTick();
  return body;
}

/** 选区（划词菜单的锚点）：真实 Range + Selection，矩形由 `dom-env` 给 */
function selectInParagraph(el: Element, chars = 3): void {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let text: Text | null = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if ((n as Text).data.trim().length >= chars) { text = n as Text; break; }
  }
  expect(text).toBeTruthy();
  const range = document.createRange();
  range.setStart(text as Text, 0);
  range.setEnd(text as Text, chars);
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
}

const ctxMenu = (): Element | null => document.querySelector('[data-ctx-menu]');
/** 划词菜单 = `.rd-selmenu` 但不是右键菜单（两者共用外观类） */
const selMenu = (): Element | null => document.querySelector('.rd-selmenu:not(.rd-ctxmenu)');

/**
 * 把已排队的动画帧跑干净（分页测量会按 `yieldEvery` 分片让帧），
 * 之后「新排了几帧」才是干净的读数。
 */
async function drainFrames(w: VueWrapper): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    const ran = env.flushFrames(3);
    await w.vm.$nextTick();
    await new Promise((res) => setTimeout(res, 0));
    if (!ran) return;
  }
}

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  env = installDomEnv();
  env.setViewport(1280, 800);
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  window.getSelection()?.removeAllRanges();
  vi.restoreAllMocks();
  env.restore();
  localStorage.clear();
});

describe('`onPageScroll` 残余胶水：搬到 useReaderScrollHost 的前置基线', () => {
  test('1) 正文滚 30px ⇒ 页眉不收起；滚到 41px ⇒ 页眉收起（40px 阈值）', async () => {
    const { wrapper: w } = mountChapter({ title: '第一章', paragraphs: ['第一段正文内容', '第二段正文内容'] });
    await w.vm.$nextTick();
    expect(headerHidden(w)).toBe(false);

    await scrollBody(w, 30);
    expect(headerHidden(w), '30px < 40px ⇒ scrolledDown 仍为 false').toBe(false);

    await scrollBody(w, 41);
    expect(headerHidden(w), '41px > 40px ⇒ scrolledDown 为 true').toBe(true);
  });

  test('2) 右键菜单开着时滚正文 ⇒ 菜单被收起（`#807`）', async () => {
    const { wrapper: w } = mountChapter({ title: '第一章', paragraphs: ['第一段正文内容', '第二段正文内容'] });
    await w.vm.$nextTick();
    w.find('.rd-content p[data-p]').element.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 420, clientY: 260 }),
    );
    await w.vm.$nextTick();
    expect(ctxMenu()).toBeTruthy();

    await scrollBody(w, 120);
    expect(ctxMenu()).toBeNull();
  });

  test('3) 划词菜单开着时滚正文 ⇒ 菜单被收起（`#815`）', async () => {
    const { wrapper: w } = mountChapter({ title: '第一章', paragraphs: ['第一段正文内容', '第二段正文内容'] });
    await w.vm.$nextTick();
    const p = w.find('.rd-content p[data-p]').element;
    env.setSelectionRect({ left: 400, top: 300, width: 100, height: 20 });
    selectInParagraph(p, 3);
    p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    // 菜单在 `onDocMouseUp` 的 setTimeout(…, 0) 里出现
    await new Promise((res) => setTimeout(res, 0));
    await w.vm.$nextTick();
    expect(selMenu()).toBeTruthy();

    await scrollBody(w, 80);
    expect(selMenu()).toBeNull();
  });

  test('4) 站点浮层出现过之后滚正文 ⇒ 向正文 iframe 重推 `yueduVpTop`（`#377①`）', async () => {
    const { wrapper: w } = mountChapter({ title: '第一章', html: '<p>站点正文</p>' });
    await w.vm.$nextTick();
    const frame = w.find('iframe.rd-html-frame').element as HTMLIFrameElement;
    const cw = frame.contentWindow as Window & { postMessage: (m: unknown, t: string) => void };
    const spy = vi.spyOn(cw, 'postMessage').mockImplementation((() => {}) as never);

    const body = w.find('.se-body').element;
    env.setSize(body, { height: 600, scrollTop: 0 });
    env.setSize(frame, { height: 800 });
    // 浮层报文 ⇒ `layerSeen = true`（没出现过浮层时滚动必须零开销，见 reader-site-layer 基线）
    window.dispatchEvent(new MessageEvent('message', { data: { yueduLayer: { count: 1 } }, source: cw, origin: 'null' }));
    await w.vm.$nextTick();
    const before = spy.mock.calls.length;
    expect(before).toBeGreaterThan(0);

    // 滚过 100px ⇒ iframe 顶相对可见带顶下移 100 ⇒ vpTop 被钳到 0（MARGIN 28 − 100 < 0）
    await scrollBody(w, 100);
    const after = spy.mock.calls.map((c) => (c[0] as { yueduVpTop?: number })?.yueduVpTop);
    expect(spy.mock.calls.length).toBeGreaterThan(before);
    expect(after.at(-1)).toBe(0);
  });

  test('5) 分页模式滚正文 ⇒ 不排进度帧（`#825`）；对照组：滚动模式必须排 ≥1 帧', async () => {
    // 对照组：滚动模式下同样的滚动会经 `scheduleProgress` 排一帧
    const scroll = mountChapter({ title: '第一章', paragraphs: ['第一段正文内容', '第二段正文内容'] });
    await scroll.wrapper.vm.$nextTick();
    await drainFrames(scroll.wrapper);
    env.setSize(scroll.wrapper.find('.se-body').element, { height: 600, scrollTop: 120 });
    scroll.wrapper.find('.se-body').element.dispatchEvent(new Event('scroll'));
    expect(env.flushFrames(1), '对照组：滚动模式滚动必须排帧').toBeGreaterThan(0);
    scroll.wrapper.unmount();
    wrapper = null;

    // 分页模式：`.se-body` 是 `overflow:hidden`，滚动回调里不许测量/重排
    const paged = mountChapter(
      { title: '第一章', paragraphs: ['第一段正文内容', '第二段正文内容'] },
      (r) => { r.viewMode = 'paged'; },
    );
    await paged.wrapper.vm.$nextTick();
    expect(paged.wrapper.find('.se-body').classes()).toContain('se-paged');
    await drainFrames(paged.wrapper);

    env.setSize(paged.wrapper.find('.se-body').element, { height: 600, scrollTop: 120 });
    paged.wrapper.find('.se-body').element.dispatchEvent(new Event('scroll'));
    expect(env.flushFrames(1), '分页模式滚动不许排进度帧').toBe(0);
  });
});
