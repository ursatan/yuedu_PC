// @vitest-environment jsdom
/**
 * **PlayerView 挂载用例**（P2-37 / R36 T3）。
 *
 * ⚠️ 文件名叫 PlayerView 是因为需求单用的是旧名：整页的 `views/PlayerView.vue` 早已按用户
 * 2026-09-25 的要求**浮窗化**，现在就是 `components/PlayerOverlay.vue`（挂在 `MainLayout`
 * 根部，跨路由常驻）。用例只测**结构与状态**，不测像素、不碰 artplayer/hls.js：
 *  ① 无播放源 ⇒ 走失败态（不是空白），且**不自动播放**（不发解析请求、DOM 里没有媒体元素）；
 *  ② 卸载 ⇒ 释放 Esc 层级栈里的那一层与它挂的全局副作用（没有残留监听/定时器）。
 *
 * 不许为了让用例通过去改产品代码：断言的都是现状行为。
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { VueWrapper } from '@vue/test-utils';
import { installDomEnv, type DomEnv } from './dom-env';

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
// 只短路网络：解析直链的两个出口都打桩，`cleanupPanTemp` 同样不打后端
vi.mock('../../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api')>();
  return {
    ...actual,
    runAction: vi.fn(async () => null),
    resolveMediaPage: vi.fn(async () => ({ ok: false, reason: 'STUB' })),
    cleanupPanTemp: vi.fn(async () => ({ ok: true })),
  };
});

const PlayerOverlay = (await import('../../src/components/PlayerOverlay.vue')).default;
const { usePlayerStore } = await import('../../src/stores/player');
const { escLayerDepth } = await import('../../src/utils/esc-layer');
const api = await import('../../src/api');

let wrapper: VueWrapper | null = null;
let env: DomEnv;

function mountOverlay(seed: (p: ReturnType<typeof usePlayerStore>) => void) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const p = usePlayerStore();
  seed(p);
  const w = mount(PlayerOverlay, {
    // MediaPlayer 会拉 artplayer + hls.js（jsdom 里没有媒体栈）⇒ 只验浮窗壳，不验播放器内部
    global: { plugins: [pinia], stubs: { MediaPlayer: true } },
    attachTo: document.body,
  });
  wrapper = w;
  return { w, p };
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

describe('PlayerView（PlayerOverlay）挂载基线', () => {
  test('1) 无播放源 ⇒ 失败态可见且不自动播放（无媒体元素、不发解析请求）', async () => {
    const { w, p } = mountOverlay((store) => {
      // 源里一集都没有：`openSession` 不给 playAt 留机会 —— 这就是「无播放源」的真实入口
      store.openSession({ mode: 'play', sourceId: 'src-1', title: '测试影片', items: [] });
    });
    await w.vm.$nextTick();
    expect(p.err).toBe('该源没有可播放的选集');
    expect(p.url).toBe('');

    expect(w.find('.pl-mask').exists()).toBe(true);
    // R51：错误**优先于空态** —— 真实原因进「播放失败」面板，空态文案（未取到媒体地址）不再盖住它
    expect(w.find('[data-pl-fail]').exists()).toBe(true);
    expect(w.find('[data-pl-fail]').text()).toContain('该源没有可播放的选集');
    expect(w.find('.pl-hint').exists()).toBe(false);
    // 三按钮在（无选集）：「换个线路」置灰，其余可用
    expect(w.find('[data-pl-retry]').exists()).toBe(true);
    expect(w.find('[data-pl-switch]').attributes('disabled')).toBeDefined();
    expect(w.find('[data-pl-copy]').exists()).toBe(true);
    // 不自动播放：媒体元素一个都不该出现，解析动作也不该被调用
    expect(w.element.querySelector('video,audio')).toBeNull();
    expect(api.runAction).not.toHaveBeenCalled();
    expect(api.resolveMediaPage).not.toHaveBeenCalled();
  });

  test('2) 卸载 ⇒ 释放 Esc 层与全局副作用（没有残留监听/定时器）', async () => {
    vi.useFakeTimers();
    try {
      const { w, p } = mountOverlay((store) => {
        // 直链已在手上（嗅探形态）：不触网就能进入「有会话」状态
        store.openDirect({ title: '测试影片', url: 'https://cdn.test/a.m3u8', sourceId: 'src-1' });
        // 摘掉媒体地址：本用例只验浮窗壳的副作用，不在 jsdom 里拉起 artplayer（它自己的定时器归它管）
        store.url = '';
        store.err = '播放失败：STUB';
      });
      await w.vm.$nextTick();
      // 打开即入栈：Esc 层级栈深度 1
      expect(p.open).toBe(true);
      expect(escLayerDepth()).toBe(1);
      expect(w.find('.pl-mask').exists()).toBe(true);

      const closeSpy = vi.spyOn(p, 'close');
      w.unmount();
      wrapper = null;

      // 卸载后：栈里那一层必须出栈，否则下一次 Esc 会打到一个已销毁的浮窗
      expect(escLayerDepth()).toBe(0);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(closeSpy).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
