<script setup lang="ts">
/**
 * MainLayout —— 复用 OmniFlow 布局骨架（el-container 四态导航 + crumb 顶栏）
 * 保留 YueDu 自己的：品牌区（顶部）、服务状态（底部）、全局搜索顶栏、导航项（含 `#914` 直播）
 */
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Search, Location } from '@element-plus/icons-vue';
import { useSourcesStore } from '../stores/sources';
import { useSyncStore } from '../stores/sync';
import { useReaderStore } from '../stores/reader';
import { useAudioStore } from '../stores/audio';
import NavIcon from '../components/NavIcon.vue';
// 影视链浮窗（原 VDetailView / PlayerView 整页跳转的浮窗化 —— 见 stores/vod.ts 注释）
import VDetailOverlay from '../components/VDetailOverlay.vue';
import SchemeImportHost from '../components/SchemeImportHost.vue';
// R49：品牌标（简约「悦」）—— 与 `public/favicon.svg`、设置「关于」同一份字形
import BrandMark from '../components/BrandMark.vue';
/**
 * R24 首屏预算：播放器浮窗改**懒加载**（artplayer + hls.js ≈ 719 kB 移出首屏）。
 *
 * 三条必须同时成立，否则只是「把字节移出测量口径」而不是真的不加载：
 *  ① 渲染用 `v-if="p.open || everOpened"`（下面模板里），`everOpened` 一旦为 true **不再卸载** ——
 *     播放器内部有 artplayer 实例/进度上报，卸载会打断播放；
 *  ② 首帧之后 `requestIdleCallback` 空闲**预取**该 chunk（失败静默），所以正常用户点播放时
 *     chunk 已在模块缓存里，加载态≈0；
 *  ③ 真没命中时：纯转圈态**不超过 200ms**，之后给可读说明；`onError` 自动**重试一次**，
 *     仍失败给可读错误 —— 不许「点了没反应」。
 */
import { usePlayerStore } from '../stores/player';
import { toast } from '../toast';
// R57（B9）：浮层入历史（后退先关浮层，hash 不变）—— 实现与口径见 src/overlay-history.ts
import { useOverlayHistory } from '../overlay-history';
import { useVodStore } from '../stores/vod';
// R57（B9）：懒加载路由的真实等待细条（逻辑在 src/route-progress.ts）
import RouteProgress from '../components/RouteProgress.vue';
// R59（B9）：任务中心（右侧常显入口，非模态）。**异步加载**：它要读 health / downloads 两个 store，
// 静态引入会把下载管理器 + 体检轮询一起拽进 entry（实测 +15,239 B）⇒ 与播放器/阅读器同一条 R24 纪律：
// 组件本体走 chunk，入口只留一个异步占位（首帧后立即请求，不影响可见性：有任务才会出胶囊）。
const TaskCenter = defineAsyncComponent({
  loader: () => import('../components/TaskCenter.vue'),
  delay: 0,
  timeout: 20_000,
});
// `#1067` 书源体检 HUD：跨页面常显（任务持有在 `stores/health.ts`，这里只挂一次）
import HealthHud from '../components/HealthHud.vue';
import { useHealthStore } from '../stores/health';
import { isDesktop } from '../desktop';
import { getSystemIdentity, type SystemIdentity } from '../ops-api';

const route = useRoute();
const router = useRouter();
const st = useSourcesStore();
/** 服务可达性 + 待同步（阶段 1.5 / `#143`）——**唯一实现**在 stores/sync.ts，这里只是显示 */
const sync = useSyncStore();
const vod = useVodStore();



/* ---------------- R24：播放器浮窗懒加载（见上方 import 处的三条约束） ---------------- */
const player = usePlayerStore();
/** 纯转圈态上限：超过它就补一句可读说明（不是「等更久」，是「别让用户猜」）；R33 起播放器 / 阅读器共用 */
const PLAYER_BOOT_HINT_MS = 200;
const playerChunk = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
const playerSlow = ref(false);
let playerHintTimer: ReturnType<typeof setTimeout> | null = null;
/** 一旦打开过就**不再卸载**（播放器内部持有 artplayer 实例与进度上报） */
const everOpened = ref(false);

function clearPlayerHint(): void {
  if (playerHintTimer) {
    globalThis.clearTimeout(playerHintTimer);
    playerHintTimer = null;
  }
}

const PlayerOverlay = defineAsyncComponent({
  loader: async () => {
    clearPlayerHint();
    playerChunk.value = 'loading';
    playerSlow.value = false;
    playerHintTimer = globalThis.setTimeout(() => {
      if (playerChunk.value === 'loading') playerSlow.value = true;
    }, PLAYER_BOOT_HINT_MS);
    try {
      const mod = await import('../components/PlayerOverlay.vue');
      playerChunk.value = 'ready';
      playerSlow.value = false;
      clearPlayerHint();
      return mod;
    } catch (e) {
      playerChunk.value = 'error';
      clearPlayerHint();
      throw e;
    }
  },
  delay: 0,
  timeout: 20_000,
  onError(err, retry, fail, attempts) {
    // 只自动重试一次：第二次仍失败就给可读错误，避免「点播放什么都不发生」
    if (attempts <= 1) {
      retry();
      return;
    }
    console.error('[layout] 播放器组件加载失败：', err);
    playerChunk.value = 'error';
    playerSlow.value = false;
    clearPlayerHint();
    toast('播放器组件加载失败，请刷新页面后重试', 'error', 8000);
    fail();
  },
});

watch(
  () => player.open,
  (open) => {
    if (open) everOpened.value = true;
  },
  { immediate: true },
);

onBeforeUnmount(clearPlayerHint);

/* ---------------- R33：阅读浮层懒加载（与上面播放器同一份形态：真延迟，不摘模板） ---------------- */
/**
 * `ReaderOverlay` 独占可达集 79 个模块 / 入口 390,008 B（`docs/ref/entry-chunk-2026-12-19.md` §3 候选 A）。
 * 它原先在 `MainLayout.vue` 静态引入 + 模板里**无条件**渲染（门控只在组件自己的根节点 `v-if="r.open"` 上），
 * 于是整个阅读器都进了入口 chunk。改成异步组件后必须**同时**补下面三条，否则只是把字节移出测量口径：
 *  ① 模板 `v-if="r.open || readerEverOpened"` —— 打开过就不再卸载（阅读态里有分页几何、卷曲动画、
 *     自动滚动等一堆实例状态，卸载会丢页位；`PlayerOverlay` 是同一份语义）；
 *  ② 首帧后 `requestIdleCallback` 空闲预取该 chunk（失败静默），冷启动第一次开书不必等下载；
 *  ③ 真没命中时给可读提示，`onError` 自动重试一次，仍失败给可读错误 —— 不许「点了开书白屏」。
 */
const r = useReaderStore();
/**
 * R57（B9）：把三个全局浮层接进浏览器历史（从底到顶：影视详情 → 播放器 → 阅读器）。
 * 打开任一浮层时压一条**同 URL** 的历史项，后退先关最上面那层；hash 不变（URL 一个字都不改）。
 */
useOverlayHistory([
  { name: 'vod-detail', isOpen: () => vod.detailOpen, close: () => vod.closeDetail() },
  { name: 'player', isOpen: () => player.open, close: () => player.close() },
  { name: 'reader', isOpen: () => r.open, close: () => r.close() },
]);
const readerChunk = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
const readerSlow = ref(false);
let readerHintTimer: ReturnType<typeof setTimeout> | null = null;
/** 一旦打开过就**不再卸载**（阅读态实例状态见上） */
const readerEverOpened = ref(false);

