// @vitest-environment jsdom
/**
 * `ReaderOverlay.vue` 第 5 组「书签 / 标注」的 **DOM 契约基线**（搬 `useReaderMarks` 的前置）。
 *
 * ## 为什么要这一层
 * `reader-groups.mount.ts` 已锁了书签/标注**列表**侧（空态文案 / 倒序 / 删除入参），
 * 但真正容易搬坏的「**划线 → 高亮 → 笔记**」主链路一条都没锁：
 *  · 选区 → 正文偏移（`domRangeToBodyEx` + `trimRange`）→ 落库的 `chapterPos/chapterPosEnd`；
 *  · 落库区间 → 渲染分段（`hlSegments` → `span.rd-hl`）的**回读一致性**；
 *  · 点高亮 → 动作栏 → 备注框 → `setHighlightNote(time, …)` 的主键传递。
 * 这三段任何一段偏一位，用户看到的就是「划线画在别的字上」，而列表侧用例全绿 —— 必须单独钉。
 *
 * ## 锁的口径（只锁现有行为）
 *  · 分段渲染：没有高亮的段落**不包 span**（`plain` 优化，段落 DOM 结构是别的选择器的依赖）；
 *  · 区间与文字**同源**：`end - start === text.length`，且渲染出来的 `.rd-hl` 文字与之逐字相同；
 *  · 选区菜单一级固定六枚（复制 / 书签 / 字典 / 高亮 / 笔记 / 更多），标题上不弹菜单；
 *  · 动作栏固定五个出口（样式 / 备注 / 创建规则 / 复制 / 删除），备注走「副本 + 保存才落库」。
 *
 * ## 能力补齐（都只为让 jsdom 能跑这条链路，不改逻辑）
 * `installDomEnv()` 补 `Range#getBoundingClientRect`（划词菜单的锚点）与滚动/观察者；
 * 选区本身用真实 `window.getSelection()` + 真实 `mouseup`（组件的弹出时机就挂在 `mouseup` 上，
 * 直接调函数会绕过 `pointerDown` 判据 —— 与 `#256` 那条「浮层一律用真实鼠标事件验」同一纪律）。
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
const HrEditDialog = (await import('../../src/components/HighlightRuleEditDialog.vue')).default;
const { useReaderStore } = await import('../../src/stores/reader');
const { useToasts } = await import('../../src/toast');

type ReaderStore = ReturnType<typeof useReaderStore>;

let wrapper: VueWrapper | null = null;
let env: DomEnv;

const PARAS = ['第一段文字', '第二段文字'];
const CHAPTERS = [{ title: '第一章', payload: { url: 'u1' } }];

/** 一条已存在的高亮：正文偏移 0~2（= 「第一」），与 `PARAS[0]` 的前两个字同源 */
function seedHighlight() {
  return {
    time: 111,
    bookName: '测试书',
    bookAuthor: '',
    chapterIndex: 0,
    chapterPos: 0,
    chapterPosEnd: 2,
    layoutTitleLength: 0,
    chapterName: '第一章',
    bookText: '第一',
    style: '',
    note: '旧备注',
  };
}

function mountOverlay(seed: (r: ReaderStore) => void = () => {}): { wrapper: VueWrapper; r: ReaderStore } {
  const pinia = createPinia();
  setActivePinia(pinia);
  const r = useReaderStore();
  r.open = true;
  r.chapter = { title: '第一章', paragraphs: [...PARAS] } as never;
  r.detail = { id: 'book-1', title: '测试书', chapters: CHAPTERS } as never;
  r.chapterIdx = 0;
  seed(r);
  const w = mount(ReaderOverlay, {
    shallow: true,
    global: { plugins: [pinia] },
    attachTo: document.body,
  });
  wrapper = w;
  return { wrapper: w, r };
}

/** 元素里第一个**非空**文本节点（Vue 的 `<template v-if>` 会留下空文本占位） */
function textNodeOf(el: Element): Text {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text;
    if ((t.textContent ?? '').length) return t;
  }
  throw new Error('元素里没有文本节点');
}

/**
 * 在元素里选一段字并**真实松开鼠标**（组件的弹菜单时机挂在 `mouseup` 上，见 `onDocMouseUp`）。
 * `from`/`to` 是该元素第一个非空文本节点内的字符偏移。
 */
