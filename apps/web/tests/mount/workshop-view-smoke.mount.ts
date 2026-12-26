// @vitest-environment jsdom
/**
 * **WorkshopView 挂载用例**（P2-37 / R36 T3）。
 *
 * 只测结构与状态：三栏骨架、左栏源列表可滚（滚动位置不被挑选动作重置）、
 * 切 tab 后已输入的内容不丢；不测像素、不打后端。
 *
 * 口径说明：需求单写的「左栏 HTML 源码可滚动」，落到现状是**左栏源列表 `.ws-list`**
 * （`flex:1; overflow:auto`）与**中栏编辑器的 JSON 源码区**（`.we-body`）两处滚动容器。
 * 用例断言的是「左栏列表滚过之后，选中另一个源不会把滚动位置打回顶部」——
 * 这是用户能感知的那一半，比断言 CSS 的 `overflow` 更有意义（jsdom 不跑布局）。
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { VueWrapper } from '@vue/test-utils';
import { installDomEnv, type DomEnv } from './dom-env';

const routeQuery: { id: string } = { id: 'src-1' };
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: routeQuery }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('../../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api')>();
  return {
    ...actual,
    runAction: vi.fn(async () => ({ items: [], filters: [] })),
    verifySourceStream: vi.fn(async () => ({ ok: true, logs: [], respondedMs: 1 })),
    setSourceVariable: vi.fn(async () => ({ ok: true })),
  };
});

const WorkshopView = (await import('../../src/views/WorkshopView.vue')).default;
const { useSourcesStore } = await import('../../src/stores/sources');

/** 30 条源：足够把左栏列表撑出滚动量，同时验证「不截断」 */
const SOURCES = Array.from({ length: 30 }, (_, i) => ({
  id: `src-${i + 1}`,
  name: `测试源 ${i + 1}`,
  kind: 'legado' as const,
  group: '',
  state: { enabled: true, searchEnabled: true, exploreEnabled: true },
  raw: { bookSourceName: `测试源 ${i + 1}`, bookSourceUrl: `https://site-${i + 1}.test` },
}));

let wrapper: VueWrapper | null = null;
let env: DomEnv;

async function mountView() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const st = useSourcesStore();
  st.sources = SOURCES as never;
  st.loaded = true;
  const w = mount(WorkshopView, { global: { plugins: [pinia] }, attachTo: document.body });
  wrapper = w;
  await w.vm.$nextTick();
  await w.vm.$nextTick();
  return w;
}

beforeEach(() => {
  document.body.innerHTML = '';
  env = installDomEnv();
  env.setViewport(1440, 900);
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  env.restore();
  vi.clearAllMocks();
});

describe('WorkshopView 挂载基线', () => {
  test('1) 三栏都在，且左栏源列表可滚动（30 条不截断、滚动位置不被挑选重置）', async () => {
    const w = await mountView();

    // 三栏骨架
    expect(w.find('.ws-left').exists()).toBe(true);
    expect(w.find('.ws-mid').exists()).toBe(true);
    expect(w.find('.ws-right').exists()).toBe(true);

    // 左栏：筛选框 + 源列表（30 条一条不少）
    const list = w.find('.ws-left .ws-list');
    expect(list.exists()).toBe(true);
    expect(w.findAll('.ws-left .ws-item').length).toBe(SOURCES.length);

    // 「可滚动」：把滚动位置推到中间，再点另一个源 ⇒ 位置必须还在（不能被重渲染打回顶部）
    env.setSize(list.element, { height: 240, scrollHeight: 1200 });
    (list.element as HTMLElement).scrollTop = 480;
    const other = w.findAll('.ws-item')[10]!;
    await other.trigger('click');
    await w.vm.$nextTick();
    expect((list.element as HTMLElement).scrollTop).toBe(480);

    // 中栏：编辑器在位（JSON 源码区是它自己的滚动容器）
    expect(w.find('.ws-mid .we').exists()).toBe(true);
    expect(w.find('.ws-mid .we-body').exists()).toBe(true);
  });

  test('2) 切 tab 不丢已输入内容：搜索全链 ↔ 发现全链 后关键词还在', async () => {
    const w = await mountView();

    const input = w.find('.ws-right .chain-in:not(.mono)');
    expect(input.exists()).toBe(true);
    await input.setValue('测试关键词');

    // 切到「发现全链」再切回来（两个 tab 的 body 是 v-if 互斥，输入框会被卸载重建）
    await w.findAll('.ws-right .chain-tab').find((b) => b.text() === '发现全链')!.trigger('click');
    expect(w.find('.ws-right .chain-in:not(.mono)').exists()).toBe(false);
    expect(w.find('.ws-right .chain-in.mono').exists()).toBe(true);
    await w.findAll('.ws-right .chain-tab').find((b) => b.text() === '搜索全链')!.trigger('click');

    // 值来自组件状态（`runKeyword`），不是输入框 DOM ⇒ 切回来必须还在
    expect((w.find('.ws-right .chain-in:not(.mono)').element as HTMLInputElement).value).toBe('测试关键词');
  });
});