function clearReaderHint(): void {
  if (readerHintTimer) {
    globalThis.clearTimeout(readerHintTimer);
    readerHintTimer = null;
  }
}

const ReaderOverlay = defineAsyncComponent({
  loader: async () => {
    clearReaderHint();
    readerChunk.value = 'loading';
    readerSlow.value = false;
    readerHintTimer = globalThis.setTimeout(() => {
      if (readerChunk.value === 'loading') readerSlow.value = true;
    }, PLAYER_BOOT_HINT_MS);
    try {
      const mod = await import('../components/ReaderOverlay.vue');
      readerChunk.value = 'ready';
      readerSlow.value = false;
      clearReaderHint();
      return mod;
    } catch (e) {
      readerChunk.value = 'error';
      clearReaderHint();
      throw e;
    }
  },
  delay: 0,
  timeout: 20_000,
  onError(err, retry, fail, attempts) {
    // 与播放器同一条：只自动重试一次，第二次仍失败就给可读错误
    if (attempts <= 1) {
      retry();
      return;
    }
    console.error('[layout] 阅读器组件加载失败：', err);
    readerChunk.value = 'error';
    readerSlow.value = false;
    clearReaderHint();
    toast('阅读器组件加载失败，请刷新页面后重试', 'error', 8000);
    fail();
  },
});

watch(
  () => r.open,
  (open) => {
    if (open) readerEverOpened.value = true;
  },
  { immediate: true },
);

onBeforeUnmount(clearReaderHint);

/**
 * 首帧之后**空闲预取**播放器 / 阅读器 chunk。
 * 失败静默（不打扰没用到的用户）—— 真打开时还有提示 / 错误态兜底。
 * 预取成功后把状态标 `ready`：模块已在 ESM 缓存里，打开时不必再闪一下加载态。
 */
onMounted(() => {
  const prefetch = (): void => {
    void import('../components/PlayerOverlay.vue')
      .then(() => {
        if (playerChunk.value === 'idle') playerChunk.value = 'ready';
      })
      .catch(() => {
        /* 失败静默：真正打开时再走 loader（含重试与可读错误） */
      });
    void import('../components/ReaderOverlay.vue')
      .then(() => {
        if (readerChunk.value === 'idle') readerChunk.value = 'ready';
      })
      .catch(() => {
        /* 失败静默：真正开书时再走 loader（含重试与可读错误） */
      });
  };
  const ric = (globalThis as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  }).requestIdleCallback;
  if (typeof ric === 'function') ric(prefetch, { timeout: 3000 });
  else globalThis.setTimeout(prefetch, 1200);
});

/* ---------------- R33-B：音频浮窗懒加载 ---------------- */
/**
 * 音频**状态**在 `stores/audio.ts`（`<video>` 元素也由 store 自己创建，见那边 `el` 的注释），
 * 这个组件只是**界面**。所以异步化不影响播放：`book` 一置真就说明用户点过听书，
 * 此时再去拉 chunk（本地 ~17 kB），播放本身已经开始。
 * 门控同样「打开过不卸载」：条/浮窗形态里有拖拽位置、波形等实例状态。
 */
const audio = useAudioStore();
const audioEverOpened = ref(false);
const AudioPlayer = defineAsyncComponent({
  loader: () => import('../components/AudioPlayer.vue'),
  delay: 0,
  timeout: 20_000,
  onError(err, retry, fail, attempts) {
    if (attempts <= 1) {
      retry();
      return;
    }
    console.error('[layout] 音频组件加载失败：', err);
    toast('音频组件加载失败，请刷新页面后重试', 'error', 8000);
    fail();
  },
});

watch(
  () => audio.book,
  (b) => {
    if (b) audioEverOpened.value = true;
  },
  { immediate: true },
);

/* ---- 导航四态（对齐 OmniFlow） ---- */
type NavMode = 'wide' | 'narrow' | 'icon' | 'hidden';
const NAV_MODES: NavMode[] = ['wide', 'narrow', 'icon', 'hidden'];
const NAV_WIDTHS: Record<NavMode, string> = { wide: '240px', narrow: '88px', icon: '64px', hidden: '0px' };
const NAV_MODE_LABEL: Record<NavMode, string> = { wide: '宽态', narrow: '窄态', icon: '仅图标', hidden: '隐藏' };
const NAV_STORE_KEY = 'yuedu.ui.navMode';
const navMode = ref<NavMode>((localStorage.getItem(NAV_STORE_KEY) as NavMode) || 'wide');
const navWidth = computed(() => NAV_WIDTHS[navMode.value] ?? '240px');
const nextLabel = computed(() => {
  const idx = NAV_MODES.indexOf(navMode.value);
  return NAV_MODE_LABEL[NAV_MODES[(idx + 1) % NAV_MODES.length] ?? 'wide'] ?? '宽态';
});

/**
 * R106（判据：el-dropdown 用量归零）：**自绘弹出菜单**，三处触发共用一份状态与键盘处理。
 *
 * 为什么换：R100 实验 B 实测摘掉 el-dropdown 家族首屏 raw 少 **34,604 B**（−4.9%）—— 这是
 * 「首屏字节上限」这条线最大的一块；而两处用法都**不需要浮层能力**（不跟滚动、不做边界翻转、
 * 内容固定 2 / 4 项）。R106 起换成原生 `<button>` + `<ul role="menu">`：
 *   · 触发：服务按钮 `click`；切换条 `click` = 循环下一态（**行为保留**）、`contextmenu` = 选态菜单；
 *     隐藏态左缘条同样「左键循环 / 右键选态」；
 *   · 键盘：`ArrowDown/ArrowUp/Home/End` 在项间移动、`Esc` 关闭并**把焦点还给触发元素**、
 *     `Tab` 只在菜单内移出（不困住焦点）；触发按钮本身 `ArrowDown` 直接开菜单；
 *   · 关闭：点空白处（capture 阶段 `pointerdown`）、鼠标移出、选中任一项。
 *
 * `menuKind` 为 `null` 时三处菜单都不渲染 ⇒ 首屏 DOM 与改前一致（只有按钮，没有浮层容器）。
 */
type MenuKind = 'service' | 'nav' | 'nav-hidden';
const menuKind = ref<MenuKind | null>(null);
const serviceBtn = ref<HTMLButtonElement | null>(null);
const navStrip = ref<HTMLButtonElement | null>(null);
const hiddenStrip = ref<HTMLButtonElement | null>(null);
const menuEl = ref<HTMLElement | null>(null);