async function selectIn(w: VueWrapper, el: Element, from: number, to: number): Promise<void> {
  const node = textNodeOf(el);
  const range = document.createRange();
  range.setStart(node, from);
  range.setEnd(node, to);
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
  document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
  // `onDocMouseUp` 把弹出排到 `setTimeout(…, 0)`
  await new Promise((res) => setTimeout(res, 0));
  await w.vm.$nextTick();
}

/**
 * 打开动作栏：点正文里的 `.rd-hl`（真实 click，`@click.stop` → `onHighlightClick`）。
 * 第 5 组（备注 / 删除）与第 6 组（创建规则）共用。
 */
async function openActionBar(w: VueWrapper): Promise<void> {
  await w.find('span.rd-hl').trigger('click', { clientX: 100, clientY: 100 });
  await w.vm.$nextTick();
}

beforeEach(() => {
  document.body.innerHTML = '';
  // 高亮/书签会落到 localStorage：不清掉的话，前一条用例画的线会在下一条的正文里
  // 多出一层 `.rd-hl` 分段（段落不再是一个整文本节点），选区偏移就对不上了。
  window.localStorage.clear();
  env = installDomEnv();
  env.setViewport(1280, 800);
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  window.getSelection()?.removeAllRanges();
  env.restore();
});

describe('第 5 组 书签 / 标注：渲染契约（落库区间 → 分段 DOM）', () => {
  test('1) 有高亮的段落切成 `span.rd-hl`，文字 = `bookText`；同段其余文字一字不丢', () => {
    const { wrapper: w } = mountOverlay((r) => { r.highlights = [seedHighlight()] as never; });
    const p0 = w.find('p[data-p="0"]');
    const hl = p0.findAll('span.rd-hl');
    expect(hl.length).toBe(1);
    expect(hl[0]!.text()).toBe('第一');
    // 分段渲染只是切片，不改文字：段落整体仍是原文
    expect(p0.text()).toBe(PARAS[0]);
  });

  test('2) 没有高亮的段落**不包 span**（`plain` 优化：段落 DOM 结构不许被改动）', () => {
    const { wrapper: w } = mountOverlay((r) => { r.highlights = [seedHighlight()] as never; });
    const p1 = w.find('p[data-p="1"]');
    expect(p1.findAll('span.rd-hl').length).toBe(0);
    expect(p1.element.childElementCount).toBe(0);
    expect(textNodeOf(p1.element).textContent).toBe(PARAS[1]);
  });
});

