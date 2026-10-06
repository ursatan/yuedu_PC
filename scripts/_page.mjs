/**
 * `D8`（方案 B）**页面片段外置**的运行时入口。
 *
 * ## 这个函数解决什么问题
 * 探针要往页面里塞一段 JS，老写法是把它写成**模板字符串**：
 *
 * ```js
 * await evalJs(`(() => {
 *   // 记录 loadNext 再打第 2 页      ← 注释里只要出现反引号，整段模板串就地终止
 *   return document.title;
 * })()`);
 * ```
 *
 * 反引号是模板串的**终止符**，而注释里的反引号在编辑器里看起来和 `${x}` 里那种一模一样
 * ⇒ 报错还指向模板串**开头那一行**（`SyntaxError: missing ) after argument list`
 * 指在 `await evalJs(...)` 那行），排查方向被带偏。本仓累计踩了 **7 次**。
 *
 * 方案 B：把片段写进**真实的 `.mjs` 文件**、就是普通函数体 ——
 *   · 反引号出现在 `//` 注释里**合法**（那是普通 JS 注释，不是字符串边界）；
 *   · 编辑器按 JS 高亮；`node --check` / `pnpm check:probes` 天然覆盖；
 *   · 不再需要把内层注释里的 `\n` 写成 `\\n`（老写法里那个「双层转义」是第二个坑）。
 *
 * ## 为什么这样包是**语义等价**的
 * 模板串的内容是**一个字符串**，它里面的标识符只能在页面里解析 —— 唯一能引用**探针作用域**
 * 的通道就是 `${...}`。所以把每个 `${expr}` 提成**函数参数**（实参仍在探针里求值），
 * 页面拿到的字符串与老写法**逐字节相同**。不存在「闭包变量丢失」这类风险。
 *
 * ## 用法
 * ```js
 * import { pageSrc } from './_page.mjs';
 * import * as PG from './pages/probe-292-294-ux.mjs';
 *
 * await evalJs(pageSrc(PG.stubFetch));
 * await evalJs(pageSrc(PG.openOpsItem, srcId));   // 对应原来的 ${JSON.stringify(srcId)}
 * ```
 *
 * ⚠️ **约定**：片段函数必须**自包含**（只依赖参数与页面全局）。别在里面引用别的模块变量 ——
 * 它在页面里跑，那些变量不存在。
 *
 * ⚠️ 片段要「有返回值」：函数体直接 `return (…);`。老写法里 `a(); 'ok'` 这种
 * 「语句列表靠 completion value 取值」的写法已统一改写成
 * `(() => { a(); return 'ok'; })()`（`D8` 迁移时改了 5 处）。
 */

/**
 * 把一个页面片段函数编译成可交给 `evalJs` 的源码字符串。
 *
 * @param {Function} fn 片段函数（来自 `scripts/pages/*.mjs`）
 * @param {...unknown} args 注入给片段的实参（走 `JSON.stringify`，必须是 JSON 可序列化的值）
 * @returns {string} 形如 `(function f(a0){…})(实参…)` 的源码
 */
export function pageSrc(fn, ...args) {
  if (typeof fn !== 'function') throw new TypeError('pageSrc: 第一个参数必须是页面片段函数');
  const src = fn.toString();
  const argv = args.map((a) => JSON.stringify(a)).join(', ');
  return '(' + src + ')(' + argv + ')';
}