function menuTrigger(): HTMLElement | null {
  if (menuKind.value === 'service') return serviceBtn.value;
  if (menuKind.value === 'nav') return navStrip.value;
  if (menuKind.value === 'nav-hidden') return hiddenStrip.value;
  return null;
}
/** 菜单里**当前可用**的项（禁用项跳过，`ArrowDown` 才不会停在灰项上） */
function menuButtons(): HTMLButtonElement[] {
  return menuEl.value ? [...menuEl.value.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')] : [];
}
function focusMenuItem(i: number): void {
  const items = menuButtons();
  if (!items.length) return;
  items[(i + items.length) % items.length]?.focus();
}
function openMenu(kind: MenuKind): void {
  menuKind.value = kind;
  void nextTick(() => focusMenuItem(0));
}
function closeMenu(back = false): void {
  const trigger = menuTrigger();
  menuKind.value = null;
  if (back) trigger?.focus();
}
function toggleMenu(kind: MenuKind): void {
  if (menuKind.value === kind) closeMenu(true);
  else openMenu(kind);
}
function onMenuKeydown(e: KeyboardEvent): void {
  const items = menuButtons();
  const cur = items.indexOf(document.activeElement as HTMLButtonElement);
  if (e.key === 'Escape') {
    e.preventDefault();
    closeMenu(true);
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    focusMenuItem(cur + 1);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    focusMenuItem(cur - 1);
  } else if (e.key === 'Home') {
    e.preventDefault();
    focusMenuItem(0);
  } else if (e.key === 'End') {
    e.preventDefault();
    focusMenuItem(items.length - 1);
  } else if (e.key === 'Tab') {
    // 不困住焦点：Tab 就是「离开菜单」，但不要把焦点抢回触发按钮
    closeMenu(false);
  }
}
/** 点空白处关闭（capture 阶段：先于按钮自己的 click，避免「点按钮 = 开 → 又被这里关」） */
function onDocPointerDown(e: Event): void {
  const t = e.target as Node | null;
  if (t && (menuEl.value?.contains(t) || menuTrigger()?.contains(t))) return;
  closeMenu(false);
}
watch(menuKind, (v) => {
  if (v) document.addEventListener('pointerdown', onDocPointerDown, true);
  else document.removeEventListener('pointerdown', onDocPointerDown, true);
});
onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocPointerDown, true));

function cycleNavMode() {
  const idx = NAV_MODES.indexOf(navMode.value);
  navMode.value = NAV_MODES[(idx + 1) % NAV_MODES.length] ?? 'wide';
  closeMenu(false);
}
function pickNavMode(m: NavMode) {
  navMode.value = m;
  closeMenu(true);
}
/** 服务菜单两项：仍走 `onServiceCommand`（两件事各有二次确认，见那里的注释） */
function pickService(cmd: 'restart' | 'stop') {
  closeMenu(true);
  onServiceCommand(cmd);
}

/** `icon` 是 `components/NavIcon.vue` 里的图标名（统一线性 SVG），不再是字符 */
type NavItem = { path: string; label: string; shortLabel: string; icon: string };
const groups: Array<{ title: string; items: NavItem[] }> = [
  {
    title: '',
    items: [
      { path: '/', label: '首页', shortLabel: '首页', icon: 'home' },
      { path: '/search', label: '跨源搜索', shortLabel: '搜索', icon: 'search' },
    ],
  },
  {
    title: '我的库',
    items: [
      { path: '/shelf', label: '书架', shortLabel: '书架', icon: 'shelf' },
      // `#207` 整本下载任务中心（入口在书架/阅读器，这一页看进度与控制任务）
      { path: '/downloads', label: '下载管理', shortLabel: '下载', icon: 'download' },
      { path: '/video', label: '影视', shortLabel: '影视', icon: 'video' },
    ],
  },
  {
    title: '全源发现',
    items: [
      { path: '/discovery/books', label: '书院 · 书源', shortLabel: '书院', icon: 'book-open' },
      { path: '/discovery/video', label: '影院 · 影视源', shortLabel: '影院', icon: 'clapper' },
      { path: '/discovery/rss', label: 'RSS 订阅', shortLabel: 'RSS', icon: 'rss' },
      // `#914` 直播 / IPTV：数据来自 TVBox 配置的 `lives` 段
      { path: '/live', label: '直播', shortLabel: '直播', icon: 'live' },
    ],
  },
  {
    title: '工具',
    items: [
      { path: '/workshop', label: '规则工坊', shortLabel: '规则', icon: 'wrench' },
      { path: '/source-mgr', label: '源管理', shortLabel: '源管', icon: 'server' },
      { path: '/stats', label: '阅读统计', shortLabel: '统计', icon: 'chart' },
      { path: '/settings', label: '设置', shortLabel: '设置', icon: 'gear' },
    ],
  },
];
const flat = groups.flatMap((g) => g.items);
const currentTitle = computed(() => flat.find((i) => i.path === route.path)?.label ?? '悦读 YueDu');

/** R37 / B8-1：整屏浮层（阅读器 / 播放器）打开时把背景从交互与无障碍树里摘掉。用原生 `inert`，
 *  **不是**半透明遮罩 —— 遮罩只「视觉挡住」，读屏与 Tab 照样能到背后的书架卡片。 */
const covered = computed(() => r.open || player.open);
/** skip link 的落点：把焦点交给主内容（`<main>` 带 tabindex="-1"，不进 Tab 序） */
function toMain(): void {
  document.querySelector<HTMLElement>('.omni-content')?.focus();
}

/* ---- 数据徽标（顶栏）：形态 · 端口 · 目录尾名 ----
 * 为什么常驻：同一台机器上可能存在「桌面端 / 独立 Web+server」两套服务，
 * 只有把当前页面连的**是哪一套、读哪个目录**摆在明面上，用户才不会看错库/改错源。
 * 悬停给完整路径与 instanceId 用于核对；两端 dataDir 相同则转红（不是真隔离）。
 */
const identity = ref<SystemIdentity | null>(null);
const idDirTail = computed(() => {
  const d = identity.value?.dataDir ?? '';
  if (!d) return '';
  const parts = d.replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] ?? d;
});
const idModeLabel = computed(() => (identity.value?.mode === 'desktop' ? '桌面' : '独立'));
const normDir = (s: string) => s.replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase();
const sameDirAsPeer = computed(() => {
  const own = identity.value?.dataDir;
  const peer = identity.value?.peer?.dataDir;
  return !!own && !!peer && normDir(own) === normDir(peer);
});
const identityTip = computed(() => {
  const v = identity.value;
  if (!v) return '尚未读到服务身份（服务可能已停止）';
  const lines = [
    `形态：${v.mode === 'desktop' ? '桌面端托管' : '独立 Web+server'}（PID ${v.pid}）`,
    `端口：${v.port}`,
    `数据目录：${v.dataDir}`,
    `源库：${v.sourceDb}`,
    `实例：${v.instanceId} · 启动于 ${v.startedAt}`,
  ];
  if (v.peer) lines.push(`另一端口 ${v.peer.port}：${v.peer.dataDir}`);
  if (sameDirAsPeer.value) lines.push('⚠ 两端共用同一数据目录，并非独立');
  return lines.join('\n');
});
function refreshIdentity() {
  getSystemIdentity()
    .then((v) => { identity.value = v; })
    .catch(() => { /* 老服务没有该端点 ⇒ 保持上一次的值，徽标显示 — */ });
}

/* ---- 全局搜索（顶栏） ---- */
const keyword = ref((route.query.q as string) || '');
function goSearch() {
  void router.push({ path: '/search', query: keyword.value ? { q: keyword.value } : {} });
}

/* ---- 服务心跳（底部） ----
 * 2026-09-29（`#143`）：**删掉了这里原本自己那套 `ping` + 15s 定时器** ——
 * 「服务端可达吗」与 stores/sync.ts 维护的是**同一个语义**，两份必然会漂移
 * （用户会看到侧栏写「服务在线」而同步提示写「离线」）。现在只读 sync 的状态。
 */
