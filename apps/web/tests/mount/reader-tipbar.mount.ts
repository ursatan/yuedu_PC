// @vitest-environment jsdom
/**
 * **页眉 / 页脚信息条**（`#221` 三段模板 + `#301` 类型门控 + 显隐三态）的 DOM 契约基线。
 *
 * 为什么要先有它：这一组（`tipClock` / `tipBattery` / `chapterTextLength` / `readerInfoValues` /
 * `tipText` / `headerTip` / `footerTip` / `headerVisible` / `footerVisible`）要搬到
 * `composables/useReaderTipBar.ts`。它们的对外表现**只有两处可观察量**：
 *  · 页眉 / 页脚两条 `ReaderTipBar` 的**三段文本**（左 / 中 / 右，已渲染好的字符串）；
 *  · 两条**在不在 DOM 里**（`headerMode=2` / `footerMode=1` 是 `v-if`，不是 `visibility`）。
 *
 * 每条断言都写清「哪个用户动作 → 哪个可观察量」：
 *  · 打开一本有章节的书（默认档位）       ⇒ 页眉左 = 书名、右 = 章节名；页脚左 = 章节名；
 *  · 在「设置 → 阅读」改信息位 / 模板     ⇒ 对应那一段文本换掉（留空 = 回落到该信息位的默认模板）；
 *  · 换成漫画 / 视频这类非文本章          ⇒ `{正文字数}` 变空串（不是误导性的 0）；
 *  · 把页眉设成「隐藏」/ 页脚设成「隐藏」 ⇒ 对应那条整条不渲染；
 *  · 向下滚过 40px（`headerMode=0`）      ⇒ 页眉挂 `rd-tip-off`（自动隐藏是**类名**，不是卸载）。
 *
 * 不断言的部分：CSS 里的字号/内边距/分隔线（jsdom 不算样式）、`{电量}` 的真实值
 * （`navigator.getBattery` 在 jsdom 里不存在 ⇒ 恒 `null` ⇒ 渲染成空串，这一点单独断言）。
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

/** 阅读信息位的枚举值（与 `@yuedu/core/contract` 的 `READ_TIP` 同值；只取本文件用到的几个） */
const TIP = { bookName: 7, chapterTitle: 1, time: 2, totalProgress1: 11, textLength: 12 } as const;

/**
 * `ReaderTipBar` 的替身：只把收到的三段文本挂出来。
 *
 * 为什么用替身而不是 `shallow` 的默认桩：默认桩不带 `zone` 的落点，页眉/页脚两条同名桩
 * 无法区分；这里给一条 `data-zone` 的落地节点，**被断言的仍是父组件算出来的文本**。
 */
const TIP_STUB = {
  props: ['zone', 'left', 'middle', 'right'],
  template:
    '<div class="tip-stub" :data-zone="zone">' +
    '<span class="tip-left">{{ left }}</span>' +
    '<span class="tip-middle">{{ middle }}</span>' +
    '<span class="tip-right">{{ right }}</span>' +
    '</div>',
};

const CHAPTERS = [
  { title: '第一章 起始', payload: { url: 'u1' } },
  { title: '第二章 转折', payload: { url: 'u2' } },
  { title: '第三章 收束', payload: { url: 'u3' } },
];

let wrapper: VueWrapper | null = null;
let env: DomEnv;

function mountOverlay(seed?: (r: ReaderStore) => void): { wrapper: VueWrapper; r: ReaderStore } {
  const pinia = createPinia();
  setActivePinia(pinia);
  const r = useReaderStore();
  r.open = true;
  r.sourceId = 'src-1';
  r.chapter = { title: '第一章 起始', paragraphs: ['一二三', '四五'] };
  r.detail = { id: 'book-1', title: '测试书', kind: 'book', chapters: CHAPTERS };
  r.chapterIdx = 0;
  seed?.(r);
  const w = mount(ReaderOverlay, {
    shallow: true,
    global: { plugins: [pinia], stubs: { ReaderTipBar: TIP_STUB } },
    attachTo: document.body,
  });
  wrapper = w;
  return { wrapper: w, r };
}

/** 改「设置 → 阅读」里的偏好（`readStyle` 是 `prefs` 的派生值，只能从这一侧写） */
function setPrefs(r: ReaderStore, patch: Record<string, unknown>): void {
  r.prefs = { ...r.prefs, ...patch } as typeof r.prefs;
}

function tipBar(w: VueWrapper, zone: 'header' | 'footer') {
  return w.find(`.tip-stub[data-zone="${zone}"]`);
}
function tipTextOf(w: VueWrapper, zone: 'header' | 'footer'): string {
  const bar = tipBar(w, zone);
  expect(bar.exists(), `${zone} 信息条应当渲染`).toBe(true);
  return bar.text();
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
  vi.restoreAllMocks();
  env.restore();
  localStorage.clear();
});

