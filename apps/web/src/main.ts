import { createApp } from 'vue';
import { createPinia } from 'pinia';
/**
 * ElementPlus 组件按需（R30 步 2；R99 收敛）：**首屏 shell 用到的 11 个** `el-*` 深路径导入。
 *
 * 为什么不能用根入口：`import ElementPlus from 'element-plus'` 是整包注册，rollup 把全部
 * 124 个组件拖进 `vendor-element`（实测 939,407 B，占首屏 raw 48.5%）⇒ 按需后 195,428 B。
 * R29 评估过的 `unplugin-vue-components` 无效：它的 resolver 仍指向 `element-plus/es` 根入口，
 * JS 一分不省、还多一个 devDependency（本轮「零新依赖」要避免的正是这个）。
 *
 * R99（优化项 O3）从这张表里移走两类：
 *  · `ElMenu` / `ElMenuItem`：**死代码** —— R37 侧栏换成原生 `<nav>` 之后全仓 0 处 `<el-menu>`；
 *  · `ElSelect` / `ElOption`：**只被一个异步页用**（`views/LiveView.vue`），改成那里本地导入
 *    ⇒ 它们（连带 scrollbar/popper 等私有依赖）留在直播页的 chunk 里，首屏不再背。
 * 新增 `el-*` 时**这里和下面的样式 import 都要加**（或像 LiveView 那样本地导入），
 * 漏了不会报错（渲染成空标签），由 `scripts/check-el-registry.mjs` 拦。
 */
import { ElAside, ElContainer, ElHeader, ElMain } from 'element-plus/es/components/container/index.mjs';
import { ElDropdown, ElDropdownItem, ElDropdownMenu } from 'element-plus/es/components/dropdown/index.mjs';
import { ElIcon } from 'element-plus/es/components/icon/index.mjs';
import { ElInput } from 'element-plus/es/components/input/index.mjs';
import { ElTooltip } from 'element-plus/es/components/tooltip/index.mjs';
/**
 * ElementPlus 样式按需（R30 步 1）：只引**用到的**组件样式，不再引 `dist/index.css`（全量 364 kB）。
 *
 * 15 条 = 14 个模板里出现的 `el-*` 组件（container/aside/main/header 各算一个目录，
 * dropdown/dropdown-menu/dropdown-item、menu/menu-item、select/option 同理）+ `base`。
 * 组件自身的 `style/css` 会带出依赖（select → scrollbar/popper/tag/option-group，tooltip → popper），
 * 所以这里不重复列依赖项。**加新 `el-*` 组件时这里必须同步加一行** ——
 * 漏加不会有任何报错，只会「组件没样式」，由 `scripts/check-el-registry.mjs` 拦。
 * 暗色变量仍在下面单独引 `theme-chalk/dark/css-vars.css`（它只定义变量，不含组件样式）。
 */
import 'element-plus/es/components/base/style/css';
import 'element-plus/es/components/aside/style/css';
import 'element-plus/es/components/container/style/css';
import 'element-plus/es/components/dropdown/style/css';
import 'element-plus/es/components/dropdown-item/style/css';
import 'element-plus/es/components/dropdown-menu/style/css';
import 'element-plus/es/components/header/style/css';
import 'element-plus/es/components/icon/style/css';
import 'element-plus/es/components/input/style/css';
import 'element-plus/es/components/main/style/css';
import 'element-plus/es/components/tooltip/style/css';
import 'element-plus/theme-chalk/dark/css-vars.css';
import App from './App.vue';
import router from './router';
import './styles/theme.css';
import { useReplaceRulesStore } from './stores/replaceRules';
import { useDictStore } from './stores/dict';
import { useReaderStore } from './stores/reader';
import { useSyncStore } from './stores/sync';
import { resolveImageProxyOrigin } from './utils/image-origin';
// 自定义默认封面（`#793`）：IndexedDB → 对象地址，必须在首帧之前就绪（否则会先闪内置图再换图）
import { hydrateDefaultCoverImage } from './utils/default-cover';
// `#209` 桌面端（Electron 外壳）能力接线：托盘 / 全局快捷键 / 双击 txt·epub 打开
import { initDesktopBridge, isDesktop } from './desktop';

document.documentElement.classList.add('dark');
/* 桌面外壳右上角是 WCO 原生窗口按钮（最小化/最大化/关闭）——
   标记到 <html> 上，让右上角浮层（ToastHost）按 `--overlay-safe-top` 下移避让。 */
document.documentElement.classList.toggle('is-desktop-shell', isDesktop());

const pinia = createPinia();
const reader = useReaderStore(pinia);
const sync = useSyncStore(pinia);

/**
 * ElementPlus 注册表（R30 步 2）：模板里出现的 14 个 `el-*` 组件，逐个 `app.use()`。
 *
 * ⚠️ 数组里少一个 ⇒ 该标签在页面上是**未注册的自定义元素**（Vue 只打一条 warn、渲染成空标签），
 * 构建和类型检查都不会报错 —— 所以有 `scripts/check-el-registry.mjs` 按标签面反查这张表。
 */
const EL_COMPONENTS = [
  ElContainer, ElHeader, ElAside, ElMain,
  ElDropdown, ElDropdownMenu, ElDropdownItem,
  ElInput, ElIcon, ElTooltip,
];

/**
 * 把 pinia 实例挂到 `window.__pinia` —— **只给端到端探针用**（`scripts/probe-*.mjs`）。
 *
 * 为什么需要：`#203` 朗读要验状态机（暂停位置、逐句推进、语速换算），而**无头 Chromium
 * 没有任何 TTS 音色**（`getVoices()` 空）、真的发声在页面上也**没有任何可观察痕迹**。
 * 探针因此要注入一个替身引擎（`readAloud.__setEngine`），而 store 实例只有从这里才拿得到。
 *
 * ⚠️ 这是**调试口**，不是业务 API：它只暴露 store 容器，不新增任何能力，
 * 且生产构建里同样存在（要判断构建类型再剔除反而更绕）。若将来要移除，
 * 需同步改 `scripts/probe-203-read-aloud.mjs`。
 */
