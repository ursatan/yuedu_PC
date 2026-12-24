/**
 * R24 路由懒加载的回归锁。
 *
 * 为什么用「模块钩子 + 动态 import」而不是直接 `import '../src/router'`：
 * `tsx --test` **不编译 `.vue`**（见 `vitest.config.ts` 头注释），而 `router/index.ts` 顶层就
 * `createRouter({ history: createWebHashHistory() })` —— 真实 vue-router 的 hash history 要读
 * 浏览器 `location`，在 Node 里直接抛 `ReferenceError`。
 * 所以这里把 `.vue` 与 `vue-router` 两个模块换成**最小替身**（`.vue` ⇒ 空组件对象；
 * `vue-router` ⇒ 捕获 `routes` 与两个钩子的假 router），**路由表本身是真的**：
 * 断言遍历的是 `router/index.ts` 里那份 `routes`，不是用正则猜出来的。
 *
 * 三条口径（对应任务书 Task 1.4）：
 *  ① 静态引入的 view **只有 DashboardView**（`MainLayout` 是布局，不算 view）；
 *  ② 其余 view 的 `component` **必须是函数**（`() => import()` 的形态）；
 *  ③ `name` 集合与懒加载前**逐字一致** —— 基线 15 个 name 写死在下面。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROUTER_SRC = join(HERE, '..', 'src', 'router', 'index.ts');

/** 改动前的 15 个 name（逐字，来源：R24 base `5ccdf20` 的 `apps/web/src/router/index.ts`） */
const BASELINE_NAMES = [
  'dashboard',
  'search',
  'shelf',
  'video',
  'discovery-books',
  'discovery-video',
  'discovery-rss',
  'live',
  'workshop',
  'source-mgr',
  'dict',
  'review-demo',
  'stats',
  'downloads',
  'settings',
];

/** 懒加载的 view 模块（`ReviewDemoView` 基线就是懒加载，保持不变；`DashboardView` 必须静态） */
const LAZY_VIEWS = [
  'SearchView',
  'ShelfView',
  'VideoLibView',
  'DiscoverView',
  'LiveView',
  'WorkshopView',
  'SourceManagerView',
  'DictView',
  'StatsView',
  'DownloadsView',
  'SettingsView',
];

