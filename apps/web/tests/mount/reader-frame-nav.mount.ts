// @vitest-environment jsdom
/**
 * **页内导航栈**（`#335`/`#336` 的「极简浏览器」）的 DOM 契约基线（R13 B 块搬到
 * `composables/useReaderFrameNav.ts` 之前先钉住）。
 *
 * 为什么要先有它：`navStack` / `navIdx` / `frameDoc` / `curNavUrl` / `customizeHtml` /
 * `navGo` / `navBack` / `navForward` / `navReload` / `resetNav` 是一个**状态机**，
 * 搬错一条用户看到的是「点了链接没反应」「返回回到空白页」「选集点不开」——而且都不报错。
 * jsdom 里能稳定锁住的只有**外部可证的结果**：
 *  · 跳转成功 ⇒ iframe 的 `srcdoc` 换成新页文档、导航条显示新地址；
 *  · 「站点定制」左栏看到的是**这一页的原始 HTML**（不是补过壳的文档）；
 *  · 后退/前进**只移动游标**（地址与按钮可用性跟着变，栈本身不被改写）；
 *  · 报文里的链接命中本书章节 ⇒ **先清栈再换章**（否则换章后 iframe 还停在旧页）；
 *  · 换章 ⇒ 栈清空、`srcdoc` 回到本章正文（导航条消失）。
 *
 * 不断言的部分：真实取页网络（`fetchWebPage` 被替换）、桥脚本本身（`html-shell.ts` 的契约
 * 由既有 `html-*.test.ts` 覆盖）。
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

/** 页内跳转的取页结果：按 URL 分派（`doc` 喂 iframe，`raw` 给站点定制左栏） */
const { pages } = vi.hoisted(() => ({ pages: new Map<string, { raw: string; doc: string }>() }));
vi.mock('../../src/utils/web-doc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils/web-doc')>();
  return {
    ...actual,
    fetchWebPage: async (url: string) => pages.get(url) ?? { raw: '', doc: '' },
  };
});

const ReaderOverlay = (await import('../../src/components/ReaderOverlay.vue')).default;
const SiteCustomizeDialog = (await import('../../src/components/SiteCustomizeDialog.vue')).default;
const { useReaderStore } = await import('../../src/stores/reader');

type ReaderStore = ReturnType<typeof useReaderStore>;

const CHAPTER_1_URL = 'https://book.example/ch1';
const CHAPTERS = [
  { title: '第一章', payload: { url: CHAPTER_1_URL } },
  // 相对路径：`findChapterIndexByUrl` 要按候选 origin 补全后才与报文里的绝对地址同形
  { title: '第二章', payload: { url: '/ch2' } },
];

const PAGE_A = 'https://other.example/page-a.html';
const PAGE_B = 'https://other.example/page-b.html';

let wrapper: VueWrapper | null = null;
let env: DomEnv;

function mountChapter(): { w: VueWrapper; r: ReaderStore } {
  const pinia = createPinia();
  setActivePinia(pinia);
  const r = useReaderStore();
  r.open = true;
  r.sourceId = 'src-nav';
  r.chapterIdx = 0;
  r.chapter = { title: '第一章', html: '<p id="ch1">本章正文</p>', htmlBaseUrl: CHAPTER_1_URL };
  r.detail = { id: 'book-nav', title: '测试书', chapters: CHAPTERS };
  const w = mount(ReaderOverlay, {
    shallow: true,
    global: { plugins: [pinia] },
    attachTo: document.body,
  });
  wrapper = w;
  return { w, r };
}

function frameEl(w: VueWrapper): HTMLIFrameElement {
  return w.find('iframe.rd-html-frame').element as HTMLIFrameElement;
}

/** 模拟正文 iframe 上报文（`e.source` 必须是本组件的 iframe，否则会被 `#444` 过滤掉；
 *  `#R14` 起沙箱正文 iframe 的报文 `origin` 恒为字符串 `'null'`，非 `'null'` 会被忽略） */
function postFromFrame(w: VueWrapper, data: unknown): void {
  const cw = frameEl(w).contentWindow;
  window.dispatchEvent(new MessageEvent('message', { data, source: cw, origin: 'null' }));
}

async function flush(w: VueWrapper): Promise<void> {
  for (let i = 0; i < 12; i += 1) {
    await Promise.resolve();
    await w.vm.$nextTick();
  }
}

/** 走一次真正的 `navGo`（壳层导航桥的报文入口） */
async function navTo(w: VueWrapper, url: string): Promise<void> {
  postFromFrame(w, { yueduNav: { url } });
  await flush(w);
}

function navUrlText(w: VueWrapper): string {
  return w.find('.rd-navbar .rd-nav-url').text();
}

beforeEach(() => {
  document.body.innerHTML = '';
  env = installDomEnv();
  env.setViewport(1280, 800);
  pages.clear();
  pages.set(PAGE_A, { raw: '<p id="raw-a">A 页原始 HTML</p>', doc: '<html><body><p id="doc-a">A 页文档</p></body></html>' });
  pages.set(PAGE_B, { raw: '<p id="raw-b">B 页原始 HTML</p>', doc: '<html><body><p id="doc-b">B 页文档</p></body></html>' });
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  vi.restoreAllMocks();
  env.restore();
  document.body.innerHTML = '';
});

