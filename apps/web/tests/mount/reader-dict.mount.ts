// @vitest-environment jsdom
/**
 * 阅读浮层「字典窗」的渲染 / 交互契约基线（R12 C 块搬到 `useReaderDict.ts` 之前先钉住）。
 *
 * 为什么要先有它：`dict` / `dictActive` / `dictActiveHtml` / `dictActivePlain` /
 * `lookupLocalDict` / `onDictBodyClick` 要整体搬家，而它们决定的是**远端 HTML 怎么渲染**
 * （纯文本提示 vs `v-html`）与**发音/笔顺按钮归谁处理**——判错任一条，用户看到的是
 * 「查词结果变成一句莫名其妙的话」或「点发音没反应」，且都不会报错。
 *
 * 锁的是**现状**（不是理想态）：
 *  · 打开字典窗只准备 tab、一条请求都不发（点哪个 tab 查哪个）；
 *  · 默认选中第一本；切换 tab 后 `dictActiveHtml` 换成对应那本；
 *  · 「站点返回的短文本」走 `.rd-dict-note`，其余走 `.rd-dict-html`；
 *  · 正文里的发音/笔顺按钮由 `onDictBodyClick` 接管（`playDictAudio` / `playDictGif`）；
 *  · 关闭浮层只关窗（`lookupOpen=false`），**下一次查词**由 `prepareLookup` 重置结果与 activeName。
 *
 * ⚠️ 第 ⑤ 条刻意按现状写：关窗**不清空** `results` / `activeName`（`ReaderOverlay.vue` 的
 *    遮罩/关闭按钮只写 `dict.lookupOpen = false`）。搬移必须零行为变更 ⇒ 不在这里顺手加清空。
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

const { playAudio, playGif } = vi.hoisted(() => ({
  // 入参类型补齐（`noImplicitAny` 之外，`mock.calls[0][0]` 才能取到元素）——行为不变
  playAudio: vi.fn<(el: Element) => Promise<void>>(async () => {}),
  playGif: vi.fn<(el: Element) => void>(),
}));
vi.mock('../../src/utils/dict-html', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils/dict-html')>();
  return { ...actual, playDictAudio: playAudio, playDictGif: playGif };
});

const ReaderOverlay = (await import('../../src/components/ReaderOverlay.vue')).default;
const { useReaderStore } = await import('../../src/stores/reader');
const { useDictStore } = await import('../../src/stores/dict');

type ReaderStore = ReturnType<typeof useReaderStore>;
type DictStore = ReturnType<typeof useDictStore>;

let wrapper: VueWrapper | null = null;
let env: DomEnv;

/** 字典站返回体（按 `urlRule` 的 host 分派；只 mock `/api/dict/query`） */
let replies: Record<string, string> = {};

function rule(name: string, host: string, sortNumber: number) {
  return { name, urlRule: `https://${host}/d?q={{key}}`, showRule: '', enabled: true, sortNumber };
}

const RULES = [rule('甲典', 'a.example', 0), rule('乙典', 'b.example', 1)];

/** 同一个 pinia 里先建 store、再挂组件（否则组件里的 `useDictStore()` 会是另一份实例） */
function boot(): { pinia: ReturnType<typeof createPinia>; dict: DictStore; r: ReaderStore } {
  const pinia = createPinia();
  setActivePinia(pinia);
  const dict = useDictStore();
  dict.rules = RULES.map((x) => ({ ...x }));
  const r = useReaderStore();
  r.open = true;
  r.sourceId = 'src-1';
  r.chapterIdx = 0;
  r.chapter = { title: '第一章', paragraphs: ['第一段正文'] };
  r.detail = { id: 'book-1', title: '测试书', chapters: [{ title: '第一章', payload: { url: 'u1' } }] };
  return { pinia, dict, r };
}

function mountOverlay(pinia: ReturnType<typeof createPinia>, dict: DictStore, word = '苹果'): VueWrapper {
  dict.prepareLookup(word);
  const w = mount(ReaderOverlay, {
    shallow: true,
    global: { plugins: [pinia] },
    attachTo: document.body,
  });
  wrapper = w;
  return w;
}

/** 取 tab 按钮（排除右侧的「↻ 重查」按钮） */
function tabLabels(w: VueWrapper): string[] {
  return w.findAll('.rd-dict-tabs .rd-dtab-nm').map((x) => x.text());
}

async function clickTab(w: VueWrapper, name: string): Promise<void> {
  const btn = w.findAll('.rd-dict-tabs .rd-dtab').find((b) => b.find('.rd-dtab-nm').exists() && b.find('.rd-dtab-nm').text() === name);
  if (!btn) throw new Error(`找不到字典 tab：${name}`);
  await btn.trigger('click');
  await flushAsync(w);
}

/** 等 fetch → store 落结果 → 重新渲染 */
async function flushAsync(w: VueWrapper): Promise<void> {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve();
    await w.vm.$nextTick();
  }
}

beforeEach(() => {
  document.body.innerHTML = '';
  env = installDomEnv();
  env.setViewport(1280, 800);
  replies = {};
  playAudio.mockClear();
  playGif.mockClear();
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { body?: string }) => {
    if (!String(url).includes('/api/dict/query')) {
      // 其余接口（健康检查 / 用户数据…）返回空 JSON：基线只关心字典窗
      return { ok: true, status: 200, json: async () => ({}) } as unknown as Response;
    }
    const body = JSON.parse(String(init?.body ?? '{}')) as { urlRule?: string };
    const host = String(body.urlRule ?? '').replace(/^https:\/\//, '').split('/')[0] ?? '';
    return { json: async () => ({ text: replies[host] ?? '' }) } as unknown as Response;
  }));
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  env.restore();
  document.body.innerHTML = '';
});

