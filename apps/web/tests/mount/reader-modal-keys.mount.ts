// @vitest-environment jsdom
/**
 * `ReaderOverlay.vue` **键盘 × 整屏浮层态** 的挂载级基线（第 4 组「键盘」搬移的前置）。
 *
 * ## 为什么要有这一层
 * `onKey` 里唯一按「有没有浮层压着」分流的地方是 `readerModalOpen()` —— 它决定 **Enter** 要不要
 * 继续去看目录（其余按键都不看它）。搬 `onKey` 之前必须先把这张「哪种浮层态下哪些键不生效」
 * 的表钉死，否则搬完只剩人眼比对。
 *
 * `readerModalOpen()` 实测依赖 **14 个**开关态（任务书写 13，漏数的是右键菜单 `ctxMenuOpen`；
 * 它虽然长得像菜单，但在 `onReaderEsc` 层级栈里与整屏对话框同列，故一并纳入）：
 *   对话框 12：`addShelfOpen` / `hlNoteOpen` / `readStyleOpen` / `ruleEditDraft` / `hrRulesOpen` /
 *              `hlStyleOpen` / `effReplacesOpen` / `manualRulesOpen` / `replaceDraft` / `cacheOpen` /
 *              `switchDlgOpen` / `dict.lookupOpen`
 *   浮层菜单 2：`ctxMenuOpen`（`#807`）/ `selMenuOpen`
 *
 * ## 锁的是什么（只锁现有行为，不改任何逻辑）
 * 每个浮层态两条断言：
 *  ① `readerModalOpen()` 为真 —— 这个态确实在守卫名单里（名字改了/漏加了立刻红）；
 *  ② Enter **不开**目录，而 `→` **照旧**翻章 —— 即「守卫只拦 Enter，不拦方向键」。
 * 另有一条对照：没有任何浮层时 Enter 能开目录（说明 ② 的「不开」不是测试构造失败）。
 *
 * ## 状态怎么造
 * 这些开关态都是组件内的 `ref`（`<script setup>` 的 setupState），没有 props 也没有 store 入口，
 * 用真实 UI 逐个点开需要 14 套操作链（多数还依赖选区/菜单位置）。这里统一从 **setupState 写值**
 * 直接构造状态 —— 只改「测试怎么摆出这个态」，断言打的仍是组件真实的 `readerModalOpen()` 与
 * 真实的 `window` keydown 监听（`onKey` 在 `onMounted` 里注册）。
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { VueWrapper } from '@vue/test-utils';
import { installDomEnv, type DomEnv } from './dom-env';

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));

// jsdom 没有 IndexedDB：章节缓存与音频缓存替身成空实现（与另两个挂载基线同口径）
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

const CHAPTERS = [
  { title: '第一章 起始', payload: { url: 'u1' } },
  { title: '第二章 转折', payload: { url: 'u2' } },
  { title: '第三章 收束', payload: { url: 'u3' } },
];

/** `<script setup>` 的 setupState（vitest 是 dev 构建，`$.setupState` 可读可写） */
type SetupState = Record<string, unknown> & {
  readerModalOpen: () => boolean;
  dict: { lookupOpen: boolean };
};

let wrapper: VueWrapper | null = null;
// Enter 打开目录后组件会 `scrollIntoView` 定位当前章（jsdom 没有该 API ⇒ 未捕获异常）；
// `installDomEnv` 只补能力、不改逻辑。
let env: DomEnv;

function mountOverlay(): { wrapper: VueWrapper; r: ReaderStore; ss: SetupState } {
  const pinia = createPinia();
  setActivePinia(pinia);
  const r = useReaderStore();
  r.open = true;
  r.chapter = { title: '第一章 起始', paragraphs: ['正文'] } as never;
  r.detail = { id: 'book-1', title: '测试书', chapters: CHAPTERS } as never;
  r.chapterIdx = 0;
  const w = mount(ReaderOverlay, {
    shallow: true,
    global: { plugins: [pinia] },
    attachTo: document.body,
  });
  wrapper = w;
  const ss = (w.vm as unknown as { $: { setupState: SetupState } }).$.setupState;
  return { wrapper: w, r, ss };
}

