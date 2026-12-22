// @vitest-environment jsdom
/**
 * **SettingsView 挂载用例**（P2-37 / R36 T3）。
 * 只测结构与状态：16 个分区都能渲染、切换后内容区真的换掉；不测像素、不碰后端。
 * 子面板（字典 / EPG / 朗读 / 缓存治理 / 净化 / 站点定制 / 数据与保留期）用桩替换 —— 它们各有独立的网络初始化。
 */
import { h } from 'vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { VueWrapper } from '@vue/test-utils';
import { installDomEnv, type DomEnv } from './dom-env';

// 构建期常量（`vite.config.ts` 的 define）；vitest 没有 define ⇒ 手动补，且在 import 之前
vi.stubGlobal('__APP_VERSION__', '0.0.0-test');

const panel = (name: string) => ({ default: { name, render: () => h('div', { 'data-stub': name }, name) } });
vi.mock('../../src/components/ReplaceRulesPanel.vue', () => panel('replace-rules'));
vi.mock('../../src/components/SiteCustomizeDialog.vue', () => panel('site-dialog'));
vi.mock('../../src/components/CacheGovernancePanel.vue', () => panel('cache-panel'));
vi.mock('../../src/components/MaintenancePanel.vue', () => panel('maint-panel'));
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

/** 与 `SettingsView.SECTIONS` 同一份顺序（浏览器形态没有「桌面端」） */
const SECTIONS: Array<{ id: string; name: string; marker?: string; selector?: string }> = [
  { id: 'appearance', name: '外观', marker: '外观' },
  { id: 'reading', name: '阅读', marker: '阅读' },
  { id: 'dict', name: '字典', selector: '.settings-dict' }, // 异步组件：只断言外层容器
  { id: 'purify', name: '净化', marker: 'replace-rules' },
  { id: 'playback', name: '播放', marker: '播放' },
  { id: 'epg', name: 'EPG', marker: 'epg-panel' },
  { id: 'tts', name: '朗读', marker: 'tts-panel' },
  { id: 'site', name: '站点定制', marker: '站点定制' },
  { id: 'network', name: '服务与网络', marker: '服务与网络' },
  { id: 'cache', name: '缓存治理', marker: 'cache-panel' },
  { id: 'data', name: '数据与保留期', marker: 'maint-panel' },
  { id: 'backup', name: '数据备份', marker: '数据备份' },
  { id: 'share', name: '源分享', marker: '源分享' },
  { id: 'assets', name: '资源缓存', marker: '资源缓存' },
  { id: 'ops', name: '运维', marker: '源医生巡检' },
  { id: 'about', name: '关于', marker: '免责声明' },
];

let wrapper: VueWrapper | null = null;
let env: DomEnv;
async function mountView() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const w = mount(SettingsView, { global: { plugins: [pinia] }, attachTo: document.body });
  wrapper = w;
  await w.vm.$nextTick();
  return w;
}

beforeEach(() => {
  document.body.innerHTML = '';
  env = installDomEnv();
  env.setViewport(1440, 900);
  localStorage.clear();
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  env.restore();
  vi.clearAllMocks();
});

describe('SettingsView 挂载基线', () => {
  test('1) 16 个分区全部可渲染：导航项数量与标题逐条可见', async () => {
    const w = await mountView();
    const items = w.findAll('.settings-nav-item');
    expect(items.length).toBe(16);
    expect(items.map((i) => i.text())).toEqual(SECTIONS.map((s) => s.name));
    // 默认落在「外观」，内容区标题同步
    expect(w.find('.settings-content h3').text()).toBe('外观');
  });

  test('2) 切换分区 ⇒ 内容区跟着换（无未捕获异常），当前项高亮唯一', async () => {
    const w = await mountView();
    for (const s of SECTIONS) {
      const item = w.findAll('.settings-nav-item').find((i) => i.text() === s.name);
      expect(item, `分区「${s.name}」的导航项`).toBeTruthy();
      await item!.trigger('click');
      await w.vm.$nextTick();
      // 「字典」是 `defineAsyncComponent` ⇒ 多等几拍让异步子组件落地
      const landed = () => (s.selector ? w.find(s.selector).exists() : w.find('.settings-content').text().includes(s.marker!));
      for (let i = 0; i < 5 && !landed(); i += 1) {
        await new Promise((r) => setTimeout(r, 0));
        await w.vm.$nextTick();
      }
      // 内容区确实换成了该分区（标题或子面板桩文本），不是留着上一分区的内容
      expect(landed(), `分区「${s.name}」的内容区`).toBe(true);
      // 高亮唯一：`.settings-nav-item.on` 恰好是被点的那个
      const on = w.findAll('.settings-nav-item.on');
      expect(on.length).toBe(1);
      expect(on[0]!.text()).toBe(s.name);
    }
  });
});
