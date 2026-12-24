// @vitest-environment jsdom
/**
 * R37 / B8-1 浮层无障碍契约（任务书 §1.3）：① dialog 语义 + 可访问名；② Tab 15 次不逃出（首尾循环）；
 * ③ Esc 关闭后焦点回触发元素。jsdom 不实现 Tab 默认行为 ⇒ `pressTab()` 派发 keydown 后若未被
 * `preventDefault()`，按浏览器语义把焦点交给下一个可聚焦元素（据此区分「trap 拦了」与「漏到背景」）。
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { VueWrapper } from '@vue/test-utils';
import { installDomEnv, type DomEnv } from './dom-env';

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../src/utils/chapter-cache', async (io) => {
  const a = await io<typeof import('../../src/utils/chapter-cache')>();
  return { ...a, cachedChapterKeys: async () => new Set<string>(), chapterCacheUsageOf: async () => ({ chapters: 0, bytes: 0 }), onChapterCacheChange: () => () => {} };
});
vi.mock('../../src/utils/audio-cache', async (io) => ({ ...(await io<typeof import('../../src/utils/audio-cache')>()), fetchAudioCacheStatus: async () => null }));
vi.mock('../../src/api', async (io) => ({ ...(await io<typeof import('../../src/api')>()), runAction: vi.fn(async () => null), cleanupPanTemp: vi.fn(async () => ({ ok: true })), resolveMediaPage: vi.fn(async () => ({ ok: false, reason: 'STUB' })) }));

const ReaderOverlay = (await import('../../src/components/ReaderOverlay.vue')).default;
const PlayerOverlay = (await import('../../src/components/PlayerOverlay.vue')).default;
const { useReaderStore } = await import('../../src/stores/reader');
const { usePlayerStore } = await import('../../src/stores/player');
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
let wrapper: VueWrapper | null = null;
let env: DomEnv;

const focusables = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest('[inert]'));
const inside = (mask: Element, step: string): void => {
  const cur = document.activeElement as HTMLElement | null;
  expect(mask.contains(cur), `${step}: 焦点应留在浮层内，实际 ${cur?.tagName}`).toBe(true);
};
/** 模拟一次 Tab：派发 keydown；trap 没拦时按浏览器语义前进/后退一格 */
function pressTab(shift = false): void {
  const cur = document.activeElement as HTMLElement | null;
  const ev = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: shift, bubbles: true, cancelable: true });
  cur?.dispatchEvent(ev);
  if (ev.defaultPrevented) return;
  const list = focusables();
  const i = cur ? list.indexOf(cur) : -1;
  (shift ? list[i - 1] : list[i + 1])?.focus();
}
function escape(): void {
  (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
}
/** 背景里的触发按钮（两个浮层都从它打开） */
function trigger(): HTMLButtonElement {
  const b = document.body.appendChild(document.createElement('button'));
  b.textContent = '打开';
  b.focus();
  return b;
}
const flush = async (w: VueWrapper): Promise<void> => { await w.vm.$nextTick(); await w.vm.$nextTick(); };

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  env = installDomEnv();
  env.setViewport(1280, 800);
  env.setMedia('(hover: hover)', true);
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  env.restore();
  localStorage.clear();
});

describe('R37 浮层 dialog 语义 + 焦点隔离 + 归还', () => {
  test('阅读浮层：role/aria-modal/书名；15 次 Tab 不逃出；首尾循环；Esc 回触发按钮', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const r = useReaderStore();
    r.detail = { id: 'book-1', title: '测试书', chapters: [{ title: '第一章', payload: { url: 'u1' } }] };
    wrapper = mount(ReaderOverlay, { shallow: true, global: { plugins: [pinia] }, attachTo: document.body });
    const btn = trigger();
    r.open = true;
    await flush(wrapper);
    const mask = document.querySelector('.se-mask') as HTMLElement;
    expect([mask.getAttribute('role'), mask.getAttribute('aria-modal'), mask.getAttribute('aria-label'), mask.getAttribute('tabindex')]).toEqual(['dialog', 'true', '测试书', '-1']);
    for (let i = 1; i <= 15; i += 1) { pressTab(); inside(mask, `第 ${i} 次 Tab`); }
    // 首尾循环：末元素再 Tab 回首个；首个 Shift+Tab 回末个
    const inMask = focusables().filter((el) => mask.contains(el));
    expect(inMask.length).toBeGreaterThan(3);
    inMask[inMask.length - 1]?.focus();
    pressTab();
    expect(document.activeElement).toBe(inMask[0]);
    inMask[0]?.focus();
    pressTab(true);
    expect(document.activeElement).toBe(inMask[inMask.length - 1]);
    escape();
    await flush(wrapper);
    expect(r.open).toBe(false);
    expect(document.activeElement).toBe(btn);
  });

  test('播放浮层：可访问名 = 视频标题；15 次 Tab 不逃出；Esc 回触发按钮', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const p = usePlayerStore();
    wrapper = mount(PlayerOverlay, { global: { plugins: [pinia], stubs: { MediaPlayer: true } }, attachTo: document.body });
    const btn = trigger();
    p.openDirect({ title: '测试影片', url: 'https://cdn.test/a.m3u8', sourceId: 'src-1' });
    p.url = '';
    p.err = '播放失败：STUB';
    await flush(wrapper);
    const mask = document.querySelector('.pl-mask') as HTMLElement;
    expect([mask.getAttribute('role'), mask.getAttribute('aria-modal'), mask.getAttribute('aria-label')]).toEqual(['dialog', 'true', '测试影片']);
    for (let i = 1; i <= 15; i += 1) { pressTab(); inside(mask, `播放器第 ${i} 次 Tab`); }
    escape();
    await flush(wrapper);
    expect(p.open).toBe(false);
    expect(document.activeElement).toBe(btn);
  });
});
