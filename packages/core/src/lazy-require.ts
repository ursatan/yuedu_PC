/**
 * 惰性装载 CJS 模块（R113 / F-21 二期）。
 *
 * ## 为什么需要它
 * 桌面端服务端是**单文件 bundle**（`apps/desktop/build-server.mjs` → 20.7 MB）。esbuild 把每个
 * 依赖包包成 `var require_xxx = __commonJS({ …: (exports, module) => { …包体… } })`，模块体是
 * **函数体**：只要顶层 `import`/`require` 它，启动序列就会调一次 init ⇒ V8 当场编译整包代码。
 * 把装载挪进函数后，V8 只做**预解析**（跳过函数体），直到第一次真正调用才编译。
 * R110 用这个手法把 `opencc-js`（2.16 MB 简繁字典）挪出启动路径，解析段 1,533 → 1,301 ms。
 *
 * ## 两种运行形态都要活（R110 漏了这条）
 * · **桌面端 bundle**：`require('x')` 里的字面量已被 esbuild 静态解析成内部 init 调用，
 *   运行时不经过 node 的 `require`（包体已在 bundle 内，不需要磁盘上的 node_modules）；
 * · **dev / 测试（tsx 跑 ESM）**：ESM 作用域里**没有** `require`（实测 `typeof require === 'undefined'`）
 *   ⇒ 必须退回 `createRequire(import.meta.url)`，否则会静默降级成「模块不可用」。
 *
 * ⚠️ 调用方必须把 `require('包名')` **字面量**写在 `load` 里（不能拼变量）：
 * esbuild 只对字面量做静态解析，拼变量会让它退化成运行时 require ⇒ 桌面端 bundle 里没有这个包。
 *
 * @param load 真正装载模块的闭包（形如 `() => require('x')`）
 * @param id   包名（仅 tsx/ESM 兜底用）
 * @returns 取模块的函数：首次调用才装载；装不上返回 `null`（**不抛**，由调用方决定降级还是报错）
 */
import { createRequire } from 'node:module';

export function lazyModule<T>(load: () => T, id: string): () => T | null {
  let mod: T | null = null;
  let tried = false;
  return () => {
    if (tried) return mod;
    tried = true;
    try {
      mod = load();
    } catch {
      // bundle 里不会走到这里（require 已被 esbuild 换成内部 init）；tsx 的 ESM 里 require 未定义
      try {
        mod = createRequire(import.meta.url)(id) as T;
      } catch {
        mod = null;
      }
    }
    return mod;
  };
}
