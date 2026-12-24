/**
 * R24「站点定制」懒加载后的**打开 → 保存**链路（mount）。
 *
 * 为什么单独一条：`SiteCustomizeDialog` 在 `ReaderOverlay` 里改成了 `defineAsyncComponent`
 * （首屏预算），而它内部的 `CodeField`（CodeMirror）也是异步的。异步包装最容易坏的地方是
 * **事件与 v-model 贯通**：包装层不声明 props/emits，全靠 attrs 透传 —— 一旦透传断了，
 * 用户看到的是「对话框能开、点保存没反应」。这条用例锁的就是这一段。
 *
 * 做法：在测试里用**与生产同形的** `defineAsyncComponent` 包一次真实组件（生产那行在
 * `ReaderOverlay.vue`，7k 行不宜整组件挂载），然后把 `site-customize` 的保存接口打桩，
 * 断言保存被调用、`saved`/`close` 两个事件都发出来。
 */
// @vitest-environment jsdom
import { describe, expect, test, vi } from 'vitest';
import { defineAsyncComponent, h, nextTick } from 'vue';
import { mount } from '@vue/test-utils';

const saveSiteCustomize = vi.fn(async () => ({ host: 'example.com', css: 'body{color:red}', js: '', readerMode: false }));
vi.mock('../../src/site-customize', () => ({
  saveSiteCustomize: (...args: unknown[]) => saveSiteCustomize(...(args as [])),
  removeSiteCustomize: vi.fn(async () => undefined),
  fetchSiteCustomize: vi.fn(async () => null),
}));
vi.mock('../../src/utils/web-doc', () => ({
  fetchWebSource: vi.fn(async () => ({ html: '<html></html>', url: 'https://example.com/a' })),
}));

const SiteCustomizeDialog = defineAsyncComponent({
  loader: () => import('../../src/components/SiteCustomizeDialog.vue'),
  delay: 0,
  timeout: 20_000,
  loadingComponent: { render: () => h('div', { class: 'boot' }, '加载中') },
});

/** 等异步组件真的解析 + 渲染完（两次 flush 不够：dynamic import 要一个宏任务） */
async function waitFor<T>(fn: () => T | Promise<T>, ms = 3000): Promise<T> {
  const start = Date.now();
  for (;;) {
    try {
      return await fn();
    } catch (e) {
      if (Date.now() - start > ms) throw e;
      await new Promise((r) => setTimeout(r, 10));
    }
  }
}

describe('站点定制：懒加载后「打开 → 保存」不断链', () => {
  test('异步包装解析后，改 CSS 点保存 ⇒ 调用保存接口并发出 saved + close', async () => {
    saveSiteCustomize.mockClear();
    // `@saved` / `@close` 走 attrs 透传到内层组件 —— 这里用监听函数验证「事件没断」
    const onSaved = vi.fn();
    const onClose = vi.fn();
    const w = mount(SiteCustomizeDialog as never, {
      props: { url: 'https://example.com/a', html: '<p>x</p>', title: '第 1 章', sourceId: 's1', onSaved, onClose } as never,
      attachTo: document.body,
    });
    // 打开瞬间给的是骨架（真延迟的可见证据）
    expect(w.html()).toContain('加载中');

    const dialog = await waitFor(() => {
      const el = document.querySelector('[data-sc-save]') as HTMLButtonElement | null;
      if (!el) throw new Error('对话框还没渲染出来');
      return el;
    });
    expect(dialog.disabled).toBe(false);

    const cssBox = document.querySelector('[data-sc-css] textarea, textarea[data-sc-css], [data-sc-css]') as HTMLElement | null;
    expect(cssBox, 'CSS 编辑器容器应存在').toBeTruthy();

    dialog.click();
    await nextTick();
    await waitFor(() => {
      expect(saveSiteCustomize).toHaveBeenCalledTimes(1);
    });

    const payload = (saveSiteCustomize.mock.calls[0] as unknown[])[0] as { host?: string; css?: string };
    expect(payload.host).toBe('example.com');
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect((onSaved.mock.calls[0] as unknown[])[0]).toMatchObject({ host: 'example.com' });
    w.unmount();
  });
});