describe('字典窗（搬到 useReaderDict 的前置基线）', () => {
  test('1) 选中词打开字典窗 ⇒ 结果列表 = 启用字典的 tab，默认选中第一本', async () => {
    replies = { 'a.example': '<b>A 释义</b>', 'b.example': '<b>B 释义</b>' };
    const { pinia, dict } = boot();

    const w = mountOverlay(pinia, dict);

    expect(dict.lookupOpen).toBe(true);
    expect(dict.word).toBe('苹果');
    expect(w.findAll('.rd-dict-mask').length).toBe(1);
    expect(tabLabels(w)).toEqual(['甲典', '乙典']);
    // 默认选中第一本（模板 `on` 类），且**一条请求都没发**
    expect(dict.activeName).toBe('甲典');
    expect(w.find('.rd-dict-tabs .rd-dtab.on .rd-dtab-nm').text()).toBe('甲典');
    expect(w.find('.rd-dict-idle').text()).toContain('点上面的字典标签开始查询');
    // 一条字典请求都没发（其余接口与字典窗无关，不计）
    const dictCalls = (fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls
      .filter((c) => String(c[0]).includes('/api/dict/query'));
    expect(dictCalls).toEqual([]);
  });

  test('2) 切换词典 tab ⇒ 查询该本，`dictActiveHtml` 换成对应本', async () => {
    replies = { 'a.example': '<b>A 释义</b>', 'b.example': '<b>B 释义</b>' };
    const { pinia, dict } = boot();

    const w = mountOverlay(pinia, dict);
    await clickTab(w, '甲典');
    expect(dict.activeName).toBe('甲典');
    expect(w.find('.rd-dict-html').html()).toContain('A 释义');

    await clickTab(w, '乙典');
    expect(dict.activeName).toBe('乙典');
    expect(w.find('.rd-dict-html').html()).toContain('B 释义');
    expect(w.find('.rd-dict-html').html()).not.toContain('A 释义');
  });

  test('3) 「站点返回短文本」与「释义 HTML」两个渲染分支各命中一次', async () => {
    replies = { 'a.example': '<b>A 释义</b>', 'b.example': '未收录该词' };
    const { pinia, dict } = boot();

    const w = mountOverlay(pinia, dict);
    await clickTab(w, '甲典');
    expect(w.find('.rd-dict-html').exists()).toBe(true);
    expect(w.find('.rd-dict-note').exists()).toBe(false);

    await clickTab(w, '乙典');
    expect(w.find('.rd-dict-note').exists()).toBe(true);
    expect(w.find('.rd-dict-note-t').text()).toBe('未收录该词');
    expect(w.find('.rd-dict-html').exists()).toBe(false);
  });

  test('4) 词典正文里的发音/笔顺按钮 ⇒ 走 playDictAudio / playDictGif', async () => {
    replies = {
      'a.example': '<button data-audio="//a.example/audio/apple.mp3">🔊</button>'
        + '<div class="glyph" data-gif="//a.example/kai/82F9.gif"><button>笔顺</button></div>',
      'b.example': '<b>B 释义</b>',
    };
    const { pinia, dict } = boot();

    const w = mountOverlay(pinia, dict);
    await clickTab(w, '甲典');

    // `decorateDictHtml` 把 data-audio / data-gif 补全成 data-dict-*（消毒与渲染前处理本次不动）
    const audio = w.find('.rd-dict-html [data-dict-audio]');
    const gif = w.find('.rd-dict-html [data-dict-gif]');
    expect(audio.exists()).toBe(true);
    expect(gif.exists()).toBe(true);

    await audio.trigger('click');
    expect(playAudio).toHaveBeenCalledTimes(1);
    expect((playAudio.mock.calls[0]?.[0] as Element).hasAttribute('data-dict-audio')).toBe(true);

    await gif.trigger('click');
    expect(playGif).toHaveBeenCalledTimes(1);
    expect((playGif.mock.calls[0]?.[0] as Element).hasAttribute('data-dict-gif')).toBe(true);
  });

  test('5) 关闭字典浮层 ⇒ 关窗；下一次查词重置结果与 activeName', async () => {
    replies = { 'a.example': '<b>A 释义</b>', 'b.example': '<b>B 释义</b>' };
    const { pinia, dict } = boot();

    const w = mountOverlay(pinia, dict);
    await clickTab(w, '乙典');
    expect(dict.activeName).toBe('乙典');

    const mask = w.find('.rd-dict-mask');
    await mask.trigger('mousedown');
    await mask.trigger('click');
    await w.vm.$nextTick();
    expect(dict.lookupOpen).toBe(false);
    expect(w.find('.rd-dict-mask').exists()).toBe(false);

    // 现状：关窗不清空（见文件头注释 ⑤）；再查新词时由 prepareLookup 整批重置
    dict.prepareLookup('梨');
    await w.vm.$nextTick();
    expect(dict.word).toBe('梨');
    expect(dict.activeName).toBe('甲典');
    expect(dict.results.map((x) => x.state)).toEqual(['idle', 'idle']);
    expect(dict.results.every((x) => x.text === '')).toBe(true);
  });
});
