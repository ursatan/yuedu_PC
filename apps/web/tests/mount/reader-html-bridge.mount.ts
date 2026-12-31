// @vitest-environment jsdom
/**
 * **HTML 正文壳 + 报文桥**（`htmlDoc` 组装 / `onHtmlFrameMessage` / `java` 垫片宿主消费）的
 * DOM 契约基线（R13 A 块搬到 `composables/useReaderHtmlShell.ts` 之前先钉住）。
 *
 * 为什么要先有它：这一段是**沙箱 iframe ↔ 宿主**的唯一信道，六类报文的**来源过滤 + 分发顺序 +
 * 短路语义**任何一条搬错，用户看到的是「点链接两处都动」「滚轮失灵」「播放器不弹」「RPC 超时」——
 * 全部静默、全部不报错。jsdom 里能稳定锁住的只有**外部可证结果**：
 *  · 非本 iframe（`e.source` 不匹配）的报文一律忽略（`#444` 多宿主串扰回归）；
 *  · `yueduWheel` 只在**非分页**时把滚动量交给 `.se-body`（分页是横向翻页语义）；
 *  · `yueduNav.kind==='legado'` 走**统一派发器** `dispatchSchemeImport`（不是页内跳转）；
 *  · `yueduReaderJava{id}` 的回填**只发给本 iframe 的 `contentWindow`**（不广播）；
 *  · `frameDoc` 一变（换页/换章）⇒ 旧页的 LIVE 观察结果作废（嗅探条不挂旧直链）。
 *
 * ⚠️ 锁的是**现状**：`postMessage` 目标仍是 `'*'`（父→子改 origin 技术上不可行）。
 *   `#R14` 起父页侧多了两条**零行为变更**的收紧：`e.origin !== 'null'` 的报文忽略；
 *   未知报文键打一条限流 `console.warn`（只观测，不改变任何分支走向 —— 用例 6/7 钉住）。
 *
 * 不断言的部分：桥脚本注入到子文档里的内容（`html-shell.ts` 一字不动，由既有
 * `html-*.test.ts` 覆盖）、真实取页/解析网络（`fetchWebPage` / `fetch` 被替换）。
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

/** 页内跳转的取页结果（只有 `doc` 参与本基线；`raw` 给站点定制左栏） */
const { pages } = vi.hoisted(() => ({ pages: new Map<string, { raw: string; doc: string }>() }));
vi.mock('../../src/utils/web-doc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils/web-doc')>();
  return {
    ...actual,
    fetchWebPage: async (url: string) => pages.get(url) ?? { raw: '', doc: '' },
  };
});

const ReaderOverlay = (await import('../../src/components/ReaderOverlay.vue')).default;
const { useReaderStore } = await import('../../src/stores/reader');
const { setSchemeImportHandler } = await import('../../src/utils/scheme-import');

type ReaderStore = ReturnType<typeof useReaderStore>;

const CHAPTER_URL = 'https://book.example/ch1';
const NAV_URL = 'https://other.example/page.html';

let wrapper: VueWrapper | null = null;
let env: DomEnv;