describe('第 5 组 书签 / 标注：划线 → 高亮 → 笔记（主链路）', () => {
  test('3) 选中正文 ⇒ 划词菜单出现，一级固定六枚（复制/书签/字典/高亮/笔记/更多）', async () => {
    const { wrapper: w } = mountOverlay();
    await selectIn(w, w.find('p[data-p="1"]').element, 1, 3);
    const menu = w.find('.rd-selmenu');
    expect(menu.exists()).toBe(true);
    const labels = menu.findAll(':scope > button').map((b) => b.text());
    expect(labels).toEqual(['复制', '书签', '字典', '高亮', '笔记', '更多 ▾']);
    // 选区是可划线正文 ⇒ 「高亮 / 笔记」都不是禁用态
    expect(menu.findAll('button').find((b) => b.text() === '高亮')!.attributes('disabled')).toBeUndefined();
    expect(menu.findAll('button').find((b) => b.text() === '笔记')!.attributes('disabled')).toBeUndefined();
  });

  test('4) 点「高亮」⇒ addHighlight 收到与选区同源的区间与文字（`end-start === text.length`）', async () => {
    const { wrapper: w, r } = mountOverlay();
    const spy = vi.spyOn(r, 'addHighlight');
    await selectIn(w, w.find('p[data-p="1"]').element, 1, 3);
    await w.findAll('.rd-selmenu button').find((b) => b.text() === '高亮')!.trigger('click');
    expect(spy).toHaveBeenCalledTimes(1);
    const arg = spy.mock.calls[0]![0] as { chapterIndex: number; start: number; end: number; text: string };
    expect(arg.chapterIndex).toBe(0);
    expect(arg.text).toBe('二段');
    // 区间长度必须与文字长度相等 —— 否则渲染回去就画错位置
    expect(arg.end - arg.start).toBe(arg.text.length);
    // 「第二段文字」在整章坐标里从 7 起（第一段 5 字 + 段落分隔 2 字）
    expect(arg.start).toBe(7);
    // 落库后菜单收起（现有语义：划线完成即收）
    expect(w.find('.rd-selmenu').exists()).toBe(false);
  });

  test('5) 点「笔记」⇒ 内联输入 → 保存 ⇒ 同一条链路带上 note（不是另建一条）', async () => {
    const { wrapper: w, r } = mountOverlay();
    const spy = vi.spyOn(r, 'addHighlight');
    await selectIn(w, w.find('p[data-p="1"]').element, 0, 2);
    await w.findAll('.rd-selmenu button').find((b) => b.text() === '笔记')!.trigger('click');
    const input = w.find('.rd-notein-input');
    expect(input.exists()).toBe(true);
    await input.setValue('我的笔记');
    await w.findAll('.rd-selmenu button').find((b) => b.text() === '保存')!.trigger('click');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![0]).toMatchObject({ chapterIndex: 0, text: '第二', note: '我的笔记' });
  });

  test('6) 选中**章标题**不弹划词菜单（标题是 `.rd-content` 的兄弟节点，不是正文）', async () => {
    const { wrapper: w } = mountOverlay();
    const title = w.find('h3.rd-book-title');
    expect(title.exists()).toBe(true);
    await selectIn(w, title.element, 0, 1);
    expect(w.find('.rd-selmenu').exists()).toBe(false);
  });

  test('7) 选区内「书签」⇒ addBookmark 用同一个选区偏移与文字（书签与高亮同源）', async () => {
    const { wrapper: w, r } = mountOverlay();
    const spy = vi.spyOn(r, 'addBookmark');
    await selectIn(w, w.find('p[data-p="1"]').element, 1, 3);
    await w.findAll('.rd-selmenu button').find((b) => b.text() === '书签')!.trigger('click');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![0]).toMatchObject({ chapterIndex: 0, chapterPos: 7, chapterName: '第一章', content: '二段' });
  });
});

describe('第 5 组 书签 / 标注：点高亮 → 动作栏 → 备注（写回契约）', () => {
  test('8) 点高亮 ⇒ 动作栏五个出口按固定顺序出现（样式/备注/创建规则/复制/删除）', async () => {
    const { wrapper: w } = mountOverlay((r) => { r.highlights = [seedHighlight()] as never; });
    await openActionBar(w);
    const bar = w.find('[data-hl-menu]');
    expect(bar.exists()).toBe(true);
    expect(bar.findAll('[data-hl-action]').map((b) => b.attributes('data-hl-action')))
      .toEqual(['style', 'note', 'rule', 'copy', 'delete']);
  });

  test('9) 动作栏「备注」⇒ 备注框引用高亮原文、预填现有 note；保存 ⇒ setHighlightNote(time, 新备注)', async () => {
    const { wrapper: w, r } = mountOverlay((store) => { store.highlights = [seedHighlight()] as never; });
    const spy = vi.spyOn(r, 'setHighlightNote');
    await openActionBar(w);
    await w.find('[data-hl-action="note"]').trigger('click');
    await w.vm.$nextTick();
    const mask = w.find('[data-hl-note]');
    expect(mask.exists()).toBe(true);
    expect(w.find('.rd-hl-note-quote').text()).toBe('第一');
    const ta = w.find('[data-hl-note-input]');
    expect((ta.element as HTMLTextAreaElement).value).toBe('旧备注');
    await ta.setValue('新备注');
    await w.find('[data-hl-note-save]').trigger('click');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(111, '新备注');
    expect(w.find('[data-hl-note]').exists()).toBe(false);
  });

  test('10) 动作栏「删除」⇒ removeHighlight 收到这条高亮的主键 time', async () => {
    const { wrapper: w, r } = mountOverlay((store) => { store.highlights = [seedHighlight()] as never; });
    const spy = vi.spyOn(r, 'removeHighlight');
    await openActionBar(w);
    await w.find('[data-hl-action="delete"]').trigger('click');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(111);
  });
});

