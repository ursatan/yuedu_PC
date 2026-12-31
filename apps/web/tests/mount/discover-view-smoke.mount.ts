// @vitest-environment jsdom
/**
 * **DiscoverView 挂载用例**（P2-37 / R36 T3）。
 *
 * 只测结构与状态：左/右栏骨架、空态文案、卡片数与注入的数据条数一致；不测像素。
 * 网络一律打桩（`getEngines` / `getSourcesPayload` / `runAction`），用例自己往
 * `disc.bucket('legado')` 里写状态 —— 这样断言的是**渲染契约**，不是接口。
 *
 * 口径差（记录，不改产品）：需求单写「卡片数与 `limit` 一致」，但发现页/`stores/discover`
 * 里没有 `limit`（分页靠 `page` / `hasMore` / `nextUrl`），所以用例断言的是
 * 「卡片数 = 注入的 `items` 条数」（不多不少、不截断）。
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { VueWrapper } from '@vue/test-utils';
import { installDomEnv, type DomEnv } from './dom-env';

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {}, meta: { kinds: ['legado'] } }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('../../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api')>();
  return {
    ...actual,
    getEngines: vi.fn(async () => []),
    getSourcesPayload: vi.fn(async () => ({ sources: [], removed: [], trash: [] })),
    /**
     * R124（F-18）：发现页改成只拉**轻量投影**（`loadSummary()` → `getSourcesSummary`）。
     * 不打桩的话它会走真实 `fetch`，在 `afterEach` 还原 dom 桩之后才 resolve ⇒
     * 回调里 `new IntersectionObserver` 撞上「已还原成未定义」而报
     * `IntersectionObserver is not a constructor`（用例全绿但 vitest 判 unhandled error）。
     */
    getSourcesSummary: vi.fn(async () => ({ total: 0, sources: [] })),
    runAction: vi.fn(async () => ({ items: [], filters: [] })),
  };
});

const DiscoverView = (await import('../../src/views/DiscoverView.vue')).default;
const { useDiscoverStore } = await import('../../src/stores/discover');
const { useSourcesStore } = await import('../../src/stores/sources');

const SOURCE = {
  id: 'src-1',
  name: '测试源',
  kind: 'legado' as const,
  group: '',
  state: { enabled: true, searchEnabled: true, exploreEnabled: true },
  raw: {},
};

type DiscStore = ReturnType<typeof useDiscoverStore>;

let wrapper: VueWrapper | null = null;
let env: DomEnv;

async function mountView(seed: (disc: DiscStore) => void) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const w = mount(DiscoverView, { global: { plugins: [pinia] }, attachTo: document.body });
  wrapper = w;
  // `onMounted` 会跑 `loadSummary()`（打桩成空库）⇒ 状态在挂载之后再注入，避免被它覆盖
  await w.vm.$nextTick();
  /**
   * R124：`loadSummary()` 只等**一次**打桩请求（此前 `loadMeta()` 要等两个），
   * 于是 `ensureLoaded()` 的异步续段会落在「注入种子」之后，把 `loading` 又置回 true
   * ⇒ 空态被「加载中…」顶掉。先 `flushPromises()` 把在飞的续段全部走完，再注入状态。
   */
  await flushPromises();
  await w.vm.$nextTick();
  seed(useDiscoverStore());
  await w.vm.$nextTick();
  return w;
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
  vi.clearAllMocks();
});

describe('DiscoverView 挂载基线', () => {
  test('1) 无数据 ⇒ 走空态（有文案，不是空白）', async () => {
    const w = await mountView((disc) => {
      const b = disc.bucket('legado');
      b.sourceId = SOURCE.id;
      b.items = [];
      b.loading = false;
      b.err = '';
      b.active = null;
    });

    const empty = w.find('.content-scroll .card.empty');
    expect(empty.exists()).toBe(true);
    // 空态必须解释「为什么空、下一步做什么」，而不是留一块白板
    expect(empty.text()).toContain('该源暂未选择分类');
    expect(empty.text()).toContain('点上方分类开始浏览');
  });

  test('2) 有数据 ⇒ 卡片数与注入条数一致（6 条 ⇒ 6 张卡片）', async () => {
    const items = Array.from({ length: 6 }, (_, i) => ({
      title: `测试内容 ${i + 1}`,
      cover: '',
      payload: { id: `n-${i + 1}` },
      sourceId: SOURCE.id,
    }));
    const w = await mountView((disc) => {
      const b = disc.bucket('legado');
      b.sourceId = SOURCE.id;
      b.items = items;
      b.loading = false;
      b.err = '';
    });

    expect(w.findAll('.pcard').length).toBe(items.length);
    // 工具条计数与卡片数同源（同一份 `b.items`）
    expect(w.find('.m-cnt').text()).toContain(`共 ${items.length} 项`);
    expect(w.find('.content-scroll .card.empty').exists()).toBe(false);
  });
});
