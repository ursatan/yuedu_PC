import { createApp } from 'vue';
import { createPinia } from 'pinia';
import ElementPlus from 'element-plus';
import 'element-plus/dist/index.css';
import 'element-plus/theme-chalk/dark/css-vars.css';
import App from './App.vue';
import router from './router';
import './styles/theme.css';
import { useReaderStore } from './stores/reader';

document.documentElement.classList.add('dark');

const pinia = createPinia();
createApp(App).use(pinia).use(router).use(ElementPlus).mount('#app');

/**
 * Phase 1.4（`#66`）：启动后与**服务端**对齐书架分组。
 *
 * 放在 `mount` 之后：界面先渲染，对齐在后台跑（不阻塞首屏）。
 * 离线（服务端没起 —— 用户关掉 `start-server.bat` 是常态）时 `hydrateGroups()` **不抛错**，
 * 保持 localStorage 里那份继续用；只有非离线错误才需要在这里留痕。
 */
void useReaderStore(pinia)
  .hydrateGroups()
  .catch((e) => console.warn('[main] 书架分组对齐失败（保持本地缓存）：', e));