/* ---- `#225` 重启服务（侧栏底部） ----
 * 为什么要有：本仓**没有热更新** —— 改完前端要 rebuild、改完服务端要重打 bundle，
 * 都得重启才生效。让用户回到桌面关掉 cmd 窗口再双击 start-server.bat 是纯体力活。
 */
const restarting = ref(false);
async function doRestart(): Promise<void> {
  if (restarting.value) return;
  const ok = window.confirm(
    '重启服务？\r\n\r\n'
    + '· 服务会中断几秒，这期间界面不可用；\r\n'
    + '· 正在跑的下载 / 同步会中断（任务已落盘，重启后可继续）。\r\n\r\n'
    + '确定要重启吗？',
  );
  if (!ok) return;
  restarting.value = true;
  try {
    // ⚠️ 用绝对路径：本文件被多处复用，相对 base 不一定一致
    const r = await fetch('/api/system/restart', { method: 'POST' })
      .then((x) => x.json() as Promise<{ ok?: boolean; message?: string } | null>)
      .catch(() => null);
    if (!r?.ok) {
      window.alert(`重启失败：${r?.message ?? '服务没有响应'}`);
      return;
    }
    // 等服务重新起来再刷新（最多 30s）—— 直接刷新会撞上「服务还没起来」的空白页
    for (let i = 0; i < 60; i += 1) {
      await new Promise((res) => setTimeout(res, 500));
      if (await sync.ping()) { window.location.reload(); return; }
    }
    window.alert('服务没有在 30 秒内回来 —— 请在托盘菜单点「重启服务」，或重新打开悦读客户端。');
  } finally {
    restarting.value = false;
  }
}

/**
 * `#242` **停止服务** —— 「重启」的孪生按钮。
 *
 * ## 为什么必须有
 * `#225` 的重启端点用 `detached: true` 拉起新进程（否则它随父进程一起没），
 * 代价是**新进程没有控制台窗口** ⇒ 用户「关掉 cmd 窗口」这个动作**杀不掉它**
 * （2026-10-03 实测：占用 3000 的 PID 23304 的父进程 12816 已 GONE，标准孤儿）。
 * 于是用户重开 bat 被挡、页面又还在线 ⇒ 只能去任务管理器手工找。
 * 这个按钮把「停掉它」变成界面上的一下。
 *
 * 它是**真的要停**，不是「恢复原状」—— 点了之后网页会失去后端，
 * 所以必须二次确认，且按钮与「重启」分开（别误点）。
 */
const stopping = ref(false);
async function doStop(): Promise<void> {
  if (stopping.value) return;
  const ok = window.confirm(
    '停止服务？\r\n\r\n'
    + '· 后端会真的退出，网页将无法继续使用（本地缓存的已下载内容仍可读）；\r\n'
    + '· 想再起来：托盘菜单「重启服务」，或重新打开 YueDu.exe。\r\n\r\n'
    + '确定要停止吗？',
  );
  if (!ok) return;
  stopping.value = true;
  try {
    const r = await fetch('/api/system/shutdown', { method: 'POST' })
      .then((x) => x.json() as Promise<{ ok?: boolean; mode?: string; message?: string } | null>)
      .catch(() => null);
    if (!r) {
      window.alert('停止失败：服务没有响应。');
      return;
    }
    if (!r.ok) {
      window.alert(r.message ?? '停止失败。');
      return;
    }
    // 服务已收到退出指令：给个明确落点，别让用户对着「仍在线」的界面怀疑人生
    window.alert('服务已停止。\n\n要再启动：托盘菜单「重启服务」，或重新打开 YueDu.exe。');
    sync.online = false;
  } finally {
    stopping.value = false;
  }
}

/**
 * `#243` 【服务】下拉的命令分发。
 *
 * 刻意**不复用** `doRestart`/`doStop` 里的确认弹窗时序：两者都自带二次确认
 * （重启影响进行中的下载/同步、停止会让网页失去后端）⇒ 菜单项点了仍要确认，
 * 否则「点一下就重启」是危险动作。
 */
function onServiceCommand(cmd: string): void {
  if (cmd === 'restart') void doRestart();
  else if (cmd === 'stop') void doStop();
}

/** 按钮上的文字/提示随状态走（宽导航才显示文字，窄导航只有图标 + tooltip） */
const serviceLabel = computed(() => {
  if (restarting.value) return '重启中…';
  if (stopping.value) return '停止中…';
  return '服务';
});
const serviceTip = computed(() => {
  if (restarting.value) return '正在重启服务…';
  if (stopping.value) return '正在停止服务…';
  return '服务：重启（改了前端/服务端后用它生效）· 停止（真退出；再启动用托盘「重启服务」或重新打开客户端）';
});

onMounted(() => {
  /**
   * R104（D-16）：外壳只需要「N 源」这个数字 ⇒ 拉**轻量投影**，不再在 `mount` 时拉全量。
   * 源库 1000+ 时全量实测 1,645,291 B（gzip 524 kB），其中 `loginUrl` 一项占 54%；
   * 投影是 ~330 kB（gzip ~35 kB）。源管理页/发现页/工坊进入时仍各自 `loadMeta(true)`。
   */
  void st.loadSummary();
  refreshIdentity();
  // `#1067` 接回上一条体检任务（切页面回来 / 刷新后都接着显示，不要求用户再点一次「体检」）
  void useHealthStore().resume();
});
watch(() => route.query.q, (q) => {
  if (route.path === '/search' && typeof q === 'string') keyword.value = q;
});
watch(navMode, (v) => localStorage.setItem(NAV_STORE_KEY, v), { immediate: true });
</script>

