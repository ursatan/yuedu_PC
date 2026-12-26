// @vitest-environment jsdom
/**
 * R38 / P2-03 + P2-06 冒烟：设置页分区导航与「假按钮改真按钮」的键盘语义。
 *
 * 为什么锁这里：
 * 1. 15 个分区项原来是 `div @click` ⇒ Tab 到不了、Enter/Space 不触发；
 * 2. 本轮把它们改成 `<button type="button">`，并给选中态补 `aria-current`；
 * 3. 原生 `<button>` 的 Enter/Space ⇒ click 是浏览器行为，jsdom 不会模拟按键触发 click，
 *    所以这里锁「元素确实是 BUTTON + 可聚焦 + click 行为与改前一致」三件事。
 */
import { h } from 'vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { VueWrapper } from '@vue/test-utils';
import { installDomEnv, type DomEnv } from './dom-env';

vi.stubGlobal('__APP_VERSION__', '0.0.0-test');
const panel = (name: string) => ({ default: { name, render: () => h('div', { 'data-stub': name }, name) } });
vi.mock('../../src/components/ReplaceRulesPanel.vue', () => panel('replace-rules'));
vi.mock('../../src/components/SiteCustomizeDialog.vue', () => panel('site-dialog'));
vi.mock('../../src/components/CacheGovernancePanel.vue', () => panel('cache-panel'));
vi.mock('../../src/components/EpgSourcesPanel.vue', () => panel('epg-panel'));
vi.mock('../../src/components/TtsEnginePanel.vue', () => panel('tts-panel'));
vi.mock('../../src/views/DictView.vue', () => panel('dict-view'));
vi.mock('../../src/desktop', () => {
  const noop = vi.fn();
  return {
    isDesktop: () => false, getDesktopStatus: vi.fn(async () => null), setDesktopPrefs: noop,
    setFileAssoc: noop, setProtocolAssoc: noop, setAutoLaunch: noop, toggleMainWindow: noop,
    pickAndOpenLocalBook: noop, pickDataDir: noop, repairDesktopShortcuts: noop,
  };
});
vi.mock('../../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api')>();
  return {
    ...actual,
    getTvboxParse: vi.fn(async () => ({ parseUrl: '' })),
    getTvboxCookies: vi.fn(async () => ({ global: '', bySite: {}, byPan: {} })),
    getEngines: vi.fn(async () => []),
    getSourcesPayload: vi.fn(async () => ({ sources: [], removed: [], trash: [] })),
  };
});

const SettingsView = (await import('../../src/views/SettingsView.vue')).default;
let wrapper: VueWrapper | null = null;
let env: DomEnv;

beforeEach(() => {
  document.body.innerHTML = '';
  env = installDomEnv();
  env.setViewport(720, 450); // 200% 缩放口径（1440×900 的一半）
  localStorage.clear();
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  env.restore();
  vi.clearAllMocks();
});

describe('R38 设置页分区导航 = 真按钮', () => {
  test('16 个分区项都是 <button type="button">，全部可聚焦且无 tabindex=-1', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const w = mount(SettingsView, { global: { plugins: [pinia] }, attachTo: document.body });
    wrapper = w;
    await w.vm.$nextTick();
    const items = w.findAll('.settings-nav-item');
    expect(items.length).toBe(16);
    for (const item of items) {
      const el = item.element as HTMLButtonElement;
      expect(el.tagName).toBe('BUTTON');
      expect(el.getAttribute('type')).toBe('button');
      expect(el.getAttribute('tabindex')).not.toBe('-1');
      el.focus();
      expect(document.activeElement).toBe(el);
    }
    // 当前分区恰一个 `aria-current="true"`
    expect(w.findAll('.settings-nav-item[aria-current="true"]').length).toBe(1);
  });

  test('逐个 click 仍能切换（行为与改前的 div 一致），首个与末个分区可达', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const w = mount(SettingsView, { global: { plugins: [pinia] }, attachTo: document.body });
    wrapper = w;
    await w.vm.$nextTick();
    const items = () => w.findAll('.settings-nav-item');
    // R64：分区数会随功能增加（本轮 +「数据与保留期」）⇒ 这里按「最后一个」定位「关于」，
    // 不再写死下标，免得每次加分区都要改一处魔数。
    const last = () => items()[items().length - 1]!;
    await last().trigger('click');
    await w.vm.$nextTick();
    for (let i = 0; i < 5 && !w.find('.settings-content').text().includes('免责声明'); i += 1) {
      await new Promise((r) => setTimeout(r, 0));
      await w.vm.$nextTick();
    }
    expect(w.find('.settings-content').text()).toContain('免责声明');
    expect(last().attributes('aria-current')).toBe('true');
    await items()[0]!.trigger('click');
    await w.vm.$nextTick();
    expect(w.find('.settings-content h3').text()).toBe('外观');
  });
});
