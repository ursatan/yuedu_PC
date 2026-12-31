// @vitest-environment jsdom
/**
 * R37 / B8-1 侧栏键盘可达 + skip link + 背景 inert（任务书 §2 / §1.3-④）。侧栏原先用
 * `el-menu-item`（`<li role="menuitem" tabindex="-1">`）⇒ Tab 到不了任何一项，键盘/读屏用户进不去
 * 任何页面。锁：① 13 项 4 组均可聚焦；② `aria-current="page"` 恰一个；③ skip link 第一个可达且回车
 * 把焦点交给 `<main>`；④ 浮层打开时侧栏+主区 `inert`，关掉撤销。
 */
import { reactive } from 'vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { VueWrapper } from '@vue/test-utils';
import { installDomEnv, type DomEnv } from './dom-env';

const route = reactive({ path: '/shelf', query: {} as Record<string, unknown> });
vi.mock('vue-router', () => ({ useRoute: () => route, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../src/desktop', () => ({ isDesktop: () => false }));
vi.mock('../../src/ops-api', async (io) => ({ ...(await io<typeof import('../../src/ops-api')>()), getSystemIdentity: vi.fn(async () => null) }));
vi.mock('../../src/stores/health', () => ({ useHealthStore: () => ({ resume: async () => {} }) }));
// 源/同步两个 store 会自己打后端（`/api/engines` 等）；本用例只看外壳 ⇒ 给最小只读桩，避免 unhandled rejection
// R121（F-28）：`MainLayout` 的 `onMounted` 走的是轻量投影 `loadSummary()`（R104 起，首页不再拉全量 `/api/sources`）
// ⇒ 桩里必须带上它，否则挂载即 `st.loadSummary is not a function`（公开仓 ci 的 mount 用例就是这么红的）。
vi.mock('../../src/stores/sources', () => ({ useSourcesStore: () => ({ sources: [], loadMeta: async () => {}, loadSummary: async () => {} }) }));
vi.mock('../../src/stores/sync', () => ({ useSyncStore: () => ({ online: true, degraded: false, visible: false, text: '', msg: '', busy: false, retry: async () => {}, ping: async () => true }) }));
// 重活（阅读器 / 播放器 / 体检 HUD / 影视链）全部打桩：本用例只看外壳
vi.mock('../../src/components/ReaderOverlay.vue', () => ({ default: { name: 'ReaderOverlay', render: () => null } }));
vi.mock('../../src/components/PlayerOverlay.vue', () => ({ default: { name: 'PlayerOverlay', render: () => null } }));
vi.mock('../../src/components/VDetailOverlay.vue', () => ({ default: { name: 'VDetailOverlay', render: () => null } }));
vi.mock('../../src/components/HealthHud.vue', () => ({ default: { name: 'HealthHud', render: () => null } }));
vi.mock('../../src/components/SchemeImportHost.vue', () => ({ default: { name: 'SchemeImportHost', render: () => null } }));

const MainLayout = (await import('../../src/layouts/MainLayout.vue')).default;
// Element Plus 在 vitest 里没全局注册 ⇒ 只补 container 四件（否则 `<el-main>` 渲染成自定义元素，验不到「焦点落到 <main>」）
const { ElAside, ElContainer, ElHeader, ElMain } = await import('element-plus/es/components/container/index.mjs');
const EL = { components: { ElAside, ElContainer, ElHeader, ElMain } };
const { useReaderStore } = await import('../../src/stores/reader');
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
let wrapper: VueWrapper | null = null;
let env: DomEnv;

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  route.path = '/shelf';
  env = installDomEnv();
  env.setViewport(1440, 900);
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  env.restore();
  localStorage.clear();
});

/** 每次用例一份新 pinia + 挂载外壳 */
function boot(): VueWrapper {
  const pinia = createPinia();
  setActivePinia(pinia);
  const w = mount(MainLayout, { global: { plugins: [pinia], ...EL }, attachTo: document.body });
  wrapper = w;
  return w;
}
describe('R37 侧栏 / skip link / 背景 inert', () => {
  test('① 13 项 4 组：每项是可聚焦 <a>，分组标题不进 Tab 序', async () => {
    const w = boot();
    const items = w.findAll('a.menu-item');
    expect(items.length).toBe(13);
    for (const a of items) {
      expect(a.element.tagName).toBe('A');
      expect((a.element as HTMLAnchorElement).getAttribute('href')?.startsWith('#/')).toBe(true);
    }
    const groups = w.findAll('.menu-group');
    expect(groups.map((g) => g.text())).toEqual(['我的库', '全源发现', '工具']);
    for (const g of groups) {
      expect(g.element.hasAttribute('tabindex')).toBe(false);
      expect(g.element.matches(FOCUSABLE)).toBe(false);
    }
  });

  test('② aria-current="page" 恰一个，且跟着路由走', async () => {
    const w = boot();
    const current = (): string[] => w.findAll('[aria-current="page"]').map((a) => a.text().trim());
    expect(current()).toEqual(['书架']);
    route.path = '/settings';
    await w.vm.$nextTick();
    expect(current()).toEqual(['设置']);
    expect(w.findAll('[aria-current="page"]').length).toBe(1);
  });
  test('③ skip link 第一个可聚焦，回车后焦点落到 <main>', async () => {
    const w = boot();
    const first = document.querySelector<HTMLElement>(FOCUSABLE);
    expect(first?.classList.contains('skip-link')).toBe(true);
    expect(first?.textContent?.trim()).toBe('跳到主内容');
    first?.focus();
    expect(document.activeElement).toBe(first);
    first?.click();
    await w.vm.$nextTick();
    const main = document.querySelector<HTMLElement>('.omni-content');
    expect(main?.tagName).toBe('MAIN');
    expect(main?.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(main);
    // 主内容之后才是侧栏项：Tab 序列前 5 个里至少 1 个侧栏项
    const order = [...document.querySelectorAll<HTMLElement>(FOCUSABLE)].slice(0, 5);
    expect(order.filter((el) => el.classList.contains('menu-item')).length).toBeGreaterThan(0);
  });

  test('④ 浮层打开 ⇒ 背景 inert（侧栏 + 主区），关闭撤销', async () => {
    const w = boot();
    const r = useReaderStore();
    const nav = document.querySelector<HTMLElement>('.omni-nav');
    const mainWrap = document.querySelector<HTMLElement>('.omni-main');
    expect(nav?.hasAttribute('inert')).toBe(false);
    r.open = true;
    await w.vm.$nextTick();
    expect(nav?.hasAttribute('inert')).toBe(true);
    expect(mainWrap?.hasAttribute('inert')).toBe(true);
    r.open = false;
    await w.vm.$nextTick();
    expect(nav?.hasAttribute('inert')).toBe(false);
    expect(mainWrap?.hasAttribute('inert')).toBe(false);
  });
});