<template>
  <el-container class="omni-root">
    <!-- R57 / B9：懒加载路由的真实等待细条（延迟 160ms 才出现，见 src/route-progress.ts） -->
    <RouteProgress />
    <!-- R37 / B8-1：skip link —— Tab 第一个可聚焦元素，回车把焦点交给 <main>（见 style 块） -->
    <a class="skip-link" href="#main" @click.prevent="toMain()">跳到主内容</a>
    <!-- 左侧导航 -->
    <el-aside :width="navWidth" :class="['omni-nav', 'nav-' + navMode]" :inert="covered || null">
      <!-- 品牌（YueDu 保留） -->
      <div class="brand" :class="['brand-' + navMode]" @click="router.push('/')">
        <BrandMark :size="34" />
        <div v-if="navMode === 'wide'" class="brand-text">
          <div class="name">悦读 YueDu</div>
          <div class="sub">插件式解析引擎聚合</div>
        </div>
        <div v-else-if="navMode === 'narrow'" class="brand-text narrow">
          <div class="name">悦读</div>
        </div>
      </div>

      <!-- 激活项文字用品牌色：激活项底是 brand-soft（柔色），白字在亮底主题下看不清 -->
      <!-- R37 / B8-1：13 项改成**真实 <a>**（原 `el-menu-item` 是 `<li tabindex="-1">`，Tab 到不了）；
           `aria-current` 由 route 派生 ⇒ 恰一个；分组标题是纯文本 div（不进 Tab 序） -->
      <nav class="nav-menu" :class="'nav-' + navMode" aria-label="主导航">
        <template v-for="g in groups" :key="g.title || 'default'">
          <div v-if="g.title && navMode === 'wide'" class="menu-group">{{ g.title }}</div>
          <!--
            R106：头像态的悬浮名从 el-tooltip 换成**纯 CSS 气泡**（`.menu-item[data-label]::after`）。

            为什么现在能换：R100 判「tooltip 不退场」的理由是「单独摘只省 71 B」—— 那是因为
            el-dropdown 自己 import 了 `ElTooltip`，它无论如何都在包里。R106 把 dropdown 家族摘掉后，
            tooltip 就变成它**自己**的依赖链（popper + @floating-ui/dom + scrollbar）的唯一使用者，
            代价从 71 B 变成整条链，于是换掉它才划算。
            观感不倒退：气泡由本站样式画（暗色主题同一套 `--*` 变量）、hover 与 `focus-visible` 都出，
            比系统 `title` 快（`title` 有约 1s 延迟且不受主题控制）。图标态的可访问名仍由 `aria-label` 提供。
          -->
          <a
            v-for="item in g.items" :key="item.path"
            class="menu-item" :href="'#' + item.path"
            :aria-label="navMode === 'icon' ? item.label : undefined"
            :data-label="navMode === 'icon' ? item.label : undefined"
            :aria-current="route.path === item.path ? 'page' : undefined"
          >
            <span class="mi-icon"><NavIcon :name="item.icon" /></span>
            <span v-if="navMode !== 'icon'" :class="['nav-label', navMode === 'narrow' ? 'narrow' : '']">{{ navMode === 'narrow' ? item.shortLabel : item.label }}</span>
          </a>
        </template>
      </nav>

      <!-- 底部：服务状态 + 待同步（YueDu 保留；`#143` 加了同步指示） -->
      <div v-if="navMode !== 'hidden'" class="nav-footer" :class="'footer-' + navMode">
        <span
          class="dot"
          :class="!sync.online ? 'bad' : sync.degraded ? 'warn' : 'ok'"
          :title="!sync.online ? '服务离线' : sync.degraded ? '部分资源加载慢/失败' : '服务在线'"
        ></span>
        <span v-if="navMode === 'wide'">{{ !sync.online ? '服务离线' : sync.degraded ? '部分资源加载慢/失败' : '服务在线' }} · {{ st.summaryTotal }} 源</span>
        <span v-else-if="navMode === 'narrow'" class="footer-mini">{{ !sync.online ? '离线' : sync.degraded ? '慢' : '在线' }}</span>
        <!--
          同步指示：**在线且无待同步时不显示**（别占地方）。
          离线时它同时说明「本地照常可用」——否则用户会以为数据丢了。
        -->
        <template v-if="navMode === 'wide' && sync.visible">
          <span class="sync-tag" :class="sync.online ? 'warn' : 'bad'" :title="sync.msg || sync.text">
            {{ sync.online && !sync.degraded ? '⟳' : '⚠' }} {{ sync.text }}
          </span>
          <button class="sync-retry" :disabled="sync.busy" @click="void sync.retry()">
            {{ sync.busy ? '同步中…' : '重试' }}
          </button>
        </template>
        <!--
          `#243` **【服务】按钮**：把「重启」「停止」两枚收拢进一个下拉。

          ## 为什么收拢
          侧栏底部宽度有限（`narrow` 态只有一枚按钮的位置），两枚并排会把切换条挤走；
          而这两件事**同属一类**（都是「动服务进程」），摊平成两枚并列按钮反而弱化了它们的共性。

          ## 图标为什么自己画 SVG 而不用 emoji / 字符
          · `⟳`（U+27F3）在不同字体下粗细/位置差异很大，`⏻` 更是要靠符号字体才好看；
          · 项目已有内联 SVG 先例（`ShelfView.vue` 封面图标、`SourcePinButton.vue` 置顶箭头）；
          · 内联 SVG 可以精确控制 16×16 视框里的线宽与端点，与旁边 `nt-arrow` 同一套观感。
          齿轮是「设置/服务」的通用隐喻；下拉的展开方向在 CSS 里与 `nt-arrow` 对齐。
        -->
        <!--
          ★ `#245` 靠右对齐写在**包裹 div** 上 —— 它才是 `.nav-footer` 的 flex 项
            （`margin-left:auto` 写在里面的 `<button>` 上完全不参与布局）。
          ★ R106：外壳换成原生菜单（`.nav-service-wrap` 现在是 `position: relative` 的普通 div，
            菜单用绝对定位钉在按钮上方；不再有 `.el-dropdown` 这层 flex 项）。
        -->
        <div class="nav-service-wrap">
          <button
            type="button"
            ref="serviceBtn"
            class="nav-restart nav-service" data-service-btn
            :disabled="restarting || stopping"
            :title="serviceTip"
            aria-haspopup="menu"
            :aria-expanded="menuKind === 'service' ? 'true' : 'false'"
            @click.stop="toggleMenu('service')"
            @keydown.down.prevent="openMenu('service')"
            @keydown.up.prevent="openMenu('service')"
          >
            <!-- 齿轮（内联 SVG）：中心圆 + 8 个齿 -->
            <svg class="nr-icon ns-gear" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <circle cx="8" cy="8" r="2.4" fill="none" stroke="currentColor" stroke-width="1.5" />
              <path
                d="M8 1.4v1.9M8 12.7v1.9M14.6 8h-1.9M3.3 8H1.4M12.7 3.3l-1.3 1.3M4.6 11.4l-1.3 1.3M12.7 12.7l-1.3-1.3M4.6 4.6L3.3 3.3"
                fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"
              />
            </svg>
            <span v-if="navMode === 'wide'" class="nr-text">{{ serviceLabel }}</span>
          </button>
          <transition name="fade">
            <ul
              v-if="menuKind === 'service'"
              ref="menuEl"
              class="nav-pop-menu service-menu"
              role="menu"
              aria-label="服务"
              @keydown="onMenuKeydown"
              @mouseleave="closeMenu(false)"
            >
              <li role="none">
                <button
                  type="button" role="menuitem" tabindex="-1" class="npm-item"
                  :disabled="restarting || stopping"
                  @click="pickService('restart')"
                >
                  <span class="ns-item">
                    <svg class="ns-ic" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
                      <path
                        d="M13 8a5 5 0 1 1-1.6-3.7M13 2.2V5h-2.8"
                        fill="none" stroke="currentColor" stroke-width="1.5"
                        stroke-linecap="round" stroke-linejoin="round"
                      />
                    </svg>
                    <span>{{ restarting ? '重启中…' : '重启服务' }}</span>
                  </span>
                </button>
              </li>
              <li role="none">
                <button
                  type="button" role="menuitem" tabindex="-1" class="npm-item"
                  :disabled="restarting || stopping"
                  @click="pickService('stop')"
                >
                  <span class="ns-item">
                    <svg class="ns-ic" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
                      <path d="M8 1.8v6.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
                      <circle cx="8" cy="8" r="4.6" fill="none" stroke="currentColor" stroke-width="1.5" />
                      <path d="M4.6 4.6l6.8 6.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
                    </svg>
                    <span>{{ stopping ? '停止中…' : '停止服务' }}</span>
                  </span>
                </button>
              </li>
            </ul>
          </transition>
        </div>
      </div>

      <!-- 切换条（OmniFlow）：左键循环下一态（行为不变）、右键/ArrowDown 打开选态菜单 -->
      <div class="nav-toggle-wrap">
        <button
          type="button"
          ref="navStrip"
          class="nav-toggle-strip"
          :title="'点击切换导航（下一态：' + nextLabel + ' / 右键菜单选态）'"
          aria-haspopup="menu"
          :aria-expanded="menuKind === 'nav' ? 'true' : 'false'"
          aria-label="切换导航栏形态"
          @click.stop.prevent="cycleNavMode"
          @contextmenu.prevent.stop="toggleMenu('nav')"
          @keydown.down.prevent="openMenu('nav')"
        >
          <span class="nt-arrow"><span class="a-before"></span></span>
        </button>
        <transition name="fade">
          <ul
            v-if="menuKind === 'nav'"
            ref="menuEl"
            class="nav-pop-menu nav-ctx-menu"
            role="menu"
            aria-label="导航栏形态"
            @keydown="onMenuKeydown"
            @mouseleave="closeMenu(false)"
          >
            <li v-for="m in NAV_MODES" :key="m" role="none">
              <button
                type="button" role="menuitem" tabindex="-1" class="npm-item"
                :class="{ 'is-active': navMode === m }"
                @click="pickNavMode(m)"
              >
                <span>{{ navMode === m ? '● ' : '○ ' }}{{ NAV_MODE_LABEL[m] }}</span>
                <span class="npm-hint">{{ NAV_WIDTHS[m] }}</span>
              </button>
            </li>
          </ul>
        </transition>
      </div>
    </el-aside>

    <!-- hidden 态：左边缘展开条 -->
    <div v-if="navMode === 'hidden'" class="hidden-toggle-wrap">
      <button
        type="button"
        ref="hiddenStrip"
        class="nav-toggle-strip strip-hidden"
        title="展开导航栏（右键选态）"
        aria-haspopup="menu"
        :aria-expanded="menuKind === 'nav-hidden' ? 'true' : 'false'"
        aria-label="展开导航栏"
        @contextmenu.prevent.stop="toggleMenu('nav-hidden')"
        @click.stop.prevent="cycleNavMode"
        @keydown.down.prevent="openMenu('nav-hidden')"
      >
        <span class="nt-arrow"><span class="a-before"></span></span>
      </button>
    </div>
    <transition name="fade">
      <ul
        v-if="navMode === 'hidden' && menuKind === 'nav-hidden'"
        ref="menuEl"
        class="nav-pop-menu hidden-ctx-menu"
        role="menu"
        aria-label="导航栏形态"
        @keydown="onMenuKeydown"
        @mouseleave="closeMenu(false)"
      >
        <li v-for="m in NAV_MODES" :key="m" role="none">
          <button
            type="button" role="menuitem" tabindex="-1" class="npm-item"
            :class="{ 'is-active': navMode === m }"
            @click="pickNavMode(m)"
          >
            <span>{{ navMode === m ? '● ' : '○ ' }}{{ NAV_MODE_LABEL[m] }}</span>
            <span class="npm-hint">{{ NAV_WIDTHS[m] }}</span>
          </button>
        </li>
      </ul>
    </transition>

    <!-- 主区 -->
    <el-container class="omni-main" :inert="covered || null">
      <el-header class="omni-header" :class="{ 'desktop-chrome': isDesktop() }" height="52px">
        <div class="crumb">
          <el-icon><Location /></el-icon>
          <span class="crumb-text">{{ currentTitle }}</span>
        </div>
        <el-input
          v-model="keyword"
          placeholder="跨源搜索书籍 / 影视… (Enter)"
          clearable
          class="global-search"
          @keyup.enter="goSearch"
        >
          <template #prefix><el-icon><Search /></el-icon></template>
        </el-input>
        <!-- 数据徽标：形态 · 端口 · 目录尾名（悬停看完整路径/源库/instanceId） -->
        <div
          class="data-badge"
          :class="{ danger: sameDirAsPeer }"
          :title="identityTip"
          data-identity-badge
        >
          <span class="db-mode">{{ identity ? idModeLabel : '—' }}</span>
          <span class="db-sep">·</span>
          <span class="db-port">{{ identity?.port ?? '—' }}</span>
          <span class="db-sep">·</span>
          <span class="db-dir">{{ idDirTail || '—' }}</span>
          <span v-if="sameDirAsPeer" class="db-warn">同目录</span>
        </div>
      </el-header>
      <!-- R37 / B8-1：`tabindex="-1"` 只为让 skip link 能把焦点放到主内容（不进 Tab 序） -->
      <el-main class="omni-content" tabindex="-1">
        <router-view />
      </el-main>
    </el-container>

    <!-- 全局浮层：阅读链（R33 起异步 chunk，见上方「阅读浮层懒加载」；
         chunk 未就绪时给可读反馈，与播放器同一份提示形态） -->
    <div v-if="r.open && readerChunk !== 'ready'" class="player-boot" aria-live="polite">
      <template v-if="readerChunk === 'error'">阅读器组件加载失败，请刷新页面后重试</template>
      <template v-else>阅读器加载中…<span v-if="readerSlow">（首次打开需下载阅读组件）</span></template>
    </div>
    <!-- R33：`readerEverOpened` 一旦为 true 就不再卸载（见上方「阅读浮层懒加载」三条） -->
    <ReaderOverlay v-if="r.open || readerEverOpened" />
    <!-- R59（B9）：任务中心（右下角胶囊 → 面板；体检/下载/书架更新都在这里可见） -->
    <TaskCenter />
    <!-- 全局浮层：影视链（详情 → 播放；原为整页路由，见 components/VDetailOverlay.vue） -->
    <VDetailOverlay />
    <!-- `#392` 唤起导入宿主（`#343`）：**常驻且不受任何浮层门控** ——
         原先它住在 `ReaderOverlay` 里，而那边根节点是 `v-if="r.open"` ⇒
         在登录界面/发现页的内置浏览器里点「导入书源」什么都不会发生。 -->
    <SchemeImportHost />
    <!-- R24：播放器 chunk 未就绪时的可读反馈 —— 纯转圈态 ≤200ms，之后补一句说明；
         加载失败给可读错误（不许「点了没反应」）。就绪后这一块立刻消失。 -->
    <div v-if="player.open && playerChunk !== 'ready'" class="player-boot" aria-live="polite">
      <template v-if="playerChunk === 'error'">播放器组件加载失败，请刷新页面后重试</template>
      <template v-else>播放器加载中…<span v-if="playerSlow">（首次打开需下载播放组件）</span></template>
    </div>
    <!-- R24：`everOpened` 一旦为 true 就不再卸载（见上方「三条必须同时成立」的注释） -->
    <PlayerOverlay v-if="player.open || everOpened" />
    <!-- `#1067` 体检进度/结果：居中底部常显，切页面不中断（任务在 store，服务端在子进程） -->
    <HealthHud />
    <!-- 全局浮窗：音频播放（跨路由常驻，见 stores/audio.ts；R33-B 起异步 chunk） -->
    <AudioPlayer v-if="audio.book || audioEverOpened" />
  </el-container>
