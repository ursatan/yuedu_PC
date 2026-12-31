// @vitest-environment jsdom
/**
 * `ReaderOverlay.vue` 第 7 组「渲染分段」的**分段结果快照基线**（搬 `hlLayout` / `hlRanges` / `hlSegments` 的前置）。
 *
 * ## 为什么先要这一层
 * 这三条 `computed` 决定「哪几个字被包成高亮」：`hlLayout`（整章坐标）→ `hlRanges`（存下来的偏移
 * 经 `bookText` 纠偏）→ `hlSegments`（每段切成 普通/高亮 交替的片段）。它们同时被
 *  · 正文渲染（`<p data-p>` 里的 `<span class="rd-hl">`）、
 *  · 分页切片（`buildChunkView` 按 `[start,end)` 裁一次）、
 *  · 无限滚动三段（`inf*`）、
 * 共用。搬错一位，用户看到的就是「划线画在别的字上」，而列表侧用例全绿 —— 必须单独钉。
 *
 * ## 锁的口径（只锁现有行为，不改组件）
 *  · **同一章节 + 同一高亮集合 → 分段数组**（段落号 / plain 优化 / 每段的 `text`+`hl`）；
 *  · 跨段高亮：一个区间横跨段落分隔符时，两段各自切自己那一截（文字不重复、不丢）；
 *  · 相邻但**不重叠**的区间各自成段（`normalizeRanges` 只合并重叠，不合并首尾相接）；
 *  · 没有高亮的段落必须走 `plain`（**不包 span**）：段落 DOM 结构是别的选择器的依赖。
 *
 * ## 能力补齐（都只为让 jsdom 能跑，不改逻辑）
 * 与 `reader-marks.mount.ts` 同一套：`shallow` 打桩子组件、IndexedDB 相关替身、`installDomEnv()`。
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

/**
 * 固定章节：三段、各 9 / 5 / 3 字，整章坐标（分隔符 = `\n`，1 字）
 * ```text
 * 0        4 5  7 9 10    14 16   18
 * 山川异域，风月同天\n第二段文字\n第三段
 * ```
 */
const PARAS = ['山川异域，风月同天', '第二段文字', '第三段'];
const CHAPTERS = [{ title: '第一章', payload: { url: 'u1' } }];

/** 一条高亮（只列本用例关心的字段；其余给空/0，与 store 契约一致） */
function hl(over: {
  time: number;
  chapterPos: number;
  chapterPosEnd: number;
  bookText: string;
  style?: string;
}) {
  return {
    bookName: '测试书',
    bookAuthor: '',
    chapterIndex: 0,
    layoutTitleLength: 0,
    chapterName: '第一章',
    note: '',
    style: '',
    ...over,
  };
}

/**
 * 固定高亮集合（偏移与 `bookText` **同源**，走主路径不做纠偏）：
 *  · `山川` 0~2、`异域` 2~4、`，风` 4~6 —— 首尾相接但不重叠 ⇒ **各自成段**；
 *  · `同天\n第二` 7~12 —— **跨段**：第 0 段只有「同天」、第 1 段只有「第二」；
 *  · `第三` 16~18 —— 第 2 段，带自定义样式（验证 `st` 能传到 span 上）。
 */
const HIGHLIGHTS = [
  hl({ time: 1, chapterPos: 0, chapterPosEnd: 2, bookText: '山川' }),
  hl({ time: 2, chapterPos: 2, chapterPosEnd: 4, bookText: '异域' }),
  hl({ time: 3, chapterPos: 4, chapterPosEnd: 6, bookText: '，风' }),
  hl({ time: 4, chapterPos: 7, chapterPosEnd: 12, bookText: '同天\n第二' }),
  hl({ time: 5, chapterPos: 16, chapterPosEnd: 18, bookText: '第三', style: '{"fill":"#123456","fillShape":"rounded"}' }),
];