(window as unknown as { __pinia?: typeof pinia }).__pinia = pinia;

/**
 * Phase 1.4（`#66`）：启动时与**服务端**对齐用户数据（书架分组 / 书架 / 书签）。
 *
 * ⚠️ **必须在 `mount` 之前完成**（所以下面用 async IIFE 而不是「挂载后再后台对齐」）：
 * 策略里有一条「服务端非空 ⇒ 以服务端为准」，若界面先渲染，用户在最初几十毫秒里加的那本书
 * 会被随后到达的服务端数据**覆盖掉** —— 静默丢数据，且无法复现取证。
 *
 * 离线（服务端没起 —— 用户关掉 `start-server.bat` 是常态）时三个 `hydrateX()` **都不抛错**，
 * 保持 localStorage 里那份继续用；非离线错误（如 503 用户数据不可用）在这里**留痕但不阻断** ——
 * 对齐失败不该让整个应用白屏。
 *
 * 不用顶层 `await`：Vite 默认 `build.target = 'modules'`（es2020）**不支持 TLA**，会直接构建失败。
 */
void (async () => {
  /**
   * R94（优化项 O2）：**净化规则不进这条 `await`**。
   *
   * 实测（R93 之后的弱网首屏 46 请求 / 798.7 kB）：`GET /api/user/replace-rules` **85.1 kB / 4.6 s**，
   * 而它只影响「阅读正文/章节标题的渲染」，首屏（首页统计 + 书架最近 6 本）一个字段都不用。
   * 此前把它放在 `await` 里 ⇒ 首屏白等 4.6 s（LCP 14.5 s 里 4.6 s 是它）。
   *
   * 语义不变：策略仍是「服务端非空 ⇒ 以服务端为准」，只是**生效时刻**从「mount 前」变成
   * 「mount 后若干百毫秒」。这期间 `localStorage` 里那份规则（上次的）照常可读 ——
   * 用户在这几百毫秒里点开一本书的概率极低，且即便点开，本章用的是上次的规则，
   * 下一次渲染正文（翻页/换章）就切到新规则。
   */
  const replaceRules = useReplaceRulesStore(pinia);
  void replaceRules.hydrate().catch((e: unknown) => {
    console.warn('[main] 净化规则对齐失败（保持本地缓存）：', e);
  });
  const results = await Promise.allSettled([
    reader.hydrateGroups(),
    reader.hydrateShelf(),
    reader.hydrateBookmarks(),
    // `#146`：划线高亮/笔记（与书签同构 —— 同一个「mount 前完成」的约束）
    reader.hydrateHighlights(),
    // `#145`：阅读偏好（字号/主题/排版）也上服务端 —— 同一套策略、同一个「mount 前完成」的约束
    reader.hydratePrefs(),
    // `#189`：字典规则也上服务端（此前只存 localStorage ⇒ 不同 origin 各存各的）
    useDictStore(pinia).hydrate(),
  ]);
  for (const r of results) {
    if (r.status === 'rejected') console.warn('[main] 用户数据对齐失败（保持本地缓存）：', r.reason);
  }
  /**
   * 阶段 1.5（`#143`）：把**离线指示与自动重传**挂上。
   * 放在对齐之后、挂载之前都不影响（它只订阅状态 + 起定时器），但必须**在挂载前**——
   * 否则首帧渲染时 `online` 还是初始值，界面上会闪一下「离线」。
   */
  sync.start();
  /**
   * `#702` **图片代理换 origin**（`127.0.0.1` ↔ `localhost`）：让一页几十张慢图去占
   * 另一个 origin 的 6 条连接，而不是把本页那 6 条吃满（吃满 ⇒ 心跳排队 ⇒ 误报「服务离线」）。
   * 内部自带自检（真加载一张 1×1 GIF），失败静默回落到同源，且**不抛错**。
   * 放在 mount 之前：首屏封面渲染时 `imgSrc()` 就已经拿到正确的 origin。
   */
  await resolveImageProxyOrigin();
  /**
   * 自定义默认封面：图在 IndexedDB 里，启动时还原成 `blob:` 地址。
   * 放在 mount 之前 —— 首屏封面渲染时 `customDefaultCoverUrl` 已经有值，
   * 不会出现「先画内置宣纸、下一帧换成自定义图」的闪动。
   * 内部吞错：读不到/图坏了 ⇒ 保持空串 ⇒ 全局回落内置默认封面。
   */
  await hydrateDefaultCoverImage();
  const app = createApp(App).use(pinia).use(router);
  for (const component of EL_COMPONENTS) app.use(component);
  app.mount('#app');
  /**
   * `#209` 桌面端能力接线（托盘/快捷键/双击打开）。**必须在挂载之后**：
   * 它要用 pinia（导入本地书要走 reader store）与 router（托盘菜单跳设置页）。
   * 浏览器里 `window.yuedu` 不存在 ⇒ 整个函数是 no-op。
   * ★ router **由这里注入**（而不是 desktop.ts 自己 import）—— 否则
   *   `router → MainLayout → desktop → router` 会构成循环依赖，dev 模式白屏。
   * ⚠️ 顺序也在它自己内部管着：先挂监听、再通知主进程「我准备好了」（`rendererReady`），
   *    否则主进程可能在监听还没挂上时就把「双击打开」的文件发出来。
   */
  initDesktopBridge({ navigate: (p) => { void router.push(p); } });
})();
