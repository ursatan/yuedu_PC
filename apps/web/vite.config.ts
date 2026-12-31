import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { readFileSync } from 'node:fs';

/**
 * 产品版本号取**桌面端 package.json**（发布包就是用它打的），构建时注入成
 * `__APP_VERSION__` —— 「设置 · 关于」显示它，避免界面里再写一份会漂移的常量。
 *
 * 发版规则（2026-11-27 起）：`1` + `0` + YYMMDD + 两位序号，如 `1.0.26112701`
 * （本身即三段式 semver，package.json / 界面 / release 名完全一致，不做任何改写）。
 */
const APP_VERSION = (JSON.parse(
  readFileSync(new URL('../desktop/package.json', import.meta.url), 'utf8'),
) as { version: string }).version;

/**
 * 供应商分块（R24）：**只按包归属拆**，不按页面拆。
 *
 * 为什么需要：单入口一旦把 vue / element-plus / 播放器 / 编辑器全打进 `index-<hash>.js`，
 * 任何一行业务代码改动都会让用户重下 3.7 MB。按包拆开之后，业务代码变更只影响入口 chunk，
 * 供应商 chunk 的 hash 稳定、可长期缓存（首屏体积不变，但换版本的重下量小得多）。
 *
 * 为什么 `name` 必须是**固定字符串**：`scripts/check-bundle-budget.mjs` 按 chunk 名归类打印明细，
 * 哈希只出现在文件名里（`vendor-vue-<hash>.js`），名字本身稳定。
 *
 * 顺序即优先级（先命中先归组）：
 *  · `vendor-core` —— workspace 包 `@yuedu/core` 走 pnpm 软链，构建时 id 是真实路径 `packages/core/src/**`；
 *  · `vendor-editor` —— 先于 element 判，`@codemirror/*` 与 `@lezer/*` 归编辑器；
 *  · `vendor-pdf` / `vendor-media` —— 两者都是**懒加载**依赖，单独成块后不进首屏 closure。
 */
const VENDOR_CHUNKS: ReadonlyArray<readonly [RegExp, string]> = [
  [/(^|\/)packages\/core\/src\/|node_modules\/@yuedu\/core\//, 'vendor-core'],
  [/node_modules\/(@codemirror|@lezer|codemirror)\//, 'vendor-editor'],
  [/node_modules\/pdfjs-dist\//, 'vendor-pdf'],
  [/node_modules\/(artplayer|hls\.js)\//, 'vendor-media'],
  /**
   * R99（优化项 O3）：**只被直播页用的 `el-select` 家族单独成块**。
   *
   * 背景：`main.ts` 曾把 14 个组件全量全局注册 ⇒ 一个 `vendor-element`（195,428 B）被 entry
   * 静态 import ⇒ `index.html` 的 modulepreload 必然带上它，首屏白背**整块**。
   * 其中 `el-menu`/`el-menu-item` 是死代码（R37 换原生 `<nav>` 后 0 处使用），
   * `el-select`/`el-option` 只有 `views/LiveView.vue` 用（异步路由）。
   *
   * 现在：`ElSelect`/`ElOption` 改成 LiveView 本地导入，这里再把 `select`/`option` 两个组件目录
   * 单独成块 ⇒ 该块只有直播页的 chunk 引用、**不进首屏 preload**。
   * ⚠️ 范围**必须只写 select/option**：`scrollbar` 是 `el-dropdown`（shell 在用）的共享依赖，
   * 早先把 scrollbar 也划进本组，entry 就通过 dropdown 引到本块 ⇒ 整块又被 preload 回来（实测踩过）。
   */
  [/node_modules\/(element-plus|@element-plus)\/.*components\/(select|option)\//, 'vendor-element-select'],
  [/node_modules\/(element-plus|@element-plus)\//, 'vendor-element'],
  [/node_modules\/(vue|vue-router|pinia|@vue)\//, 'vendor-vue'],
];

function manualChunks(id: string): string | undefined {
  if (!id.includes('node_modules') && !id.includes('/packages/core/src/')) return undefined;
  /**
   * ⚠️ **带 query 的虚拟模块不归组**（`?url` / `?raw` / `?worker`）。
   * 实测坑：`utils/web-doc.ts` 与 `composables/useReaderHtmlShell.ts` 都 import 了
   * `hls.js/dist/hls.min.js?url` —— 它只是个「导出资源地址字符串」的几行模块，却命中了
   * `vendor-media` 的正则；于是一个**静态** import 把整个 vendor-media（736 kB，含 hls.js）
   * 拖进 `index.html` 的 modulepreload，首屏白背 736 kB。
   * 资源包装模块留在引用它的 chunk 里，才不会把异步依赖变成首屏依赖。
   */
  if (id.includes('?')) return undefined;
  for (const [re, name] of VENDOR_CHUNKS) {
    if (re.test(id)) return name;
  }
  return undefined;
}

export default defineConfig({
  plugins: [vue()],
  define: { __APP_VERSION__: JSON.stringify(APP_VERSION) },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: { output: { manualChunks } },
  },
  // 开发时把 /api 代理到 Fastify，避免跨端口 CORS 问题
  server: {
    // ⚠️ `host: true` 不是随便加的：不写的话 vite 只绑IPv6 `[::1]`，
    // 浏览器把 localhost 解析成 127.0.0.1 时就连不上（实测netstat 只看得到 `[::1]:5173`）。
    host: true,
    port: 5173,
    strictPort: true,   // 5173 被占就直接报错，别静默换端口（换了你开错页面还以为没生效）
    proxy: { '/api': process.env.YUEDU_API_PROXY || 'http://127.0.0.1:3000' },
  },
});
