import { createRouter, createWebHashHistory, type RouteRecordRaw } from 'vue-router';
import MainLayout from '../layouts/MainLayout.vue';
import DashboardView from '../views/DashboardView.vue';
import { toast } from '../toast';
import { routeDone, routeStart } from '../route-progress';

/**
 * 路由表（对齐 OmniFlow，含 `#914` 直播）：
 *  01 首页 / 02 跨源搜索 / 03 书架 / 04 影视库
 *  05 书院(书/漫发现) / 06 影院(影视发现) / 07 RSS 发现 / 08 直播
 *  09 规则工坊 / 10 源管理 / 11 设置
 *
 * R24：**首屏只静态引入布局与首页**（`MainLayout` + `DashboardView`），其余 view 一律
 * `() => import()` 懒加载 —— 首屏字节因此不再包含搜索/书架/工坊/播放器等页面的代码。
 * path / name / meta / redirect 与懒加载前逐字一致（`tests/router-lazy.test.ts` 锁住）。
 */
const routes: RouteRecordRaw[] = [
  {
    path: '/',
    component: MainLayout,
    children: [
      { path: '', name: 'dashboard', component: DashboardView, meta: { title: '首页' } },
      { path: 'search', name: 'search', component: () => import('../views/SearchView.vue'), meta: { title: '跨源搜索' } },
      { path: 'shelf', name: 'shelf', component: () => import('../views/ShelfView.vue'), meta: { title: '书架' } },
      { path: 'video', name: 'video', component: () => import('../views/VideoLibView.vue'), meta: { title: '影视' } },
      { path: 'discovery/books', name: 'discovery-books', component: () => import('../views/DiscoverView.vue'), meta: { title: '书院 · 书源发现', kinds: ['legado'] } },
      { path: 'discovery/video', name: 'discovery-video', component: () => import('../views/DiscoverView.vue'), meta: {
        title: '影院 · 影视源发现',
        // `#891` TVBox 也是影视源：同一页收两种 kind（用户口径：融进影院，不另开对话框）
        kinds: ['maccms', 'tvbox'],
      } },
      { path: 'discovery/rss', name: 'discovery-rss', component: () => import('../views/DiscoverView.vue'), meta: { title: 'RSS 订阅发现', kinds: ['rss'] } },
      // `#914` 直播 / IPTV：左右两栏（左频道/分组，右播放）
      { path: 'live', name: 'live', component: () => import('../views/LiveView.vue'), meta: { title: '直播' } },
      { path: 'workshop', name: 'workshop', component: () => import('../views/WorkshopView.vue'), meta: { title: '规则工坊' } },
      { path: 'source-mgr', name: 'source-mgr', component: () => import('../views/SourceManagerView.vue'), meta: { title: '源管理' } },
      { path: 'dict', name: 'dict', component: () => import('../views/DictView.vue'), meta: { title: '字典' } },
      /**
       * 用户 2026-12-08：段评 fixture 演示（源库无 reviewRule，先把「统计 → 气泡 → 详情」链路跑通）。
       * 侧栏不放入口，直接用 `/review-demo` 打开；真实源到位后换数据源即可。
       */
      { path: 'review-demo', name: 'review-demo', component: () => import('../views/ReviewDemoView.vue'), meta: { title: '段评演示' } },
      { path: 'stats', name: 'stats', component: () => import('../views/StatsView.vue'), meta: { title: '阅读统计' } },
      { path: 'downloads', name: 'downloads', component: () => import('../views/DownloadsView.vue'), meta: { title: '下载管理' } },
      { path: 'settings', name: 'settings', component: () => import('../views/SettingsView.vue'), meta: { title: '设置' } },
      // 影视详情 / 播放器已改为**全局浮窗**（components/VDetailOverlay.vue 与
      // PlayerOverlay.vue，见 stores/vod.ts 注释）。旧路径保留重定向，避免历史链接/书签 404。
      { path: 'v-detail', redirect: '/' },
      { path: 'player', redirect: '/' },
    ],
  },
  { path: '/:pathMatch(.*)*', redirect: '/' },
];

const router = createRouter({
  history: createWebHashHistory(), // Hash：服务端无需 SPA fallback
  routes,
  scrollBehavior() {
    return { top: 0 };
  },
});

/**
 * R57（B9）路由进度：懒加载 chunk 的真实等待时间才显示细条（延迟 160ms，见 `route-progress.ts`）。
 * 结束时**归零**而不是减法：重定向会让 `beforeEach` 多跑一次（`afterEach` 只来一次），
 * 减法会攒出永远收不掉的计数（细条卡在顶部）。
 */
router.beforeEach(() => {
  routeStart();
  return true;
});

router.afterEach((to) => {
  routeDone();
  const t = (to.meta?.title as string) || 'YueDu';
  document.title = `${t} · 悦读 YueDu`;
});

/**
 * 懒加载 chunk 拉取失败的兜底（R24）。
 *
 * 触发场景都是真实存在的：桌面端升级后旧 `index.html` 还指着已被替换的 `assets/<name>-<hash>.js`、
 * 绿色包漏拷文件、或离线时缓存只命中了一半。**默认行为是「什么都不发生」** —— 页面停在旧路由上，
 * 用户看到的是点菜单没反应（白屏/假死），控制台之外没有任何线索。
 *
 * 这里给一条明确提示并自动刷新一次（刷新会重新请求 `index.html`，拿到当前真实的 chunk 名）。
 * 刷新只做一次：`sessionStorage` 里的标记还在就说明「刚刷新过仍然拿不到」⇒ 不再刷新（否则无限重载），
 * 改为让用户手动重启应用/重新安装。
 */
const CHUNK_RELOADED_FLAG = 'yuedu.chunk-reload-tried';

/** 只有这些错误才是「chunk 拿不到」；其余导航错误（如守卫抛错）只留痕、不刷新 */
const CHUNK_ERROR_RE =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk \S+ failed|Load failed/i;

/** `sessionStorage` 在隐私模式/被禁用时会抛 —— 三种结果都要能区分（`unknown` ⇒ 不自动刷新） */
function flagOf(): 'yes' | 'no' | 'unknown' {
  try {
    return globalThis.sessionStorage?.getItem(CHUNK_RELOADED_FLAG) === '1' ? 'yes' : 'no';
  } catch {
    return 'unknown';
  }
}

router.onError((err, to) => {
  // R57：导航失败了也要收细条（否则 chunk 拉取失败时细条会一直挂在顶部）
  routeDone();
  const message = String((err as Error | undefined)?.message ?? err ?? '');
  if (!CHUNK_ERROR_RE.test(message)) {
    console.error('[router] 导航失败：', to?.fullPath ?? '', err);
    return;
  }
  console.error('[router] 页面资源加载失败：', to?.fullPath ?? '', err);
  // 已经刷新过一次还是失败（或标记根本写不进去）⇒ 不刷新，交给用户重启/重装，避免无限重载
  if (flagOf() === 'yes') {
    toast('页面资源缺失（可能是安装包不完整），请重启应用或重新安装', 'error', 15_000);
    return;
  }
  try {
    globalThis.sessionStorage?.setItem(CHUNK_RELOADED_FLAG, '1');
  } catch {
    toast('页面资源加载失败，请手动刷新页面', 'error', 15_000);
    return;
  }
  toast('页面资源已更新，正在刷新…', 'warn', 8_000);
  globalThis.setTimeout(() => globalThis.location?.reload(), 600);
});

export default router;
