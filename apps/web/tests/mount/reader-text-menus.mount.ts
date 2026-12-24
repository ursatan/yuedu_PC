// @vitest-environment jsdom
/**
 * **正文两种文字菜单**（右键菜单 `#807` / 划词菜单）的 DOM 契约基线（R7 Task 4）。
 *
 * ## 为什么先锁行为，不搬代码
 * 下一阶段要把 `onPageScroll` 上的三块（右键/划词菜单、站点浮层、漫画三章交接）搬到
 * composable。这三块的关闭时机互相耦合（滚动、点击别处、Esc、换章都要收），
 * 搬之前必须先把**用户可观察的行为**钉住，否则搬完只能说「测试还是绿的」，说不清行为没变。
 *
 * 本文件只断言可观察量（菜单在不在 DOM、定位到哪、点外部/Esc/滚动后还在不在），
 * 不碰组件源码。
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia, type Pinia } from 'pinia';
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
let pinia: Pinia;

/** 三段短正文：滚动模式（默认）下直接渲染成 `.rd-content p[data-p]` */
function mountReading(): { wrapper: VueWrapper; r: ReaderStore } {
  pinia = createPinia();
  setActivePinia(pinia);
  const r = useReaderStore();
  r.open = true;
  r.sourceId = 'src-r7';
  r.chapter = { title: '第一章', paragraphs: ['第一段正文内容', '第二段正文内容', '第三段正文内容'] };
  r.detail = { id: 'book-r7', title: '测试书', chapters: [{ title: '第一章', payload: { url: 'u1' } }] };
  const w = mount(ReaderOverlay, {
    shallow: true,
    global: { plugins: [pinia] },
    attachTo: document.body,
  });
  wrapper = w;
  return { wrapper: w, r };
}

const ctxMenu = () => document.querySelector('[data-ctx-menu]');
/** 划词菜单 = `.rd-selmenu` 但不是右键菜单（两者共用外观类） */
const selMenu = () => document.querySelector('.rd-selmenu:not(.rd-ctxmenu)');

function rightClickOn(el: Element, clientX = 420, clientY = 260): void {
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY }));
}

