/**
 * 契约层**独立出口**（`@yuedu/core/contract`）—— Phase 1.4 的前置条件（评估文档明确要求）。
 *
 * ## 为什么必须单开一个出口
 * core 的根出口（`src/index.ts`）是 `export *`，它连带导出了 `user-store` / `net` / `dom`，
 * 而那些模块 import 了 `node:sqlite` / `node:fs` / `jsdom` —— 浏览器里连**加载**都会失败。
 * 而 Web 端真正需要的只是**类型**（`ShelfBook` / `Bookmark` / `EngineContext`…）。
 *
 * 于是给契约单独开一个出口，Web 端这样用：
 *   `import type { ShelfBook } from '@yuedu/core/contract'`
 * ⇒ 编译期擦除、运行时**零依赖**，「浏览器直接打开」这条部署形态不受影响。
 *
 * ## 硬约束（改这个文件前先读）
 * 这里**只能** re-export 契约模块，且契约模块内部只允许 `import type`（现状已核实：
 * `engine/error/login-v2/types/user-data` 五个文件**全是** `import type`）。
 * 一旦引入任何带副作用的实现（jsdom / node 内建 / 真实函数），Web 端就会被打包进浏览器无法运行的东西。
 * 回归锁：`apps/web` 的构建产物不得出现 `node:` 内建（见交接文档 §4.10）。
 */
export * from './engine';
export * from './error';
export * from './login-v2';
export * from './types';
export * from './user-data';
