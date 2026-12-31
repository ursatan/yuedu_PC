import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

/**
 * 挂载级测试的**独立**入口（与既有 `tsx --test` 那套 node:test 分离）。
 *
 * 为什么要独立配置：
 *  · 既有前端测试是 node:test + tsx，**不能**编译 `.vue`；
 *  · 挂载级测试需要 vite 的 SFC 编译 + jsdom 环境，只有 vitest 能满足；
 *  · `include` 只收 `tests/mount` 下的挂载用例（后缀刻意不是 `.test.ts`：既有 `pnpm test` 的
 *    glob 是 `tests` 下所有 `.test.ts`，两者互不吞并，各自跑各自的）。
 *
 * 环境按**文件** opt-in：带 `@vitest-environment jsdom` 头注释的文件才进 jsdom，
 * 其余仍是 node —— 默认不开全局 DOM，避免拖慢/污染既有用例。
 */
export default defineConfig({
  plugins: [vue()],
  test: {
    include: ['tests/mount/**/*.mount.ts'],
    environment: 'node',
    globals: false,
    /**
     * R121（F-28）：`jsdom` 不提供 `fetch` ⇒ 组件挂载时顺带触发的 `fetch('/api/…')`（相对 URL）
     * 会抛 `Failed to parse URL` 让整份用例判失败（公开仓 `ci` 两条 job 的红就是这么来的）。
     * setup 只给「以 `/` 开头」的 URL 兜底空 JSON，用例自己 `vi.stubGlobal('fetch', …)` 仍优先生效。
     */
    setupFiles: ['tests/mount/setup.ts'],
    /**
     * R89 `P1-8`：vitest 默认 `testTimeout` 是 **5000 ms**，而挂载用例要现编译 SFC + 首跑 jsdom
     * （慢机/杀软扫描/CI 冷缓存时单例可达 8–12 s）⇒ 原来靠「刚好不超时」，机器一慢就红了，
     * 红得还像回归。这里放宽到 20 s：**每个用例仍有上界**（不是关掉超时），真死锁照样红。
     * `hookTimeout` 同步放宽 —— `beforeAll` 里要建 DOM 与 Element Plus 注册表。
     */
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
