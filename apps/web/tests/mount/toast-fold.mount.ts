// @vitest-environment jsdom
/**
 * R57（B9）**Toast 宿主**的两条接线锁（逻辑本身在 `tests/toast-57.test.ts`）。
 *
 * 这里只看「宿主有没有把机制接上」：
 *  ① 连发 10 条 ⇒ 画面上 6 条 + 一条「+4 条更早」（折叠计数不是静默丢）；
 *  ② 悬停某一条 ⇒ 该条不再被倒计时清掉，移开后按剩余时间消失。
 */
import { afterEach, describe, expect, test, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import ToastHost from '../../src/components/ToastHost.vue';
import { clearDropped, dismiss, toast, useToasts } from '../../src/toast';

const { items } = useToasts();

function mountHost() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', name: 'home', component: { template: '<div />' } }],
  });
  return mount(ToastHost, { global: { plugins: [router] } });
}

function cleanup(): void {
  for (const t of [...items.value]) dismiss(t.id);
  clearDropped();
}

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('R57 Toast 宿主', () => {
  test('① 连发 10 条：画面上 6 条 + 「+4 条更早」，点击后计数清零', async () => {
    const w = mountHost();
    for (let i = 1; i <= 10; i += 1) toast(`第 ${i} 条`);
    await w.vm.$nextTick();
    expect(w.findAll('.toast').length).toBe(6);
    expect(w.text()).toContain('+4 条更早');
    await w.find('.toast-more').trigger('click');
    expect(w.find('.toast-more').exists()).toBe(false);
  });

  test('② 悬停停表：mouseenter 后超过 ttl 仍在，mouseleave 后按时消失', async () => {
    vi.useFakeTimers();
    const w = mountHost();
    toast('要点得到的提示', 'warn', 1_000);
    await w.vm.$nextTick();
    const card = w.find('.toast');
    await card.trigger('mouseenter');
    vi.advanceTimersByTime(4_000);
    await w.vm.$nextTick();
    expect(w.findAll('.toast').length, '悬停期间不该被清掉').toBe(1);
    await card.trigger('mouseleave');
    vi.advanceTimersByTime(1_500);
    await w.vm.$nextTick();
    expect(w.findAll('.toast').length).toBe(0);
  });
});