beforeEach(() => {
  document.body.innerHTML = '';
  env = installDomEnv();
  env.setViewport(1280, 800);
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  env.restore();
});

/**
 * 14 个开关态：`key` 用于断言消息，`open` 只做「把该态摆出来」。
 * 对象型的两个 draft（`ruleEditDraft` / `replaceDraft`）用空壳即可 —— 它们只是
 * `v-if` 的真值判据 + 传给被 shallow 打桩的子对话框，组件内部不再读字段。
 */
const MODALS: Array<{ key: string; label: string; open: (ss: SetupState) => void }> = [
  { key: 'addShelfOpen', label: '#490 加入书架', open: (ss) => { ss.addShelfOpen = true; } },
  { key: 'hlNoteOpen', label: '高亮笔记输入', open: (ss) => { ss.hlNoteOpen = true; } },
  { key: 'readStyleOpen', label: '阅读样式面板', open: (ss) => { ss.readStyleOpen = true; } },
  { key: 'ruleEditDraft', label: '#262 高亮规则编辑（新建）', open: (ss) => { ss.ruleEditDraft = {}; } },
  { key: 'hrRulesOpen', label: '高亮规则列表', open: (ss) => { ss.hrRulesOpen = true; } },
  { key: 'hlStyleOpen', label: '高亮样式', open: (ss) => { ss.hlStyleOpen = true; } },
  { key: 'effReplacesOpen', label: '生效中的替换规则', open: (ss) => { ss.effReplacesOpen = true; } },
  { key: 'manualRulesOpen', label: '手动替换规则', open: (ss) => { ss.manualRulesOpen = true; } },
  { key: 'replaceDraft', label: '#260 净化规则（选区新建）', open: (ss) => { ss.replaceDraft = {}; } },
  { key: 'cacheOpen', label: '缓存治理面板', open: (ss) => { ss.cacheOpen = true; } },
  { key: 'switchDlgOpen', label: '换源对话框', open: (ss) => { ss.switchDlgOpen = true; } },
  { key: 'dict.lookupOpen', label: '词典浮层', open: (ss) => { ss.dict.lookupOpen = true; } },
  { key: 'ctxMenuOpen', label: '#807 右键菜单', open: (ss) => { ss.ctxMenuOpen = true; } },
  { key: 'selMenuOpen', label: '选区菜单', open: (ss) => { ss.selMenuOpen = true; } },
];

describe('第 4 组 键盘 × 整屏浮层态（readerModalOpen 守卫表）', () => {
  test('对照：没有任何浮层 ⇒ Enter 打开目录（说明下面的「不开」不是构造失败）', async () => {
    const { wrapper: w, ss } = mountOverlay();
    expect(ss.readerModalOpen()).toBe(false);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await w.vm.$nextTick();
    expect(w.find('.rd-toc').exists()).toBe(true);
  });

  for (const m of MODALS) {
    test(`${m.key}（${m.label}）压着时：Enter 不开目录，→ 仍翻章`, async () => {
      const { wrapper: w, r, ss } = mountOverlay();
      m.open(ss);
      await w.vm.$nextTick();

      // ① 这个态确实在守卫名单里
      expect(ss.readerModalOpen(), `${m.key} 必须让 readerModalOpen() 为真`).toBe(true);

      // ② Enter 被拦：目录不开（对照用例里同样的按键会开）
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      await w.vm.$nextTick();
      expect(w.find('.rd-toc').exists(), `${m.key} 压着时 Enter 不该开目录`).toBe(false);

      // ③ 方向键不受这个守卫影响（现有语义：只有 Enter 看 readerModalOpen）
      const spy = vi.spyOn(r, 'chOffset');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
      expect(spy, `${m.key} 压着时 → 仍应翻章`).toHaveBeenCalledWith(1);
    });
  }
});
