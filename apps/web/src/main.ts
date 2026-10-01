import { createApp } from 'vue';
import { createPinia } from 'pinia';
import ElementPlus from 'element-plus';
import 'element-plus/dist/index.css';
import 'element-plus/theme-chalk/dark/css-vars.css';
import App from './App.vue';
import router from './router';
import './styles/theme.css';
import { useReplaceRulesStore } from './stores/replaceRules';
import { useDictStore } from './stores/dict';
import { useReaderStore } from './stores/reader';
import { useSyncStore } from './stores/sync';

document.documentElement.classList.add('dark');

const pinia = createPinia();
const reader = useReaderStore(pinia);
const sync = useSyncStore(pinia);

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
  const results = await Promise.allSettled([
    reader.hydrateGroups(),
    reader.hydrateShelf(),
    reader.hydrateBookmarks(),
    // `#146`：划线高亮/笔记（与书签同构 —— 同一个「mount 前完成」的约束）
    reader.hydrateHighlights(),
    // `#145`：阅读偏好（字号/主题/排版）也上服务端 —— 同一套策略、同一个「mount 前完成」的约束
    reader.hydratePrefs(),
    // `#144`：用户全局净化规则 —— 同一个「mount 前完成」的约束（否则阅读首章会先显示未净化的正文）
    useReplaceRulesStore(pinia).hydrate(),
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
  createApp(App).use(pinia).use(router).use(ElementPlus).mount('#app');
})();
