// @vitest-environment jsdom
/**
 * 嗅探条 / 手动嗅探的 DOM 契约基线（R12 G 块搬到 `useReaderSniff.ts` 之前先钉住）。
 *
 * 为什么要先有它：`openSniffPlayer`（选源优先级 + 播放器接线）与 `manualSniff`（后台取原页
 * → `mediaFromRaw` → 播放器）都是一长串**短路判定**，搬错一条用户看到的是
 * 「点了播放没反应」或「播了别的集」。jsdom 里能稳定锁住的只有**外部可证的副作用**：
 *  · 引擎没下发 `media`（webView/preloadJs 型 RSS 源）时出现「嗅」徽标；
 *  · 点它 ⇒ 取当前页 HTML、抽出直链、交给 `player.openDirect`（带 sourceId 走代理）；
 *  · 抽不到 ⇒ **逐字**提示，不静默；
 *  · 引擎已下发 `chapter.media` ⇒ 嗅探条浮出，点「▶ 唤起播放器」⇒ 播那条直链。
 *
 * ⚠️ 锁的是**现状**：手动嗅探命中后是**直接** `player.openDirect`（没有「先弹 dock 再点候选」
 *   这一步）；搬移必须零行为变更，所以基线按现状写。
 *
 * 不断言的部分：底部嗅探条的视觉收缩动画（纯 CSS）、真实取页网络（`fetchWebPage` 被替换）。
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

/** 手动嗅探的取页结果（按用例替换 `page.raw`） */
const { page } = vi.hoisted(() => ({ page: { raw: '' } }));
vi.mock('../../src/utils/web-doc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils/web-doc')>();
  return {
    ...actual,
    fetchWebPage: async () => ({ raw: page.raw, doc: '' }),
  };
});

const ReaderOverlay = (await import('../../src/components/ReaderOverlay.vue')).default;
const { useReaderStore } = await import('../../src/stores/reader');
const { usePlayerStore } = await import('../../src/stores/player');
const { useToasts } = await import('../../src/toast');

type ReaderStore = ReturnType<typeof useReaderStore>;
type PlayerStore = ReturnType<typeof usePlayerStore>;

let wrapper: VueWrapper | null = null;
let env: DomEnv;

/** 手动嗅探的页面：`vodplay` 路径 + 带 m3u8 提示（`canManualSniff` 的两条判据） */
const MANUAL_PAGE_URL = 'https://site.example/vodplay/abc-1-1.html';

function mountOverlay(setup: (r: ReaderStore) => void): { w: VueWrapper; r: ReaderStore; player: PlayerStore } {
  const pinia = createPinia();
  setActivePinia(pinia);
  const r = useReaderStore();
  r.open = true;
  r.sourceId = 'src-1';
  r.chapterIdx = 0;
  setup(r);
  const player = usePlayerStore();
  const w = mount(ReaderOverlay, {
    shallow: true,
    global: { plugins: [pinia] },
    attachTo: document.body,
  });
  wrapper = w;
  return { w, r, player };
}

function toastTexts(): string[] {
  return useToasts().items.value.map((t) => `${t.level}:${t.text}`);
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
  page.raw = '';
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  vi.restoreAllMocks();
  env.restore();
  document.body.innerHTML = '';
});

describe('嗅探条 / 手动嗅探（搬到 useReaderSniff 的前置基线）', () => {
  test('1) 手动嗅探出候选 ⇒ 交给播放器（带 sourceId / format）', async () => {
    page.raw = '<html><body><video src="/media/a.m3u8"></video></body></html>';
    const { w, player } = mountOverlay((r) => {
      r.rssArticle = true;
      r.chapter = {
        title: '第一集',
        payload: { url: MANUAL_PAGE_URL },
        html: '<html><body><video src="/media/a.m3u8"></video></body></html>',
        htmlBaseUrl: MANUAL_PAGE_URL,
      };
    });
    const openDirect = vi.spyOn(player, 'openDirect').mockImplementation(() => {});

    const badge = w.find('[data-manual-sniff] .rd-sniff-badge');
    expect(badge.exists()).toBe(true);
    await badge.trigger('click');
    await flush(w);

    expect(openDirect).toHaveBeenCalledTimes(1);
    expect(openDirect.mock.calls[0]?.[0]).toMatchObject({
      sourceId: 'src-1',
      url: 'https://site.example/media/a.m3u8',
      format: 'm3u8',
    });
  });

  test('2) 手动嗅探没有候选 ⇒ 逐字提示，不静默', async () => {
    page.raw = '<html><body><p>暂无播放资源</p></body></html>';
    const { w, player } = mountOverlay((r) => {
      r.rssArticle = true;
      r.chapter = {
        title: '第一集',
        payload: { url: MANUAL_PAGE_URL },
        // 章节原文要「看起来像播放页」才有「嗅」徽标（canManualSniff 的第二条判据）；
        // 取回的原始页里没有候选 ⇒ 走「没嗅探到」分支
        html: '<html><body><video></video></body></html>',
        htmlBaseUrl: MANUAL_PAGE_URL,
      };
    });
    const openDirect = vi.spyOn(player, 'openDirect').mockImplementation(() => {});

    await w.find('[data-manual-sniff] .rd-sniff-badge').trigger('click');
    await flush(w);

    expect(openDirect).not.toHaveBeenCalled();
    expect(toastTexts()).toContain('info:本页没有嗅探到可播放的媒体地址（可能需要先点击/滑动让播放器加载）');
  });

  test('3) 引擎已下发 chapter.media ⇒ 嗅探条浮出，点「▶ 唤起播放器」播那条直链', async () => {
    const { w, player } = mountOverlay((r) => {
      r.detail = null; // 无目录 ⇒ openDirect 直链直放（有目录会走 openSession，见 openSniffPlayer 注释）
      r.chapter = {
        title: '第一集',
        payload: { url: 'https://site.example/vodplay/abc-1-1.html' },
        media: { url: 'https://cdn.example/v.m3u8', format: 'm3u8' },
      };
    });
    const openDirect = vi.spyOn(player, 'openDirect').mockImplementation(() => {});

    expect(w.find('[data-sniff-dock]').exists()).toBe(true);
    expect(w.find('[data-manual-sniff]').exists()).toBe(false); // 与手动嗅探互斥

    await w.find('[data-sniff-play]').trigger('click');
    await flush(w);

    expect(openDirect).toHaveBeenCalledTimes(1);
    expect(openDirect.mock.calls[0]?.[0]).toMatchObject({
      sourceId: 'src-1',
      url: 'https://cdn.example/v.m3u8',
      format: 'm3u8',
    });
  });
});
