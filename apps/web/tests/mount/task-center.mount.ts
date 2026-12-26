// @vitest-environment jsdom
/**
 * R59（B9 任务中心）**宿主接线**：胶囊只在有任务时出现、面板能开、行能「查看」跳转、结束行能收起。
 *
 * 纯逻辑（排序/百分比/上限）在 `tests/task-center-59.test.ts`；这里只验「组件把机制接上」。
 */
import { afterEach, describe, expect, test } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import TaskCenter from '../../src/components/TaskCenter.vue';
import { useTasksStore } from '../../src/stores/tasks';

function setup() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/settings', component: { template: '<div />' } },
    ],
  });
  const w = mount(TaskCenter, { global: { plugins: [pinia, router] } });
  return { w, router, tasks: useTasksStore() };
}

afterEach(() => {
  setActivePinia(createPinia());
});

describe('R59 任务中心', () => {
  test('① 没有任务时不出胶囊（不常驻空壳）', () => {
    const { w } = setup();
    expect(w.find('[data-tc-trigger]').exists()).toBe(false);
  });

  test('② 注册一条长任务 ⇒ 胶囊出现；点开面板能看到标题与「进行中」', async () => {
    const { w, tasks } = setup();
    tasks.start('shelf-update', '书架批量更新', { detail: '正在逐本检查新增章节…', to: '/settings' });
    await w.vm.$nextTick();
    const pill = w.find('[data-tc-trigger]');
    expect(pill.exists()).toBe(true);
    expect(pill.text()).toContain('任务');
    await pill.trigger('click');
    const panel = w.find('[data-tc-panel]');
    expect(panel.exists()).toBe(true);
    expect(panel.text()).toContain('书架批量更新');
    expect(panel.text()).toContain('进行中');
    expect(w.findAll('[data-tc-row]').length).toBe(1);
  });

  test('③ 「查看」跳到行的 to 处并收起面板', async () => {
    const { w, router, tasks } = setup();
    tasks.start('shelf-update', '书架批量更新', { to: '/settings' });
    await w.vm.$nextTick();
    await w.find('[data-tc-trigger]').trigger('click');
    const goBtn = w.findAll('[data-tc-row] .btn').find((b) => b.text() === '查看');
    expect(goBtn, '有 to 的行必须给「查看」').toBeTruthy();
    await goBtn!.trigger('click');
    await flushPromises();
    await w.vm.$nextTick();
    expect(router.currentRoute.value.path).toBe('/settings');
    expect(w.find('[data-tc-panel]').exists()).toBe(false);
  });

  test('④ 结束的行标「已完成」；收起后一行不剩 ⇒ 胶囊也消失', async () => {
    const { w, tasks } = setup();
    tasks.start('shelf-update', '书架批量更新');
    tasks.finish('shelf-update', 'done', '全部书目无新增章节');
    await w.vm.$nextTick();
    await w.find('[data-tc-trigger]').trigger('click');
    const panel = w.find('[data-tc-panel]');
    expect(panel.text()).toContain('已完成');
    expect(panel.text()).toContain('全部书目无新增章节');
    // 收起这条（零散任务走 dismiss）
    const closeBtn = w.findAll('[data-tc-row] .dlg-x')[0];
    await closeBtn!.trigger('click');
    await w.vm.$nextTick();
    expect(w.find('[data-tc-panel]').exists()).toBe(false);
    expect(w.find('[data-tc-trigger]').exists()).toBe(false);
  });
});