/** 分段数组（与模板的遍历口径一致：`p[data-p]` → `plain` 或 `items`） */
interface SegSnap {
  /** 段号（`data-p`） */
  p: number;
  /** 非 null = 该段没有任何高亮（`plain` 优化，模板输出纯文本、不包 span） */
  plain: string | null;
  /** 逐片：`text` + 是否高亮（`hl`，判据 = 该片带 `rd-hl` 类） */
  items: Array<{ text: string; hl: boolean }> | null;
}

let wrapper: VueWrapper | null = null;
let env: DomEnv;

function mountOverlay(seed: (r: ReaderStore) => void): { wrapper: VueWrapper; r: ReaderStore } {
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

/** 从渲染结果反推分段数组（模板就是按这个结构输出的） */
function segmentsOf(w: VueWrapper): SegSnap[] {
  return w.findAll('p[data-p]').map((p) => {
    const el = p.element as HTMLElement;
    const para = Number(el.getAttribute('data-p'));
    // `plain` 优化的判据：段落里**没有任何元素子节点**（有高亮才会包 span）
    if (el.childElementCount === 0) return { p: para, plain: el.textContent ?? '', items: null };
    const items = Array.from(el.childNodes)
      .map((n) => ({
        text: n.textContent ?? '',
        hl: n.nodeType === Node.ELEMENT_NODE && (n as Element).classList.contains('rd-hl'),
      }))
      .filter((s) => s.text.length > 0);
    return { p: para, plain: null, items };
  });
}

beforeEach(() => {
  document.body.innerHTML = '';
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

describe('第 7 组 渲染分段：分段结果快照（同一章节 + 同一高亮集合）', () => {
  test('1) 固定章节 + 固定高亮 ⇒ 分段数组（相接不并段 / 跨段切两截 / 无高亮片段不包 rd-hl）', () => {
    const { wrapper: w } = mountOverlay((r) => { r.highlights = HIGHLIGHTS as never; });
    expect(segmentsOf(w)).toEqual([
      {
        p: 0,
        plain: null,
        items: [
          { text: '山川', hl: true },
          { text: '异域', hl: true },
          { text: '，风', hl: true },
          { text: '月', hl: false },
          { text: '同天', hl: true },
        ],
      },
      {
        p: 1,
        plain: null,
        items: [
          { text: '第二', hl: true },
          { text: '段文字', hl: false },
        ],
      },
      {
        p: 2,
        plain: null,
        items: [
          { text: '第三', hl: true },
          { text: '段', hl: false },
        ],
      },
    ]);
  });

  test('2) 没有任何高亮 ⇒ 每段都是 plain（正文 DOM 结构与「没有高亮功能时」一致）', () => {
    const { wrapper: w } = mountOverlay(() => {});
    expect(segmentsOf(w)).toEqual([
      { p: 0, plain: PARAS[0], items: null },
      { p: 1, plain: PARAS[1], items: null },
      { p: 2, plain: PARAS[2], items: null },
    ]);
  });

  test('3) 带自定义样式的高亮：`st` 传到 span 上（非空 style；空样式的老数据按默认样式）', () => {
    const { wrapper: w } = mountOverlay((r) => { r.highlights = HIGHLIGHTS as never; });
    const span = w.find('p[data-p="2"] span.rd-hl');
    expect(span.exists()).toBe(true);
    expect(span.text()).toBe('第三');
    expect(span.classes()).toContain('rd-hl');
    expect((span.attributes('style') ?? '').length).toBeGreaterThan(0);
    expect(span.attributes('style')).toMatch(/gradient|rgb|#123456/i);
  });

  test('4) `bookText` 与偏移不一致 ⇒ 按 `bookText` 唯一命中纠偏（切简繁/导入数据的那条路）', () => {
    // 偏移指在 0~2（`山川`），但 bookText 是 `风月`（真实位置 5~7）⇒ 必须画在 `风月` 上
    const { wrapper: w } = mountOverlay((r) => {
      r.highlights = [hl({ time: 9, chapterPos: 0, chapterPosEnd: 2, bookText: '风月' })] as never;
    });
    expect(segmentsOf(w)[0]).toEqual({
      p: 0,
      plain: null,
      items: [
        { text: '山川异域，', hl: false },
        { text: '风月', hl: true },
        { text: '同天', hl: false },
      ],
    });
  });
});
