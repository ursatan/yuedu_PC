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
  },
});