describe('页内导航栈（搬到 useReaderFrameNav 的前置基线）', () => {
  test('1) navGo(url) ⇒ iframe 换新页文档、地址更新、站点定制左栏取当页 raw', async () => {
    const { w } = mountChapter();
    await w.vm.$nextTick();
    // 没跳转时没有导航条（正文区留白）
    expect(w.find('.rd-navbar').exists()).toBe(false);

    await navTo(w, PAGE_A);

    expect(w.find('.rd-navbar').exists()).toBe(true);
    expect(frameEl(w).getAttribute('srcdoc')).toContain('A 页文档');
    expect(navUrlText(w)).toBe(PAGE_A);

    // `customizeHtml`：跳转过 ⇒ 当前页的**原始 HTML**（不是补过壳的 srcdoc）
    await w.find('[data-tool-site]').trigger('click');
    // R24：站点定制编辑器改为 `defineAsyncComponent`（首屏预算）⇒ 要等 chunk 解析 + 当页 raw 就绪
    // R24：站点定制编辑器改为 `defineAsyncComponent`（首屏预算）⇒ 等 chunk 解析出来再断言。
    // ⚠️ async 包装层自己不声明 props ⇒ `findComponent` 拿到的是包装层，值在 attrs 上；
    //    这也是「真延迟」的副作用：懒加载后组件实例的归属变了，断言方式要跟着走。
    const dlg = await vi.waitFor(() => {
      const d = w.findComponent(SiteCustomizeDialog);
      expect(d.exists()).toBe(true);
      expect(d.attributes('html') ?? '').toBe('<p id="raw-a">A 页原始 HTML</p>');
      return d;
    });
    expect(dlg.exists()).toBe(true);
  });

  test('2) back/forward 只移动游标：地址与按钮可用性跟着变，栈内容不被改写', async () => {
    const { w } = mountChapter();
    await w.vm.$nextTick();
    await navTo(w, PAGE_A);
    await navTo(w, PAGE_B);
    expect(navUrlText(w)).toBe(PAGE_B);

    const back = () => w.find('.rd-navbar .rd-nav-btn[title="后退"]');
    const fwd = () => w.find('.rd-navbar .rd-nav-btn[title="前进"]');

    // 栈顶：前进不可用
    expect(fwd().attributes('disabled')).toBeDefined();

    await back().trigger('click');
    expect(navUrlText(w)).toBe(PAGE_A);
    expect(frameEl(w).getAttribute('srcdoc')).toContain('A 页文档');
    expect(fwd().attributes('disabled')).toBeUndefined();

    await fwd().trigger('click');
    expect(navUrlText(w)).toBe(PAGE_B);
    expect(frameEl(w).getAttribute('srcdoc')).toContain('B 页文档');
    expect(fwd().attributes('disabled')).toBeDefined();

    // 再后退一次：栈仍是 3 项（正文 + A + B），没有因为来回移动被裁剪
    await back().trigger('click');
    expect(navUrlText(w)).toBe(PAGE_A);
    await back().trigger('click');
    expect(navUrlText(w)).toBe(CHAPTER_1_URL); // 栈底 = 本章正文
    expect(back().attributes('disabled')).toBeDefined();
  });

  test('3) 报文命中本书章节 ⇒ resetNav() + openChapter（同形 URL：相对 vs 绝对）', async () => {
    const { w, r } = mountChapter();
    await w.vm.$nextTick();
    await navTo(w, PAGE_A);
    expect(w.find('.rd-navbar').exists()).toBe(true);

    // 换章本身是**异步**的（mock 掉，不改 chapterIdx）⇒ 若报文分支没先 resetNav，
    // 导航条会一直挂着、iframe 继续显示跳转页
    const openChapter = vi.spyOn(r, 'openChapter').mockImplementation((async () => {}) as never);

    // 第二章在目录里写的是相对路径 `/ch2`，报文给的是绝对地址 ⇒ 归一化后同形
    postFromFrame(w, { yueduNav: { url: 'https://book.example/ch2' } });
    await flush(w);

    expect(openChapter).toHaveBeenCalledTimes(1);
    expect(openChapter.mock.calls[0]?.[0]).toMatchObject({ title: '第二章', payload: { url: '/ch2' } });
    expect(w.find('.rd-navbar').exists()).toBe(false);
    expect(frameEl(w).getAttribute('srcdoc')).toContain('本章正文');
  });

  test('4) 换章 ⇒ 栈清空、iframe 回到本章正文', async () => {
    const { w, r } = mountChapter();
    await w.vm.$nextTick();
    await navTo(w, PAGE_A);
    expect(frameEl(w).getAttribute('srcdoc')).toContain('A 页文档');

    r.chapterIdx = 1;
    r.chapter = { title: '第二章', html: '<p id="ch2">第二章正文</p>', htmlBaseUrl: 'https://book.example/ch2' };
    await w.vm.$nextTick();

    expect(w.find('.rd-navbar').exists()).toBe(false);
    const srcdoc = frameEl(w).getAttribute('srcdoc') ?? '';
    expect(srcdoc).toContain('第二章正文');
    expect(srcdoc).not.toContain('A 页文档');
  });
});