</template>

<style scoped>
/* R37 / B8-1 跳过链接：平时整体挪出视口（不占布局 ⇒ 视觉基线零影响），键盘聚焦时才落下 */
.skip-link {
  position: fixed; top: 8px; left: 8px; z-index: 20000; padding: 8px 14px; border-radius: 8px;
  background: var(--bg-2, #171b25); color: var(--text-0, #e8ecf1); border: 1px solid var(--acc-dim, #4d5cd6);
  font-size: 13px; text-decoration: none; transform: translateY(-200%); transition: transform var(--dur-1) ease;
}
.skip-link:focus { transform: none; }
/* R24：浮层 chunk 未就绪时的提示（R33 起播放器与阅读器共用；轻量，不依赖 element-plus 的 MessageBox） */
.player-boot {
  position: fixed;
  left: 50%;
  bottom: 56px;
  transform: translateX(-50%);
  z-index: 3000;
  padding: 10px 16px;
  border-radius: 10px;
  font-size: 13px;
  color: var(--ui-text, #e6e6e6);
  background: var(--ui-panel-bg, rgba(24, 24, 28, 0.92));
  border: 1px solid var(--border, rgba(255, 255, 255, 0.12));
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
}
.omni-root { height: 100%; background: var(--ui-page-bg); } /* `#163`：有壁纸时透明，壁纸才看得见 */
.omni-nav {
  position: relative;
  background: var(--nav-bg); /* `#163`：bottomBackground；沉浸模式下 transparent */
  border-right: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  min-width: 0;
  transition: width var(--dur-2) ease;
}
.omni-nav.nav-hidden { display: none !important; }

.brand { padding: 16px 14px 10px; display: flex; align-items: center; gap: 10px; cursor: pointer; overflow: hidden; }
.brand-narrow { flex-direction: column; padding: 14px 4px 8px; }
.brand-icon { justify-content: center; padding: 12px 0 8px; }
.brand-text { line-height: 1.2; overflow: hidden; white-space: nowrap; }
.brand-text .name { font-weight: 700; font-size: 15px; }
.brand-text .sub { color: var(--muted); font-size: 11px; margin-top: 3px; }
.brand-text.narrow { text-align: center; }
.brand-text.narrow .name { font-size: 12px; }

.nav-menu { padding: 6px 8px; overflow-x: hidden; overflow-y: auto; flex: 1; }
.menu-group { padding: 12px 16px 4px 10px; color: var(--muted); font-size: 11px; letter-spacing: 1.4px; }
/* R37 / B8-1：这里是原 `:deep(.el-menu-item)` 的 1:1 复刻（高度/圆角/内距/字号/悬停/激活底色），
   只把宿主从 el-plus 的 <li> 换成真实 <a>。改数值请先跑视觉基线 --compare。 */
.menu-item {
  display: flex; align-items: center; box-sizing: border-box; height: 40px; line-height: 40px; padding: 0 10px;
  margin-bottom: 2px; border-radius: 8px; color: var(--text-1); font-size: 15px; text-decoration: none;
  cursor: pointer; white-space: nowrap; transition: background-color var(--dur-3), color var(--dur-3);
}
.menu-item:hover { background: var(--bg-3); }
.menu-item[aria-current='page'] { background: var(--brand-soft); color: var(--brand); }
.mi-icon { display: inline-flex; align-items: center; justify-content: center; width: 20px; flex-shrink: 0; }
/* 图标是统一线性 SVG（NavIcon.vue）：18px 常规，仅图标态放到 20px；颜色走 currentColor 跟随激活色 */
.mi-icon :deep(.nav-icon) { width: 18px; height: 18px; display: block; }
.nav-menu.nav-icon :deep(.mi-icon .nav-icon) { width: 20px; height: 20px; }
.nav-menu.nav-narrow :deep(.mi-icon .nav-icon) { width: 17px; height: 17px; }
.nav-label { color: var(--text-1); }
.menu-item[aria-current='page'] .nav-label { color: var(--brand); }
.nav-menu.nav-icon .menu-item { justify-content: center; padding: 0; height: 44px; }
.nav-menu.nav-narrow .menu-item { flex-direction: column; justify-content: center; height: 56px; line-height: normal; gap: 2px; }
/* R17 P1-3：窄态（88px）标签必须**单行**。原来 10px + `white-space: normal` 会把「书架」拆成
   「书 / 架」逐字竖排，与「仅图标」态几乎无法区分；模板已优先用 `shortLabel`（2 字简称），
   这里把字号提到 12px、禁止换行、超长省略 —— 「书院」不会被裁成「书」。 */
.nav-label.narrow {
  font-size: 12px; text-align: center; line-height: 1.15;
  max-width: 60px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}

/* R106：仅图标态的悬浮名 —— 纯 CSS 气泡（原来由 el-tooltip 提供）。
 * 只在这一态生效：wide/narrow 有可见文字，再弹一个同名气泡纯属噪音。
 * `pointer-events: none` ⇒ 气泡不会自己吃 hover，不会抖。 */
.nav-menu.nav-icon .menu-item[data-label] { position: relative; }
.nav-menu.nav-icon .menu-item[data-label]:hover::after,
.nav-menu.nav-icon .menu-item[data-label]:focus-visible::after {
  content: attr(data-label);
  position: absolute; left: calc(100% + 10px); top: 50%; transform: translateY(-50%);
  z-index: 40; pointer-events: none; white-space: nowrap;
  padding: 4px 9px; border-radius: 6px;
  background: var(--bg-2); color: var(--text-0);
  border: 1px solid var(--border-strong); box-shadow: 0 6px 18px rgba(0, 0, 0, 0.4);
  font-size: 12px;
}

.nav-footer {
  display: flex; align-items: center; gap: 6px;
  /* 加了同步指示后一行放不下（240px 宽）⇒ 允许换行；不加就会把「重试」按钮挤没 */
  flex-wrap: wrap; row-gap: 4px;
  padding: 10px 14px; border-top: 1px solid var(--border);
  color: var(--muted); font-size: 11px;
  white-space: nowrap; overflow: hidden;
}
.footer-icon, .footer-narrow { justify-content: center; }
.footer-mini { font-size: 10.5px; }
.dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
.dot.ok { background: var(--green); animation: pulse 2.4s infinite; }
.dot.warn { background: var(--yellow, #ffb020); }
.dot.bad { background: var(--red); }

/* 同步指示（`#143`）：离线 / 有 N 项待同步。横幅窄，所以让它自己截断 + 换行放下重试按钮 */
.sync-tag {
  flex: 1 1 auto; min-width: 0;
  overflow: hidden; text-overflow: ellipsis;
  padding: 1px 6px; border-radius: 6px; font-size: 10.5px;
}
.sync-tag.warn { background: rgba(255, 176, 32, 0.16); color: var(--yellow, #ffb020); }
.sync-tag.bad { background: rgba(255, 84, 112, 0.16); color: var(--red); }
.sync-retry {
  flex-shrink: 0;
  padding: 1px 7px; border-radius: 6px; cursor: pointer;
  font-size: 10.5px; font-family: var(--font);
  background: var(--bg-3); color: var(--text-1); border: 1px solid var(--border-strong);
}
.sync-retry:hover:not(:disabled) { background: var(--brand-soft); color: var(--brand); }
.sync-retry:disabled { opacity: 0.6; cursor: default; }

/* `#225` 重启按钮：与「重试」同款尺寸，靠右、不抢同步指示的位置 */
.nav-restart {
  flex-shrink: 0;
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 7px; border-radius: 6px; cursor: pointer;
  font-size: 10.5px; font-family: var(--font);
  background: var(--bg-3); color: var(--text-1); border: 1px solid var(--border-strong);
}
.nav-restart:hover:not(:disabled) { background: var(--brand-soft); color: var(--brand); }
.nav-restart:disabled { opacity: 0.6; cursor: default; }
.nr-icon { display: inline-block; font-size: 11px; line-height: 1; }
.nr-icon.spin { animation: nr-spin 0.9s linear infinite; }
@keyframes nr-spin { to { transform: rotate(360deg); } }

/* `#243` 【服务】按钮：内联 SVG 齿轮。
 * `.nav-restart` 提供尺寸/配色/边框，这儿只补「图标与文字要对齐」——
 * SVG 是 inline 元素，默认会留基线下的空隙 ⇒ 用 `vertical-align` + `display:block` 消掉。 */
.nav-service { gap: 5px; }
/* ★ `#245` 靠右对齐写在**包裹 div** 上 —— 它才是 `.nav-footer` 的 flex 项。
 *  R106：这层 div 现在是菜单的定位上下文（`position: relative`），不再是 `.el-dropdown`。 */
.nav-service-wrap { margin-left: auto; display: inline-flex; line-height: 0; position: relative; }
.ns-gear { display: block; flex: none; }
/* 齿轮的齿要能「转」才表示正在重启 —— 复用 `#225` 的 nr-spin，不另写一条 */
.nav-service:disabled .ns-gear { animation: nr-spin 0.9s linear infinite; }
/* 菜单项：图标 + 文字。 */
.ns-item { display: inline-flex; align-items: center; gap: 7px; }
.ns-ic { display: block; flex: none; opacity: 0.75; }

/* R106：自绘弹出菜单（替代 el-dropdown 的弹层）—— 三处共用一套外观与键盘。
 * 不用 popper / floating-ui：内容固定 2–4 项、不跟滚动、不做边界翻转，
 * 所以只要绝对定位在触发元素旁边即可（这也是省掉 34 kB 依赖链的前提）。 */
.nav-pop-menu {
  position: absolute;
  z-index: 10001;
  list-style: none; margin: 0; padding: 6px 0; min-width: 168px;
  background: var(--bg-2); border: 1px solid var(--border-strong); border-radius: 8px;
  box-shadow: 0 8px 30px rgba(0, 0, 0, 0.45);
}
.npm-item {
  display: flex; align-items: center; justify-content: space-between; gap: 14px;
  width: 100%; padding: 7px 12px; border: 0; background: none;
  color: var(--text-1); font-family: var(--font); font-size: 13px; text-align: left; cursor: pointer;
}
.npm-item:hover:not(:disabled), .npm-item:focus-visible { background: var(--brand-soft); color: var(--brand); outline: none; }
.npm-item.is-active { background: var(--brand-soft); color: var(--brand); }
.npm-item:disabled { opacity: 0.55; cursor: default; }
.npm-hint { color: var(--faint); font-size: 11.5px; }
/* 服务菜单：钉在齿轮上方（`.nav-footer` 在侧栏底部） */
.service-menu { bottom: calc(100% + 8px); right: 0; }
/* 侧栏切换条：菜单在条的左侧，垂直居中 */
.nav-ctx-menu { right: calc(100% + 10px); top: 50%; transform: translateY(-50%); }

/* 切换条（OmniFlow 胶囊） */
.nav-toggle-wrap { position: absolute; top: 50%; right: 2px; transform: translateY(-50%); z-index: 10; }
.nav-toggle-strip {
  width: 18px; min-height: 56px;
  border: 1px solid var(--border-strong); border-radius: 10px;
  background: linear-gradient(180deg, var(--bg-3), var(--bg-2));
  cursor: pointer; color: var(--text-1);
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  padding: 4px 0; transition: background var(--dur-2) ease, color var(--dur-2) ease, border-color var(--dur-2) ease;
  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.25);
}
.nav-toggle-strip:hover {
  background: linear-gradient(180deg, rgba(79, 140, 255, 0.25), rgba(160, 112, 255, 0.2));
  color: var(--brand); border-color: var(--acc-dim); /* 同上：悬停底是 25% 品牌柔色，不是实色 */
}
.nt-arrow { position: relative; width: 16px; height: 14px; display: block; }
.nt-arrow .a-before {
  position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%);
  width: 0; height: 0; border: 6px solid transparent;
  border-right-color: currentColor; border-left-width: 0;
}
.hidden-toggle-wrap { position: fixed; top: 0; left: 0; width: 8px; height: 100vh; z-index: 9999; }
.strip-hidden { width: 100%; height: 100%; border: 0; border-right: 1px solid var(--border-strong); background: linear-gradient(180deg, var(--bg-3), var(--bg-2)); color: var(--text-0); cursor: pointer; position: relative; }
.strip-hidden .nt-arrow .a-before { border-right-color: transparent; border-left-color: currentColor; }
/* R106：隐藏态左缘条是 `position: fixed`，菜单跟着它固定在左缘（其余外观同 `.nav-pop-menu`） */
.hidden-ctx-menu {
  position: fixed; left: 14px; top: 50%; transform: translateY(-50%); z-index: 10002;
}
.hidden-ctx-menu li { padding: 0; }
.hidden-ctx-menu .npm-item { padding: 7px 12px; }
.fade-enter-active, .fade-leave-active { transition: opacity var(--dur-1) ease; }
.fade-enter-from, .fade-leave-to { opacity: 0; }

/* 主区 */
.omni-main { display: flex; flex-direction: column; min-width: 0; }
.omni-header {
  background: var(--nav-bg); /* `#163`：同侧栏，取 bottomBackground */
  border-bottom: 1px solid var(--border);
  display: flex; align-items: center; gap: 18px;
  padding: 0 20px;
}
/* 桌面端主窗用 `titleBarStyle:'hidden'`：正常窗保留原生控件，顶栏给右上角控件留出 140px，
   空白区域作为窗口拖动区（输入框/按钮必须 no-drag，否则点不动）。 */
.omni-header.desktop-chrome {
  -webkit-app-region: drag;
  padding-right: 140px;
}
.omni-header.desktop-chrome .global-search {
  -webkit-app-region: no-drag;
}
.crumb { display: flex; align-items: center; gap: 8px; color: var(--text-1); min-width: 140px; }
.crumb-text { font-weight: 600; color: var(--text-0); }
/* 顶栏右侧动作（新建源 / 设置）已移除：搜索框保持原来的 640px 上限，
   不随空出来的位置拉长（`flex: 1` 只吃剩余空间，到达上限就停）。 */
.global-search { flex: 1; max-width: 760px; }
/* 顶栏右侧常驻数据徽标：告诉用户「这页连的是哪一套、读哪个目录」 */
.data-badge {
  margin-left: auto;
  display: inline-flex; align-items: center; gap: 5px;
  padding: 3px 10px; border: 1px solid var(--border); border-radius: 999px;
  background: var(--bg-2); color: var(--fg-muted);
  font-size: 12px; line-height: 1.6; white-space: nowrap; cursor: default;
  -webkit-app-region: no-drag;
}
.data-badge .db-port { font-variant-numeric: tabular-nums; }
.data-badge .db-dir { color: var(--text-0); font-weight: 600; }
.data-badge.danger {
  background: var(--state-danger); border-color: var(--state-danger); color: var(--on-brand);
}
.data-badge.danger .db-dir { color: var(--on-brand); }
.data-badge .db-warn { font-weight: 700; }
.omni-content { padding: 20px 24px; background: var(--ui-page-bg); overflow: auto; height: calc(100vh - 52px); }
</style>