/**
 * 第 6 组「高亮规则」的**编辑器预填契约**（搬 `createRuleFromHighlight` 的前置基线）。
 *
 * 为什么单独钉：这条链路唯一的用户可见产物就是「编辑器里已经填好的那份草稿」——
 *  · `pattern` 必须是这条高亮的文字，且 `isRegex:false`（字面量）；
 *  · `scope` 必须是**书名**（手工划线的语义是「这本书的这句话」）；
 *  · `style` 必须是这条高亮的**可见样式**（空样式的老数据按默认样式预填，不是空串）；
 *  · 打开方式必须是「新建」态（`creating`）且动作栏收起（不能两层浮层叠着）。
 * 搬走函数后这些断言一条都不许变松 —— 它们锁的是 props，不是 DOM 长相。
 */
describe('第 6 组 高亮规则：动作栏「创建规则」→ 编辑器预填（草稿契约）', () => {
  test('11) 点「创建规则」⇒ 动作栏收起；编辑器以「新建」态打开并预填这条高亮', async () => {
    const { wrapper: w } = mountOverlay((r) => { r.highlights = [seedHighlight()] as never; });
    await openActionBar(w);
    await w.find('[data-hl-action="rule"]').trigger('click');
    await w.vm.$nextTick();

    // 动作栏收起（否则编辑器与动作栏叠在一起）
    expect(w.find('[data-hl-menu]').exists()).toBe(false);

    const dlg = w.findComponent(HrEditDialog);
    expect(dlg.exists()).toBe(true);
    expect(w.find('[data-hr-edit-dlg]').exists()).toBe(true);
    const props = dlg.props() as {
      rule: { name: string; pattern: string; isRegex: boolean; scope: string | null; style: string };
      creating?: boolean;
    };
    expect(props.creating).toBe(true); // 「新建高亮规则」而不是「编辑」
    expect(props.rule.pattern).toBe('第一'); // pattern = 这条高亮的文字（字面量匹配）
    expect(props.rule.isRegex).toBe(false);
    expect(props.rule.name).toBe('第一'); // name = 文字前 20 字
    expect(props.rule.scope).toBe('测试书'); // scope = 书名（只对本书生效）
    // 空样式的老高亮 ⇒ 预填「可见默认样式」，不是空串（否则下拉落到第一项却画不出预览）
    expect(JSON.parse(props.rule.style)).toMatchObject({
      fill: 'rgba(255,193,7,.28)',
      fillShape: 'rounded',
    });
  });

  test('12) 这条高亮没有文字 ⇒ 不打开编辑器，提示「没法转规则」', async () => {
    const { wrapper: w } = mountOverlay((r) => {
      r.highlights = [{ ...seedHighlight(), bookText: '' }] as never;
    });
    const toasts = useToasts();
    toasts.items.value = [];
    await openActionBar(w);
    await w.find('[data-hl-action="rule"]').trigger('click');
    await w.vm.$nextTick();

    expect(w.findComponent(HrEditDialog).exists()).toBe(false);
    expect(toasts.items.value.map((t) => `${t.level}:${t.text}`)).toContain(
      'warn:这条高亮没有文字，没法转规则',
    );
    // 动作栏仍然收起（提示完就结束，不留悬空浮层）
    expect(w.find('[data-hl-menu]').exists()).toBe(false);
  });

  test('13) 编辑器「关闭」⇒ 草稿清空、编辑器消失（再点「创建规则」仍能打开）', async () => {
    const { wrapper: w } = mountOverlay((r) => { r.highlights = [seedHighlight()] as never; });
    await openActionBar(w);
    await w.find('[data-hl-action="rule"]').trigger('click');
    await w.vm.$nextTick();

    await w.findComponent(HrEditDialog).vm.$emit('close');
    await w.vm.$nextTick();
    expect(w.findComponent(HrEditDialog).exists()).toBe(false);

    await openActionBar(w);
    await w.find('[data-hl-action="rule"]').trigger('click');
    await w.vm.$nextTick();
    expect(w.findComponent(HrEditDialog).exists()).toBe(true);
  });
});