/** 在第一个段落里选中前 N 个字符（真实 Range + Selection） */
function selectInParagraph(el: Element, chars = 3): void {
  // 段落里可能有空文本节点 / 高亮 span，取第一个「够长」的文本节点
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

async function mouseUpOn(el: Element): Promise<void> {
  el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
  // onDocMouseUp 用 setTimeout(…, 0) 等本 tick 结束再读选区
  await new Promise((res) => setTimeout(res, 0));
  await wrapper!.vm.$nextTick();
}

beforeEach(() => {
  document.body.innerHTML = '';
  env = installDomEnv();
  env.setViewport(1280, 800);
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  window.getSelection()?.removeAllRanges();
  env.restore();
  vi.restoreAllMocks();
});

describe('右键菜单（`#807`）：出现 / 定位 / 三条关闭路径', () => {
  test('1) 正文里 contextmenu ⇒ 出现，定位 = 光标 +2 且夹在视口内', async () => {
    const { wrapper: w } = mountReading();
    await w.vm.$nextTick();
    const p = w.find('.rd-content p[data-p]');
    expect(p.exists()).toBe(true);
    expect(ctxMenu()).toBeNull();

    rightClickOn(p.element, 420, 260);
    await w.vm.$nextTick();

    const menu = ctxMenu() as HTMLElement;
    expect(menu).toBeTruthy();
    expect(menu.style.left).toBe('422px');
    expect(menu.style.top).toBe('262px');
    // 三项非选区类动作（复制/搜全书已按 #815 归划词菜单）
    const labels = [...menu.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(labels).toEqual(['加书签', '朗读本段', '切换分页']);
  });

  test('2) 点击菜单外部（mousedown）⇒ 关闭', async () => {
    const { wrapper: w } = mountReading();
    await w.vm.$nextTick();
    rightClickOn(w.find('.rd-content p[data-p]').element);
    await w.vm.$nextTick();
    expect(ctxMenu()).toBeTruthy();

    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    await w.vm.$nextTick();
    expect(ctxMenu()).toBeNull();
  });

  test('3) Esc ⇒ 只关右键菜单（一次一层），阅读浮层不关', async () => {
    const { wrapper: w, r } = mountReading();
    await w.vm.$nextTick();
    rightClickOn(w.find('.rd-content p[data-p]').element);
    await w.vm.$nextTick();
    expect(ctxMenu()).toBeTruthy();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await w.vm.$nextTick();
    expect(ctxMenu()).toBeNull();
    expect(r.open).toBe(true);
  });

  test('4) 正文滚动 ⇒ 关闭（菜单是光标锚定的，滚了就没有语境）', async () => {
    const { wrapper: w } = mountReading();
    await w.vm.$nextTick();
    rightClickOn(w.find('.rd-content p[data-p]').element);
    await w.vm.$nextTick();
    expect(ctxMenu()).toBeTruthy();

    const body = w.find('.se-body').element;
    env.setSize(body, { scrollTop: 120 });
    body.dispatchEvent(new Event('scroll'));
    await w.vm.$nextTick();
    expect(ctxMenu()).toBeNull();
  });

  test('5) 有选区时右键 ⇒ 不弹右键菜单（选区动作只归划词菜单，`#815`）', async () => {
    const { wrapper: w } = mountReading();
    await w.vm.$nextTick();
    const p = w.find('.rd-content p[data-p]');
    selectInParagraph(p.element, 3);
    rightClickOn(p.element);
    await w.vm.$nextTick();
    expect(ctxMenu()).toBeNull();
  });
});

describe('划词菜单：选区 → 定位；清空选区 → 消失', () => {
  test('1) 松开鼠标（有选区）⇒ 菜单出现在选区上方居中，且带正文文字', async () => {
    const { wrapper: w } = mountReading();
    await w.vm.$nextTick();
    const p = w.find('.rd-content p[data-p]');
    // 选区视口矩形：中心 450、顶 300、高 20（高于 46 ⇒ 菜单贴上方）
    env.setSelectionRect({ left: 400, top: 300, width: 100, height: 20 });
    selectInParagraph(p.element, 3);
    await mouseUpOn(p.element);

    const menu = selMenu() as HTMLElement;
    expect(menu).toBeTruthy();
    expect(menu.style.left).toBe('450px');
    expect(menu.style.top).toBe('292px'); // top - 8
    expect(menu.classList.contains('below')).toBe(false);
    // 菜单第一枚是「复制」；之后才是书签/字典/高亮/笔记/更多
    const labels = [...menu.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(labels.slice(0, 2)).toEqual(['复制', '书签']);
  });

  test('2) 选区贴近顶部 ⇒ 菜单改放选区下方（below 类）', async () => {
    const { wrapper: w } = mountReading();
    await w.vm.$nextTick();
    const p = w.find('.rd-content p[data-p]');
    env.setSelectionRect({ left: 400, top: 10, width: 100, height: 20 });
    selectInParagraph(p.element, 3);
    await mouseUpOn(p.element);

    const menu = selMenu() as HTMLElement;
    expect(menu).toBeTruthy();
    expect(menu.classList.contains('below')).toBe(true);
    expect(menu.style.top).toBe('38px'); // bottom(30) + 8
  });

  test('3) 清空选区后再松开 ⇒ 菜单消失', async () => {
    const { wrapper: w } = mountReading();
    await w.vm.$nextTick();
    const p = w.find('.rd-content p[data-p]');
    env.setSelectionRect({ left: 400, top: 300, width: 100, height: 20 });
    selectInParagraph(p.element, 3);
    await mouseUpOn(p.element);
    expect(selMenu()).toBeTruthy();

    window.getSelection()!.removeAllRanges();
    await mouseUpOn(p.element);
    expect(selMenu()).toBeNull();
  });

  test('4) 滚动正文 ⇒ 关闭（与右键菜单同一关闭条件）', async () => {
    const { wrapper: w } = mountReading();
    await w.vm.$nextTick();
    const p = w.find('.rd-content p[data-p]');
    env.setSelectionRect({ left: 400, top: 300, width: 100, height: 20 });
    selectInParagraph(p.element, 3);
    await mouseUpOn(p.element);
    expect(selMenu()).toBeTruthy();

    const body = w.find('.se-body').element;
    env.setSize(body, { scrollTop: 80 });
    body.dispatchEvent(new Event('scroll'));
    await w.vm.$nextTick();
    expect(selMenu()).toBeNull();
  });
});