describe('页眉 / 页脚信息条（搬到 useReaderTipBar 的前置基线）', () => {
  test('1) 打开有章节的书 ⇒ 页眉左=书名、右=章节名；页脚左=章节名、右=`/  进度`', () => {
    // 用户动作：点开一本书的正文
    // 可观察量：两条信息条的三段文本（默认档位 = 契约 DEFAULT_READ_STYLE 的六个信息位）
    const { wrapper: w } = mountOverlay();
    const header = tipBar(w, 'header');
    expect(header.find('.tip-left').text()).toBe('测试书');            // tipHeaderLeft = bookName
    expect(header.find('.tip-middle').text()).toBe('');                // tipHeaderMiddle = none
    expect(header.find('.tip-right').text()).toBe('第一章 起始');      // tipHeaderRight = chapterTitle

    const footer = tipBar(w, 'footer');
    expect(footer.find('.tip-left').text()).toBe('第一章 起始');       // tipFooterLeft = chapterTitle
    expect(footer.find('.tip-middle').text()).toBe('');
    // tipFooterRight = pageAndTotal ⇒ `{页码}/{总页数}  {阅读进度}`；滚动模式没有「页」⇒ 两段留空
    expect(footer.find('.tip-right').text()).toBe('/  0.00%');
  });

  test('2) 改信息位 + 自定义模板 ⇒ 该段换成模板渲染结果（留空则回落默认模板）', async () => {
    // 用户动作：「设置 → 阅读 → 页眉」把中段设成「章节序号/章节总数」，并写自定义模板
    // 可观察量：页眉中段文本从空串变成 `1/3`
    const { wrapper: w, r } = mountOverlay();
    expect(tipBar(w, 'header').find('.tip-middle').text()).toBe('');

    setPrefs(r, {
      tipHeaderMiddle: TIP.totalProgress1,
      tipHeaderMiddleTemplate: '{章节序号}/{章节总数}',
    });
    await w.vm.$nextTick();
    expect(tipBar(w, 'header').find('.tip-middle').text()).toBe('1/3');

    // 把模板清成空串（面板里「清空输入框」存的就是空串）⇒ 回落到该信息位的默认模板
    setPrefs(r, { tipHeaderMiddleTemplate: '' });
    await w.vm.$nextTick();
    expect(tipBar(w, 'header').find('.tip-middle').text()).toBe('1/3');
  });

  test('3) `{正文字数}` 只对文本类显示：文本章给字数，漫画章给空串', async () => {
    // 用户动作：翻到文本章 / 翻到漫画章（`detail.kind` 不同）
    // 可观察量：页眉中段的字数文本（去空白后的字符数；漫画/视频等非文本类为空）
    const { wrapper: w, r } = mountOverlay((store) => {
      setPrefs(store, { tipHeaderMiddle: TIP.textLength, tipHeaderMiddleTemplate: '{正文字数}' });
    });
    // 段落「一二三」「四五」⇒ 5 个字（标题不计）
    expect(tipBar(w, 'header').find('.tip-middle').text()).toBe('5');

    r.detail = { id: 'book-2', title: '测试漫画', kind: 'image', chapters: CHAPTERS };
    await w.vm.$nextTick();
    expect(tipBar(w, 'header').find('.tip-middle').text()).toBe('');
  });

  test('4) 页眉设「隐藏」/ 页脚设「隐藏」⇒ 对应整条不渲染（`v-if`，不是 visibility）', async () => {
    // 用户动作：「设置 → 阅读 → 页眉：隐藏」「页脚：隐藏」
    // 可观察量：对应信息条从 DOM 消失
    const { wrapper: w, r } = mountOverlay();
    expect(tipBar(w, 'header').exists()).toBe(true);
    expect(tipBar(w, 'footer').exists()).toBe(true);

    setPrefs(r, { headerMode: 2 });
    await w.vm.$nextTick();
    expect(tipBar(w, 'header').exists()).toBe(false);
    expect(tipBar(w, 'footer').exists()).toBe(true);

    setPrefs(r, { headerMode: 0, footerMode: 1 });
    await w.vm.$nextTick();
    expect(tipBar(w, 'header').exists()).toBe(true);
    expect(tipBar(w, 'footer').exists()).toBe(false);
  });

  test('5) 向下滚过 40px（`headerMode=0`）⇒ 页眉挂 `rd-tip-off`；回到顶部 ⇒ 恢复', async () => {
    // 用户动作：在正文里向下滚
    // 可观察量：页眉那条的 class（自动隐藏只切 class，不卸载 —— 卸载会改 scrollHeight 诱发闪烁）
    const { wrapper: w, r } = mountOverlay();
    const body = w.find('.se-body').element as HTMLElement;
    env.setSize(body, { width: 800, height: 600, scrollHeight: 3000, scrollTop: 0 });
    const headerEl = (): Element => w.find('.tip-stub[data-zone="header"]').element;

    expect(headerEl().classList.contains('rd-tip-off')).toBe(false);

    body.scrollTop = 200; // 滚过 40px 阈值
    body.dispatchEvent(new Event('scroll'));
    env.flushFrames(1);
    await w.vm.$nextTick();
    expect(headerEl().classList.contains('rd-tip-off')).toBe(true);

    body.scrollTop = 0; // 滚回顶部
    body.dispatchEvent(new Event('scroll'));
    env.flushFrames(1);
    await w.vm.$nextTick();
    expect(headerEl().classList.contains('rd-tip-off')).toBe(false);

    // `footerMode` 与滚动无关：页脚始终按自己的显隐档位
    expect(tipBar(w, 'footer').element.classList.contains('rd-tip-off')).toBe(false);
    expect(r.readStyle.headerMode).toBe(0);
  });

  test('6) `{时间}` 渲染成 HH:MM；`{电量}` 在拿不到电池 API 时渲染空串（不编 0%）', async () => {
    // 用户动作：把页眉中段设成「时间」/ 右段用 `{电量}`
    // 可观察量：中段是 `\d{2}:\d{2}`；右段没有「N%」这种假读数
    const { wrapper: w } = mountOverlay((store) => {
      setPrefs(store, {
        tipHeaderMiddle: TIP.time,
        tipHeaderMiddleTemplate: '{时间}',
        tipHeaderRight: TIP.time,
        tipHeaderRightTemplate: '{电量}',
      });
    });
    expect(tipBar(w, 'header').find('.tip-middle').text()).toMatch(/^\d{2}:\d{2}$/);
    expect(tipBar(w, 'header').find('.tip-right').text()).toBe('');
  });
});