const VUE_STUB = `data:text/javascript,${encodeURIComponent('export default { __vueStub: true };')}`;
const ROUTER_STUB = `data:text/javascript,${encodeURIComponent(`
export function createWebHashHistory() { return { __historyStub: 'hash' }; }
export function createRouter(options) {
  globalThis.__ROUTES__ = options.routes;
  globalThis.__ROUTER_HOOKS__ = {};
  return {
    // R57：路由进度细条用 beforeEach 起表（见 src/route-progress.ts），替身也要有这条钩子
    beforeEach(fn) { globalThis.__ROUTER_HOOKS__.beforeEach = fn; },
    afterEach(fn) { globalThis.__ROUTER_HOOKS__.afterEach = fn; },
    onError(fn) { globalThis.__ROUTER_HOOKS__.onError = fn; },
    push() { return Promise.resolve(); },
  };
}
`)}`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('.vue')) return { url: VUE_STUB, shortCircuit: true };
    if (specifier === 'vue-router') return { url: ROUTER_STUB, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

interface RouteLike {
  path: string;
  name?: string;
  component?: unknown;
  redirect?: unknown;
  children?: RouteLike[];
}

const g = globalThis as unknown as {
  __ROUTES__?: RouteLike[];
  __ROUTER_HOOKS__?: { afterEach?: unknown; onError?: (err: unknown, to?: { fullPath?: string }) => void };
};

// 用 `new URL(...).href` 而不是字面量路径：字面量带 `.ts` 会被 `tsc` 判 TS5097，而 Node ESM 又必须带扩展名
await import(new URL('../src/router/index.ts', import.meta.url).href);

const routes = g.__ROUTES__ ?? [];
const children = routes.find((r) => r.path === '/')?.children ?? [];

test('路由表能取到：根路由 + 布局子路由 + 兜底重定向', () => {
  assert.ok(routes.length >= 2, '没有拿到 routes 表（模块钩子失效？）');
  assert.equal(routes.at(0)?.path, '/');
  assert.equal(routes.at(-1)?.path, '/:pathMatch(.*)*');
  assert.equal(children.length, 17, '子路由条数变化了：17 = 15 条带 component + 2 条旧路径 redirect');
});

test('① 静态引入的 view 只有 DashboardView（MainLayout 是布局，不算 view）', () => {
  const withComponent = children.filter((r) => r.component !== undefined);
  const staticOnes = withComponent.filter((r) => typeof r.component !== 'function');
  assert.deepEqual(
    staticOnes.map((r) => r.name),
    ['dashboard'],
    '首屏只该静态引入首页；其余 view 一律 () => import()',
  );
});

test('② 其余 14 条路由的 component 必须是函数（懒加载形态）', () => {
  const lazyOnes = children.filter((r) => typeof r.component === 'function');
  assert.equal(lazyOnes.length, 14, '15 条带 component 的路由里，除 dashboard 外都该是函数（DiscoverView 复用 3 条）');
  assert.deepEqual(
    lazyOnes.map((r) => r.name),
    BASELINE_NAMES.filter((n) => n !== 'dashboard'),
    '懒加载路由的 name 集合与基线一致（含 review-demo：它基线就是 () => import）',
  );
});

test('③ name 集合与改动前逐字一致（基线 15 个）', () => {
  const names = children.map((r) => r.name).filter((n): n is string => typeof n === 'string');
  assert.equal(names.length, BASELINE_NAMES.length, `name 条数应为 ${BASELINE_NAMES.length}，实际 ${names.length}`);
  assert.deepEqual([...names].sort(), [...BASELINE_NAMES].sort(), 'name 集合必须与基线逐字相同');
  // 顺序也锁住：侧栏顺序由它决定
  assert.deepEqual(names, BASELINE_NAMES);
});

test('源码层面：静态 import 的 .vue 只有布局与首页，11 个 view 走 import()', () => {
  const src = readFileSync(ROUTER_SRC, 'utf8');
  const staticImports = [...src.matchAll(/^import\s+\w+\s+from\s+'([^']+\.vue)';$/gm)].map((m) => m[1]);
  assert.deepEqual(staticImports, ['../layouts/MainLayout.vue', '../views/DashboardView.vue'], '除 MainLayout/DashboardView 外不许有静态 .vue import');

  const lazyImports = [...src.matchAll(/import\('([^']+\.vue)'\)/g)].map((m) => (m[1] ?? '').replace('../views/', '').replace('.vue', ''));
  assert.deepEqual([...new Set(lazyImports)].sort(), [...LAZY_VIEWS, 'ReviewDemoView'].sort(), '懒加载 view 清单与任务书一致（11 个 + 基线已有的 ReviewDemoView）');
});

test('router.onError：chunk 拉取失败会提示并只自动刷新一次（不静默、不死循环）', () => {
  const hooks = g.__ROUTER_HOOKS__;
  assert.ok(hooks, 'router.onError 兜底没挂上');
  const onError = hooks.onError;
  assert.ok(onError, 'router.onError 兜底没挂上');

  const store = new Map<string, string>();
  const reloads: number[] = [];
  const saved = { sessionStorage: Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage') };
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    },
  });
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { reload: () => void reloads.push(1) } });
  try {
    const chunkErr = () => new Error('Failed to fetch dynamically imported module: /assets/ShelfView-abc.js');
    onError(chunkErr(), { fullPath: '/shelf' });
    assert.equal(store.get('yuedu.chunk-reload-tried'), '1', '第一次应记下「已尝试刷新」标记');

    // 第二次（模拟刷新后仍失败）：不许再刷新，避免无限重载
    onError(chunkErr(), { fullPath: '/shelf' });
    assert.equal(store.size, 1, '不该写入新标记');

    // 非 chunk 错误（例如守卫抛错）：只留痕，不动刷新标记
    store.clear();
    onError(new Error('guard boom'), { fullPath: '/x' });
    assert.equal(store.size, 0, '非 chunk 错误不该触发刷新兜底');
  } finally {
    if (saved.sessionStorage) Object.defineProperty(globalThis, 'sessionStorage', saved.sessionStorage);
    else delete (globalThis as unknown as { sessionStorage?: unknown }).sessionStorage;
    delete (globalThis as unknown as { location?: unknown }).location;
  }
});