function mountChapter(): { w: VueWrapper; r: ReaderStore } {
  const pinia = createPinia();
  setActivePinia(pinia);
  const r = useReaderStore();
  r.open = true;
  r.sourceId = 'src-bridge';
  r.viewMode = 'scroll';
  r.chapterIdx = 0;
  r.chapter = { title: '第一章', html: '<p id="ch1">本章正文</p>', htmlBaseUrl: CHAPTER_URL };
  r.detail = { id: 'book-bridge', title: '测试书', chapters: [{ title: '第一章', payload: { url: CHAPTER_URL } }] };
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

function frameWindow(w: VueWrapper): Window {
  return frameEl(w).contentWindow as Window;
}

function postFromFrame(w: VueWrapper, data: unknown, origin = 'null'): void {
  // `#R14`：沙箱正文 iframe（无 allow-same-origin）的报文 origin 恒为字符串 'null'
  window.dispatchEvent(new MessageEvent('message', { data, source: frameWindow(w), origin }));
}

async function flush(w: VueWrapper): Promise<void> {
  for (let i = 0; i < 12; i += 1) {
    await Promise.resolve();
    await w.vm.$nextTick();
  }
}

beforeEach(() => {
  document.body.innerHTML = '';
  env = installDomEnv();
  env.setViewport(1280, 800);
  pages.clear();
  pages.set(NAV_URL, { raw: '<p>raw</p>', doc: '<html><body><p id="nav">跳转后的页面</p></body></html>' });
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  setSchemeImportHandler(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  env.restore();
  document.body.innerHTML = '';
});

describe('HTML 壳 + 报文桥（搬到 useReaderHtmlShell 的前置基线）', () => {
  test('1) 非本 iframe（e.source 不匹配）⇒ 一律忽略（`#444` 回归）', async () => {
    const { w } = mountChapter();
    await w.vm.$nextTick();

    const got: string[] = [];
    setSchemeImportHandler((u) => got.push(u));
    const body = w.find('.se-body').element;

    // 三类副作用都要证明「没发生」：滚动 / 导入派发 / 页内跳转
    window.dispatchEvent(new MessageEvent('message', { data: { yueduWheel: 120 }, source: {} as Window }));
    window.dispatchEvent(new MessageEvent('message', {
      data: { yueduNav: { url: 'legado://import/bookSource?src=https://x.example/a.json', kind: 'legado' } },
      source: {} as Window,
    }));
    window.dispatchEvent(new MessageEvent('message', {
      data: { yueduNav: { url: NAV_URL } },
      source: {} as Window,
    }));
    await flush(w);

    expect(env.scrollCalls.filter((c) => c.el === body)).toEqual([]);
    expect(got).toEqual([]);
    expect(w.find('.rd-navbar').exists()).toBe(false);
    expect(frameEl(w).getAttribute('srcdoc')).not.toContain('跳转后的页面');
  });

  test('2) yueduWheel：非分页 ⇒ `.se-body` scrollBy；分页 ⇒ 不滚（横向翻页语义）', async () => {
    const { w, r } = mountChapter();
    await w.vm.$nextTick();
    const body = w.find('.se-body').element;

    postFromFrame(w, { yueduWheel: 120 });
    await w.vm.$nextTick();
    expect(env.scrollCalls.filter((c) => c.el === body && c.kind === 'by' && c.top === 120)).toHaveLength(1);

    // 切到分页档：同一个报文不再触发纵向滚动
    r.viewMode = 'paged';
    await w.vm.$nextTick();
    postFromFrame(w, { yueduWheel: 240 });
    await w.vm.$nextTick();
    expect(env.scrollCalls.filter((c) => c.el === body && c.top === 240)).toEqual([]);
  });

  test('3) yueduNav.kind===\'legado\' ⇒ 走 dispatchSchemeImport（不是页内跳转）', async () => {
    const { w } = mountChapter();
    await w.vm.$nextTick();

    const got: string[] = [];
    setSchemeImportHandler((u) => got.push(u));
    const deepLink = 'legado://import/bookSource?src=https://x.example/a.json';

    postFromFrame(w, { yueduNav: { url: deepLink, kind: 'legado' } });
    await flush(w);

    expect(got).toEqual([deepLink]);
    // 深链不是网页：不能把 iframe 换成它，也不能出现导航条
    expect(w.find('.rd-navbar').exists()).toBe(false);
    expect(frameEl(w).getAttribute('srcdoc')).toContain('本章正文');
  });

  test('4) yueduReaderJava{id} 的解析结果只回填本 iframe 的 contentWindow', async () => {
    const { w } = mountChapter();
    await w.vm.$nextTick();

    // 干扰项：文档里另一个 iframe（回填不许广播到它）
    const decoy = document.createElement('iframe');
    document.body.appendChild(decoy);
    const decoyPost = vi.spyOn(decoy.contentWindow as Window, 'postMessage').mockImplementation((() => {}) as never);
    const cw = frameWindow(w);
    const framePost = vi.spyOn(cw, 'postMessage').mockImplementation((() => {}) as never);

    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true, status: 200,
      json: async () => ({ ok: true, url: 'https://cdn.example/v.m3u8', kind: 'video', reason: '' }),
    }) as unknown as Response));

    postFromFrame(w, { yueduReaderJava: { m: 'resolve', args: ['https://site.example/play/1'], id: 7 } });
    await flush(w);

    expect(framePost).toHaveBeenCalledTimes(1);
    expect(framePost.mock.calls[0]?.[0]).toEqual({
      yueduReaderJavaResult: { id: 7, value: 'https://cdn.example/v.m3u8' },
    });
    // 现状：目标仍是 `'*'`（本轮禁止改 origin）
    expect(framePost.mock.calls[0]?.[1]).toBe('*');
    expect(decoyPost).not.toHaveBeenCalled();
  });

  test('5) frameDoc 变化 ⇒ liveSniff 清空（嗅探条不挂旧页直链）', async () => {
    const { w } = mountChapter();
    await w.vm.$nextTick();

    // 正文页的 LIVE 桥报一条正在播放的直链 ⇒ 嗅探条浮出
    postFromFrame(w, {
      yueduLiveMedia: { items: [{ u: 'https://cdn.example/live/v.m3u8', t: '第 1 集' }], cur: 'https://cdn.example/live/v.m3u8' },
    });
    await flush(w);
    expect(w.find('[data-sniff-dock]').exists()).toBe(true);

    // 跳到一页「没有媒体」的页面 ⇒ frameDoc 变了 ⇒ 旧页的 liveSniff 必须作废
    postFromFrame(w, { yueduNav: { url: NAV_URL } });
    await flush(w);
    expect(frameEl(w).getAttribute('srcdoc')).toContain('跳转后的页面');
    expect(w.find('[data-sniff-dock]').exists()).toBe(false);
  });

  test("6) `e.source` 命中但 `e.origin` 不是 'null' ⇒ 一律忽略（`#R14`）", async () => {
    const { w } = mountChapter();
    await w.vm.$nextTick();
    const body = w.find('.se-body').element;
    const got: string[] = [];
    setSchemeImportHandler((u) => got.push(u));

    // 同一个 iframe window，但报文声称来自 https://evil.example ⇒ 三类副作用都不许发生
    postFromFrame(w, { yueduWheel: 120 }, 'https://evil.example');
    postFromFrame(w, { yueduNav: { url: NAV_URL } }, 'https://evil.example');
    postFromFrame(w, {
      yueduNav: { url: 'legado://import/bookSource?src=https://x.example/a.json', kind: 'legado' },
    }, 'https://evil.example');
    await flush(w);

    expect(env.scrollCalls.filter((c) => c.el === body)).toEqual([]);
    expect(got).toEqual([]);
    expect(frameEl(w).getAttribute('srcdoc')).toContain('本章正文');
    expect(frameEl(w).getAttribute('srcdoc')).not.toContain('跳转后的页面');

    // 同一批报文换成 origin='null' ⇒ 照常生效（证明被拦的是 origin，不是报文本身）
    postFromFrame(w, { yueduWheel: 120 });
    await w.vm.$nextTick();
    expect(env.scrollCalls.filter((c) => c.el === body && c.top === 120)).toHaveLength(1);
  });

  test('7) 未知报文键 ⇒ 无副作用 + 限流 warn（每 60s 最多 5 条，`#R14`）', async () => {
    const { w } = mountChapter();
    await w.vm.$nextTick();
    const body = w.find('.se-body').element;
    const got: string[] = [];
    setSchemeImportHandler((u) => got.push(u));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    for (let i = 0; i < 8; i += 1) postFromFrame(w, { yueduUnknownKey: i, yueduAnother: 'x' });
    await flush(w);

    // 零副作用：不滚、不跳、不派发导入
    expect(env.scrollCalls.filter((c) => c.el === body)).toEqual([]);
    expect(got).toEqual([]);
    expect(frameEl(w).getAttribute('srcdoc')).toContain('本章正文');

    // 只数本桥的日志行（同一窗口里可能还有其它模块的 warn，例如拉取失败提示）
    const bridgeLines = (): string[] => warn.mock.calls
      .map((c) => String(c[0]))
      .filter((l) => l.startsWith('[reader-bridge]'));
    const lines = bridgeLines();
    expect(lines).toHaveLength(5); // 限流：8 条只放 5 条
    expect(lines[0]).toMatch(/^\[reader-bridge\] 未知报文键：yueduUnknownKey,yueduAnother$/);

    // 已知键不触发这条 warn（同一个 mock 里再发一条滚轮报文）
    postFromFrame(w, { yueduWheel: 40 });
    await w.vm.$nextTick();
    expect(bridgeLines()).toHaveLength(5);
  });
});
