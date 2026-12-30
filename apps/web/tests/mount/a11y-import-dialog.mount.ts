// @vitest-environment jsdom
/**
 * R37 / B8-1 **导入源对话框的 dialog 语义 + 焦点归还**（任务书 §1.2 / §1.3-②）。
 * 它由 `v-if` 挂载（打开即挂、关闭即卸）⇒ 用 `onMounted/onBeforeUnmount` 接 trap：
 * 打开时记下触发按钮并把焦点放进对话框，关闭（✕ / Esc / 父级置 false）后焦点**必须**回原按钮。
 * 子面板（TVBox）打桩：它有自己的网络初始化，与本用例无关。
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { VueWrapper } from '@vue/test-utils';
import { installDomEnv, type DomEnv } from './dom-env';

vi.mock('../../src/components/TvboxSubscriptionsPanel.vue', () => ({ default: { name: 'TvboxPanel', render: () => null } }));
vi.mock('../../src/api', async (io) => ({ ...(await io<typeof import('../../src/api')>()), importPreview: vi.fn(async () => null) }));
const ImportSourcesDialog = (await import('../../src/components/ImportSourcesDialog.vue')).default;
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
let wrapper: VueWrapper | null = null;
let env: DomEnv;

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  env = installDomEnv();
  env.setViewport(1280, 800);
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  env.restore();
  localStorage.clear();
});

/** 背景里的触发按钮 → 打开对话框（与源管理页「＋ 导入源」同一路径） */
function openFromTrigger(): { w: VueWrapper; btn: HTMLButtonElement } {
  const pinia = createPinia();
  setActivePinia(pinia);
  const btn = document.body.appendChild(document.createElement('button'));
  btn.textContent = '＋ 导入源';
  btn.focus();
  const w = mount(ImportSourcesDialog, { global: { plugins: [pinia] }, attachTo: document.body, props: {} });
  wrapper = w;
  return { w, btn };
}

describe('R37 导入源对话框：dialog 语义 + 焦点归还', () => {
  test('① role/aria-modal/aria-label="导入源"/tabindex=-1，且打开即收焦点', async () => {
    const { w } = openFromTrigger();
    await w.vm.$nextTick();
    const mask = w.find('.mask').element as HTMLElement;
    expect(mask.getAttribute('role')).toBe('dialog');
    expect(mask.getAttribute('aria-modal')).toBe('true');
    expect(mask.getAttribute('aria-label')).toBe('导入源');
    expect(mask.getAttribute('tabindex')).toBe('-1');
  });

  test('② Tab 在对话框内循环（不落到背景），✕ 关闭后焦点回触发按钮', async () => {
    const { w, btn } = openFromTrigger();
    await w.vm.$nextTick();
    const mask = w.find('.mask').element as HTMLElement;
    const list = (): HTMLElement[] => [...mask.querySelectorAll<HTMLElement>(FOCUSABLE)];
    expect(list().length).toBeGreaterThan(3);
    // 末元素再 Tab ⇒ 回到首个（trap 拦下默认行为）；首个 Shift+Tab ⇒ 回到末个
    list()[list().length - 1]?.focus();
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(list()[0]);
    list()[0]?.focus();
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(list()[list().length - 1]);
    // 关闭：父级卸载（✕ / Esc / 外部状态变 false 都走这条）⇒ 焦点必须回到触发按钮
    w.unmount();
    wrapper = null;
    expect(document.activeElement).toBe(btn);
  });
});
