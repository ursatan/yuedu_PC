<script setup lang="ts">
/**
 * `#392` **应用内极简浏览器**（登录页 / 源作者的发布页·更新页 / 任意指定地址）。
 *
 * ## 为什么要有它（用户实测）
 * 「登录界面打开的网页，能否像 RSS 源打开『源仓库』的阅读页一样，可以是源规则生成的，
 *   也可以是指定地址的网页，…具备极简浏览器的功能，可前进，后退，刷新的？
 *   而不是跳转 Chrome？…外部浏览器的话书源更新页面，有书源导入按钮，也无法起作用了。」
 *
 * ## 判据（谁该走这里、谁该走本机真浏览器）
 * 由引擎给出（`UnifiedLoginResult.browserKind`，唯一来源 = core `selector/js.ts` 的 `BrowserOpenKind`）：
 *  · `show`   → **本组件**：`java.startBrowser(url,'密钥'|'更新'|'发布页')` 是 fire-and-forget
 *               「打开给人看」。页面里的 `legado://import/…` 链接要靠宿主接住 ⇒ 只有应用内才点得动。
 *  · `cookie` → **本机真浏览器**（服务端 Chromium + CDP 回传）：脚本在等浏览器里的结果
 *               （`startBrowserAwait` / 登录页）。跨域站点的 Cookie **取不回服务端**，
 *               内置 iframe 做不到 —— 这不是实现取舍，是浏览器安全模型。
 *               ⇒ 本组件保留「本机浏览器 ↗」出口，让这两种需求都能走通。
 *
 * ## 三条渲染路径（`#453` 起按可用性自上而下）
 *  ① **真浏览器 view**（桌面端 Electron ≥30，`window.yuedu.webviewOpen` 可用）：把 `WebContentsView`
 *     挂到本组件的占位元素上 —— 页内跳转/返回走 Chromium **原生**能力，cookie 按 partition 隔离。
 *     这就是「启动页 → 内容页 → 返回 + 各页脚本照常执行」那条诉求的落点。
 *  ② `data:text/html[;base64],…`（源作者内联的整页 HTML）⇒ 我们**自己解码**后交 `buildHtmlDoc`
 *     （无条件注入壳层导航桥 + 存储垫片）再 `srcdoc` 渲染 ⇒ 导入链接可点（见 `utils/data-url.ts`）。
 *  ③ `http(s)://…` ⇒ `src` 直连（cookie/存储按站点原生走，只加 sandbox 去掉 top 导航权）。
 * ②③ 是**回落**：拿不到真 view（web 端 / 老桌面端）时行为与 `#453` 之前**完全一致**。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import { buildHtmlDoc } from '../utils/html-shell';
import { fetchWebDoc, fetchWebSource } from '../utils/web-doc';
// 用户 2026-12-06：**应用内浏览器也接嗅探**（页面里的视频/直播流直接起播放器）
import { collectMediaCandidates, inferPlayFormat } from '@yuedu/core/media-extract';
import { usePlayerStore } from '../stores/player';
import { dataUrlHtml } from '../utils/data-url';
import { dispatchSchemeImport, isSchemeImport } from '../utils/scheme-import';
// `#453` 内嵌真浏览器出口（**不 import Electron API**，能力探测由它负责）
import {
  embeddedAvailable, embeddedAttach, embeddedDetach, embeddedInject, embeddedKeyOf, embeddedNav, embeddedOpen, embeddedStatus,
  onEmbeddedEvent, onInAppOpen, setInAppScope, type WebviewBounds, type WebviewEvent,
} from '../utils/embedded-webview';
// `#568` P3 站点定制：iframe 通路走壳层注入；真 view 通路走 `webviewInject`
import { fetchSiteCustomize, onSiteCustomizeChange } from '../site-customize';
import { hostOfUrl, siteCustomizeHeadHtml, siteCustomizePayload, type SiteCustomize } from '@yuedu/core/site-customize';
import SiteCustomizeDialog from './SiteCustomizeDialog.vue';
import SniffBadge from './SniffBadge.vue';
import { registerInAppBrowserHost } from '../utils/in-app-browser-host';
/** `#583` 面板里的 `qmRun` RPC：脚本求值仍在**引擎侧**（源 jsLib 只有服务端有） */
import { evalSourceUi, runAction } from '../api';

const props = defineProps<{
  /** 初始地址（父组件用 `v-if` 控制挂载 ⇒ 挂载即打开） */
  url?: string;
  /** 标题（显示在工具条左侧） */
  title?: string;
  /** 源身份（`#453`）：真 view 按 `src:<id>` 会话键隔离 ⇒ 与源登录共用一个 partition */
  sourceId?: string;
  /**
   * `#583` **半宽面板**：源脚本 `showBrowser` 弹出的评论/段评面板（Legado 是半屏弹层）。
   * 默认宽度 920px 对这类内容太宽（用户 2026-10-23 复测）⇒ 传 `compact` 收一半。
   */
  compact?: boolean;
}>();

const emit = defineEmits<{ (e: 'close'): void; (e: 'open-external', url: string): void }>();

const stack = ref<string[]>([]);
const idx = ref(-1);
const input = ref('');
const err = ref('');
/** 重建 iframe 用（srcdoc 没有「重新加载」，换 key 是唯一可靠办法） */
const nonce = ref(0);
/** `#444` 本组件的 iframe —— 只认它的报文（`onMessage` 的来源过滤） */
const webFrame = ref<HTMLIFrameElement | null>(null);

/* ---------------- `#453` 真 view 模式 ---------------- */

/** 走真浏览器 view（拿不到就 false ⇒ 回落 iframe 通路） */
const useView = ref(false);
/** 「应用内打开」订阅的退订函数（用户 2026-12-06） */
let offInAppOpen: () => void = () => undefined;

/**
 * 用户 2026-12-06「方案 1」：**网页壳模式（按源开关）**。
 *
 * 为什么需要：跨域 `src` 直连时我们读不到 DOM ⇒ `target="_blank"` 点了没反应；
 * 壳模式（`/api/proxy` 取页 + `buildHtmlDoc`）能注入导航桥 ⇒ 点击可见、可同页跳。
 * 代价：SPA 的运行环境会被削弱，所以**默认关闭、按源手动开**，并对静态页推荐开启。
 */
const shellKey = computed(() => `yuedu-iab-shell:${String(props.sourceId ?? 'anon')}`);
const shellMode = ref(false);
const shellDocLoading = ref(false);
const shellDoc = ref('');
/** 壳文档对应的地址（只对当前地址生效；换页时旧文档不再套用） */
const shellDocUrl = ref('');

function loadShellPref(): void {
  try { shellMode.value = localStorage.getItem(shellKey.value) === '1'; } catch { shellMode.value = false; }
}
function toggleShellMode(): void {
  shellMode.value = !shellMode.value;
  try {
    if (shellMode.value) localStorage.setItem(shellKey.value, '1');
    else localStorage.removeItem(shellKey.value);
  } catch { /* 隐私模式：本会话内仍生效 */ }
  void loadShellDoc();
}

/** 取壳文档（8 秒超时 ⇒ 回落到原生直连，绝不把用户吊死在白屏上） */
async function loadShellDoc(): Promise<void> {
  shellDoc.value = '';
  shellDocUrl.value = '';
  if (!shellMode.value) return;
  const u = cur.value;
  if (!u || !/^https?:\/\//i.test(u)) return;
  shellDocLoading.value = true;
  const started = Date.now();
  try {
    const doc = await Promise.race([
      fetchWebDoc(u, String(props.sourceId ?? '')),
      // 用户 2026-12-06：8s 太短（该站子页实测 9.2s）⇒ 超时判定会把壳关掉，反而让后续点击全失效。
      new Promise<string>((_, rej) => setTimeout(() => rej(new Error('壳模式取页超时（25s）')), 25000)),
    ] as const);
    if (Date.now() - started > 25000) throw new Error('壳模式取页超时（25s）');
    shellDoc.value = doc;
    shellDocUrl.value = u;
  } catch (e) {
    /**
     * 失败**只对当前地址**退回原生直连，**不关壳开关**（用户 2026-12-06 实测：
     * 关掉壳 ⇒ 之后每一页的点击都失效，得重新点开关）。壳开着，下一页仍会尝试。
     */
    shellDoc.value = '';
    shellDocUrl.value = '';
    err.value = `壳模式失败，已退回原生直连：${e instanceof Error ? e.message : String(e)}`;
  } finally {
    shellDocLoading.value = false;
  }
}
/** 真 view 的占位元素（bounds 从它量） */
const host = ref<HTMLDivElement | null>(null);
/** 真 view 的当前地址（iframe 模式下用本地栈，view 模式下用原生历史） */
const viewUrl = ref('');
const viewTitle = ref('');
/** view 的原生历史状态（前进/后退按钮的禁用判据） */
const vstate = ref<{ canGoBack: boolean; canGoForward: boolean }>({ canGoBack: false, canGoForward: false });
let offEvent: (() => void) | null = null;
let boundsObserver: ResizeObserver | null = null;

const cur = computed(() => (useView.value ? viewUrl.value : (stack.value[idx.value] ?? '')));
const shownTitle = computed(() => props.title || viewTitle.value || '');
/** `data:` 内联页 ⇒ 解码后的 HTML（null = 走 src 直连） */
const inlineHtml = computed(() => dataUrlHtml(cur.value));

/* ── `#568` 站点定制（按当前地址的域名） ──────────────────────────────
 * iframe 通路：注入 `extraHead`（与阅读器同一份 `siteCustomizeHeadHtml`）；
 * 真 view 通路：`navigated` 后调 `webviewInject`（见 `applyCustomizeToView`）。
 */
const siteCfg = ref<SiteCustomize | null>(null);
const siteDlgOpen = ref(false);
/**
 * 工具条「更多」浮层（用户 2026-12-14：「段评页顶部工具按钮堆积，关闭按钮溢出」）。
 * 窄窗下 `🎨 / 壳 / 远程 / 本机 / 关闭` 全挤在一行 ⇒ 关闭被挤出屏幕。
 * 现在只留 `← → ⟳ + 地址 + 更多 + ✕`，其余纵向收进浮层。
 */
const moreOpen = ref(false);
const siteHost = computed(() => hostOfUrl(cur.value));
let siteSeq = 0;
async function resolveSiteCfg(u: string): Promise<SiteCustomize | null> {
  const seq = ++siteSeq;
  const hit = u ? await fetchSiteCustomize(u) : null;
  if (seq === siteSeq) siteCfg.value = hit;
  return hit;
}
/** 真 view：注入当前地址命中的定制（无命中 ⇒ 什么都不做） */
async function applyCustomizeToView(u: string): Promise<void> {
  if (!useView.value || !u) return;
  const cfg = await resolveSiteCfg(u);
  if (!cfg) return;
  const p = siteCustomizePayload(cfg);
  if (!p.css && !p.js) return;
  await embeddedInject({ sourceId: props.sourceId, ...p });
}

const doc = computed(() => {
  if (inlineHtml.value != null) {
    return buildHtmlDoc(inlineHtml.value, { extraHead: siteCustomizeHeadHtml(siteCfg.value) });
  }
  // 只对**当前地址**套用壳文档（换页时先回落原生，取到新壳后再切）
  return shellMode.value && shellDocUrl.value === cur.value ? shellDoc.value : '';
});
const src = computed(() => (inlineHtml.value != null ? '' : cur.value));
onBeforeUnmount(onSiteCustomizeChange(() => {
  if (useView.value) void applyCustomizeToView(viewUrl.value);
  else void resolveSiteCfg(cur.value);
}));

function syncBounds(): void {
  const el = host.value;
  if (!el || !useView.value) return;
  const r = el.getBoundingClientRect();
  const bounds: WebviewBounds = {
    x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height),
  };
  void embeddedAttach({ sourceId: props.sourceId, bounds });
}

/** 真浏览器里发出的页内事件（**只报不判**：主进程先拦下，判据在渲染进程） */
function onViewEvent(ev: WebviewEvent): void {
  if (ev.key !== embeddedKeyOf(props.sourceId)) return;
  const u = String(ev.url ?? '');
  if (ev.type === 'navigate' || ev.type === 'open') {
    // 深链（导入书源 / 换源）必须由宿主接住 —— 这正是「外部浏览器点了没用」的那件事（见文件头）
    if (isSchemeImport(u)) { dispatchSchemeImport(u); return; }
    // 真浏览器里就该像浏览器一样跳（`will-navigate` 已被主进程拦下 ⇒ 这里放行）
    if (/^https?:\/\//i.test(u)) void navTo(u);
    return;
  }
  if (ev.type === 'navigated' && u) {
    viewUrl.value = u;
    input.value = u;
    void refreshStatus();
    // `#568` 页面换了 ⇒ 按新地址重新解析站点定制再注入（旧文档已销毁，旧样式随之失效）
    void applyCustomizeToView(u);
  }
  if (ev.type === 'title' && ev.title) viewTitle.value = ev.title;
  if (ev.type === 'media' && u) {
    if (!capturedMedia.value.includes(u)) {
      capturedMedia.value = [...capturedMedia.value, u].slice(-50);
    }
  }
}

async function refreshStatus(): Promise<void> {
  if (!useView.value) return;
  const s = await embeddedStatus({ sourceId: props.sourceId });
  if (!s.ok || !s.exists) return;
  vstate.value = { canGoBack: !!s.canGoBack, canGoForward: !!s.canGoForward };
  if (s.url) {
    viewUrl.value = s.url;
    input.value = s.url;
  }
}

let lastNavAt = 0;
let lastNavUrl = '';

/**
 * 用户 2026-12-06：桌面端跨站卡片偶发
 * `ERR_ABORTED (-3) loading 'https://…'`。
 * 成因：同一次点击会同时触发「主进程转回的 inapp-open」与「页面自身的导航」⇒ 两次 `loadURL` 互踩，
 * 前一次被 abort 就显示成失败页。处置：**1.2 秒内同 URL 只发一次**；失败再补一次重试。
 */
async function navTo(u: string): Promise<void> {
  const now = Date.now();
  if (u === lastNavUrl && now - lastNavAt < 1200) return;
  lastNavUrl = u;
  lastNavAt = now;
  let r = await embeddedNav({ sourceId: props.sourceId, url: u });
  if (!r.ok && /NO_VIEW|不存在/.test(String(r.error ?? ''))) {
    // 视图被回收/摘掉 ⇒ 重新打开同一会话（partition 复用，登录态不丢），再导航
    await embeddedOpen({ sourceId: props.sourceId, url: u });
    r = await embeddedNav({ sourceId: props.sourceId, url: u });
  }
  if (!r.ok) {
    await new Promise((res) => setTimeout(res, 300));
    r = await embeddedNav({ sourceId: props.sourceId, url: u });
  }
  if (r.ok) {
    viewUrl.value = r.url || u;
    input.value = viewUrl.value;
    vstate.value = { canGoBack: !!r.canGoBack, canGoForward: !!r.canGoForward };
    err.value = '';
    return;
  }
  if (r.error === 'NO_VIEW' || r.error === 'NOT_SUPPORTED') {
    // view 没了（被回收/老版本）⇒ 回落 iframe，并说清原因（不静默空转）
    useView.value = false;
    err.value = `内嵌真浏览器不可用（${r.error}），已回落到内置框架`;
    goTo(u);
    return;
  }
  err.value = `打开失败：${r.error}`;
}

/** 建立/复用真 view 并挂到占位元素上；拿不到就回落（**不静默**） */
async function openView(u: string): Promise<void> {
  const el = host.value;
  const rect = el ? el.getBoundingClientRect() : null;
  const bounds: WebviewBounds | undefined = rect
    ? { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
    : undefined;
  const r = await embeddedOpen({ sourceId: props.sourceId, url: u, ...(bounds ? { bounds } : {}) });
  if (r.ok) {
    viewUrl.value = r.url || u;
    input.value = viewUrl.value;
    void refreshStatus();
    return;
  }
  useView.value = false;
  err.value = `内嵌真浏览器不可用（${r.error || '未知'}），已回落到内置框架`;
  goTo(u);
}

function startBoundsSync(): void {
  const onResize = (): void => syncBounds();
  window.addEventListener('resize', onResize);
  if (typeof ResizeObserver !== 'undefined' && host.value) {
    boundsObserver = new ResizeObserver(() => syncBounds());
    boundsObserver.observe(host.value);
  }
}

/* ---------------- iframe / srcdoc 通路（回落，行为不变） ---------------- */

function goTo(url: string, push = true): void {
  const u = String(url ?? '').trim();
  if (!u) return;
  /**
   * `#1076` **程序化打开的是导入深链** —— 直接唤起导入界面，不开这个浏览框。
   *
   * 用户实测：某源登录页「检查书院更新」按钮走 `java.startBrowser('legado://import/bookSource?src=…')`，
   * 本组件把它当网页 ⇒ 报「这里只能打开 http(s) 网页…」。深链不是网页，页内点击有导航桥接住
   * （见 `onMessage` 的 `yueduNav.kind === 'legado'`），但**挂载时给的初始地址**没人分流。
   * 这里补上：先关本组件（桌面端原生 view 随之 detach，不会盖住对话框），再把深链交派发器。
   */
  if (isSchemeImport(u)) {
    emit('close');
    setTimeout(() => dispatchSchemeImport(u), 0);
    return;
  }
  if (useView.value && /^https?:\/\//i.test(u)) { void navTo(u); return; }
  const supported = /^https?:\/\//i.test(u) || dataUrlHtml(u) != null;
  if (!supported) {
    err.value = `这里只能打开 http(s) 网页或源内联的 data: 页面：${u.slice(0, 90)}` +
      (u.startsWith('legado:') || u.startsWith('yuedu:') ? '（导入链接请直接从页面里点）' : '');
    return;
  }
  err.value = '';
  if (push) {
    const keep = stack.value.slice(0, idx.value + 1);
    if (keep[keep.length - 1] !== u) keep.push(u);
    stack.value = keep;
    idx.value = keep.length - 1;
  }
  input.value = u;
  nonce.value++;
}

function back(): void {
  if (useView.value) { void embeddedNav({ sourceId: props.sourceId, action: 'back' }).then(refreshStatus); return; }
  if (idx.value > 0) {
    idx.value--;
    input.value = cur.value;
    nonce.value++;
  }
}
function forward(): void {
  if (useView.value) { void embeddedNav({ sourceId: props.sourceId, action: 'forward' }).then(refreshStatus); return; }
  if (idx.value < stack.value.length - 1) {
    idx.value++;
    input.value = cur.value;
    nonce.value++;
  }
}
function reload(): void {
  if (useView.value) { void embeddedNav({ sourceId: props.sourceId, action: 'reload' }).then(refreshStatus); return; }
  if (cur.value) nonce.value++;
}
function submitUrl(): void {
  goTo(input.value);
}

/**
 * 页内导航桥 / `legado://` 导入链接的**统一入口**（`#336`/`#343`）。
 * ⚠️ 不在这里自己判型/开对话框：唯一实现在 `ReaderOverlay.onLegadoUrl`，用
 * `dispatchSchemeImport` 投递（`desktop.ts` 走的是同一个派发器）。
 */
function onMessage(e: MessageEvent): void {
  /**
   * `#444` **按报文来源过滤**（与 `DiscoverView.onStartJavaMessage` / `ReaderOverlay.onHtmlFrameMessage`
   * 同一处缺陷类别）：三个宿主都把监听器挂在 `window` 上、都不看 `e.source` ⇒ 一次点击会被
   * 多个宿主同时处理（用户实测：阅读页渲染 json 的同时，这里又开了一份，页面白字白底）。
   */
  if (e.source !== webFrame.value?.contentWindow) return;
  const d = e.data as {
    yueduNav?: { url?: string; kind?: string };
    yueduSourceRun?: { code?: unknown; id?: unknown };
  } | null;
  /**
   * `#583` 源面板里的 `qmRun('<脚本片段>')`（Legado `showBrowser` 第三参 `run` 的等价物）。
   * 七猫评论面板靠它加载「更多评论 / 回复」——脚本只能在**引擎侧**（源 jsLib）跑，这里做转发。
   */
  const sr = d?.yueduSourceRun;
  if (sr && sr.code != null) {
    /**
     * ⚠️ **只接受「源内联面板」（data URL）的 RPC**：`InAppBrowser` 也会打开**真实站点**
     * （登录页 / 发布页）。若对 http 源也放行，任何被打开的站点都能 `postMessage` 一段 JS
     * ⇒ 在源引擎里执行（有 `java.*` / `source` / 网络）＝任意代码执行入口。
     * 判据与渲染分支同一份：`inlineHtml != null` ⇔ 当前是 srcdoc 面板。
     */
    if (inlineHtml.value == null) return;
    const id = Number(sr.id ?? 0) || 0;
    const reply = (value: string): void => {
      try {
        webFrame.value?.contentWindow?.postMessage({ yueduSourceRunResult: { id, value } }, '*');
      } catch {
        /* 已卸载：面板那边 Promise 会一直挂着，但不影响其它功能 */
      }
    };
    const sid = String(props.sourceId ?? '');
    if (!sid) {
      reply('');
      return;
    }
    evalSourceUi(sid, { code: String(sr.code) })
      .then((r) => reply(String(r.value ?? '')))
      .catch(() => reply(''));
    return;
  }
  const n = d?.yueduNav;
  const u = String(n?.url ?? '');
  if (!u) return;
  if (n?.kind === 'legado') {
    /**
     * 用户 2026-12-06：桌面端对话框/播放器被本组件遮挡。
     * 真因：桌面端走 `WebContentsView`（**原生层**，永远画在 HTML 之上），`z-index` 对它无效。
     * 处置：交棒前**先关闭本组件**（卸载 ⇒ detach view），对话框自然在最上层。
     */
    /**
     * 用户 2026-12-06：导入完要回到原浏览页 ⇒ 只**挂起**（detach），不关闭。
     * 恢复由 `SchemeImportHost` 在对话框关闭时调 `resumeInAppBrowser()`。
     */
    suspended.value = true;
    if (useView.value) void embeddedDetach({ sourceId: props.sourceId });
    setTimeout(() => dispatchSchemeImport(u), 0);
    return;
  }
  goTo(u);
}
function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') emit('close');
}

/**
 * 兜底：挂起后若「既没播放器、也没站点定制对话框」持续 600ms ⇒ 自动恢复。
 *
 * 用户 2026-12-07 实测：关掉播放器后浏览器没回来（播放器可能有多种关闭路径，单靠 session 变化
 * 不足以覆盖）。这里用「状态归零」作判据，宁可多恢复一次（resume 幂等）。
 */
let autoResumeTimer: ReturnType<typeof setTimeout> | undefined;
/**
 * 用户 2026-12-07（Web 端实测）：远程模式下关掉播放页后仍停在「已暂停当前网页」。
 * 单靠 `player.open` 的 watch 会漏（播放器可能由别的入口关闭）⇒ 再挂一个 500ms 轮询守卫：
 * 只要 `suspended` 且「没播放器、没站点定制」，就恢复（幂等，多次调用无副作用）。
 */
let resumeGuard: ReturnType<typeof setInterval> | undefined;
function ensureResumeGuard(): void {
  if (resumeGuard) return;
  resumeGuard = setInterval(() => {
    if (!suspended.value) return;
    if (player.open || siteDlgOpen.value) return;
    suspended.value = false;
    void reassureView();
  }, 500);
}
watch(
  () => [suspended.value, player.open, siteDlgOpen.value] as const,
  ([susp, playing, dlg]) => {
    if (autoResumeTimer) clearTimeout(autoResumeTimer);
    if (!susp || playing || dlg) return;
    autoResumeTimer = setTimeout(() => {
      if (!suspended.value) return;
      // 导入对话框由 SchemeImportHost 自己恢复；这里只兜「没有别的浮层」的情况
      suspended.value = false;
      void reassureView();
    }, 300);
  },
);

/** 起播放器前挂起真视图（否则原生层会盖住播放器）；播放器关闭后自动恢复 */
function suspendForPlayer(): void {
  suspended.value = true;
  if (useView.value) void embeddedDetach({ sourceId: props.sourceId });
}
/**
 * 站点定制对话框打开时同样要挂起（用户 2026-12-07：截图里页面盖在定制面板上）。
 * 真视图是原生层 ⇒ 不 detach 就一定挡；iframe 通路也要盖住内容，观感才一致。
 */
watch(siteDlgOpen, (open) => {
  if (open) {
    suspended.value = true;
    if (useView.value) void embeddedDetach({ sourceId: props.sourceId });
  } else if (suspended.value) {
    suspended.value = false;
    if (useView.value) syncBounds();
  }
});

watch(
  () => player.session,
  (s2, prev) => {
    if (prev && !s2 && suspended.value) {
      suspended.value = false;
      void reassureView();
    }
  },
);

/* ------------------------------------------------------------------ *
 * **远程浏览器（方案 A 的 POC）** —— 用户 2026-12-07
 * 页面在服务端 Chromium 里跑，这里只画帧、只发输入：Web 端也能拿到「点击可见 + SPA 正常」。
 * 仅在**非桌面真视图**时提供（桌面端已有原生 view，不需要它）。
 * ------------------------------------------------------------------ */
const remoteOn = ref(false);
const remoteId = ref('');
const remoteCanvas = ref<HTMLCanvasElement | null>(null);
const remoteBusy = ref(false);
/**
 * `#975` 用户 2026-12-15：「月見乃依 → 开远程点击无响应」。
 *
 * 实测那一次 `POST /api/remote-browser/open` 用了 **41.5s**（冷启动 Chromium + 抓首帧前 1.5s 稳定期），
 * 期间 `remoteOn` 还是 false ⇒ 画布区一片空白、按钮只写「启动中…」⇒ 看起来就是「点了没反应」。
 * 现在：点击即记时并在画布区显示「启动中 Ns（首次可能 30s+）」占位，失败也把原因留在 `err` 条。
 */
const remotePending = ref(false);
const remoteWaitSec = ref(0);

/** 页面内当前悬停的链接（远程模式由服务端注入脚本上报） */
const remoteHover = ref('');
/** 一次性提示（复制/粘贴成功等），短暂显示在状态条 */
const hoverTip = ref('');
let hoverTipTimer: ReturnType<typeof setTimeout> | undefined;
watch(hoverTip, (v) => {
  if (hoverTipTimer) clearTimeout(hoverTipTimer);
  if (!v) return;
  hoverTipTimer = setTimeout(() => { hoverTip.value = ''; }, 2200);
});
let lastFrameSeq = -1;
let lastDlCheck = 0;
/** 页面请求上传文件（服务端拦截了 file chooser） */
const remoteFilePick = ref(false);
/** 画质档（用户 2026-12-08「弱网降档」）：hd 1280×800/80，sd 960×600/62 */
const remoteQuality = ref<'hd' | 'sd'>('hd');
/** 远程页面下载的文件（服务端目录里的，点一下取回本机） */
const remoteDownloads = ref<Array<{ name: string; size: number }>>([]);
const remoteFileInput = ref<HTMLInputElement | null>(null);
/** 中文输入法：隐藏输入框承接 IME 组合结果，再整段 `insertText` 到远端 */
const remoteIme = ref<HTMLInputElement | null>(null);
let remoteTimer: ReturnType<typeof setInterval> | undefined;
/**
 * `#973` 方案 B：远程画面静音 + **声音在本机播**。
 * `remotePlay` 非空 = 正在本机播放的媒体地址（已经过 `/api/proxy` 包装）。
 */
const remoteMedia = ref<{ url: string; label: string }[]>([]);
const remotePlay = ref('');
const remoteMediaHint = ref('');
const remoteMediaBusy = ref(false);
/** 帧推送通道（`#975`）：SSE 失败会自动退回轮询 */
let remoteStream: EventSource | null = null;

async function startRemote(): Promise<void> {
  const u = cur.value;
  if (!u || !/^https?:\/\//i.test(u) || remoteBusy.value) return;
  remoteBusy.value = true;
  remotePending.value = true;
  remoteWaitSec.value = 0;
  const tick = window.setInterval(() => { remoteWaitSec.value += 1; }, 1000);
  try {
    const r = await fetch('/api/remote-browser/open', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sourceId: String(props.sourceId ?? ''), url: u }),
    });
    const j = (await r.json()) as {
      ok?: boolean; id?: string; error?: string;
      tabs?: Array<{ id: string; url: string; title: string; active: boolean }>;
    };
    if (!j.ok || !j.id) throw new Error(j.error || '远程浏览器启动失败');
    remoteId.value = j.id;
    remoteOn.value = true;
    err.value = '';
    stopRemoteLoop();
    /**
     * 用户 2026-12-07：「远程画面卡顿」→ 12-09 `#975`：**改成服务端推帧**。
     *
     * 轮询的瓶颈不在 50ms 间隔，而在「发请求 → 服务端取帧 → 回包」这一整个 RTT：
     * 间隔再小也得等一轮往返。SSE 由服务端在**帧变化时立刻写**，首字节延迟 ≈ 本地 RTT，
     * 静止页只发 1s 心跳 ⇒ 比轮询更快也更省。
     * 推送不可用（代理缓冲旧实现 / EventSource 报错）时自动退回 50ms 轮询，行为不变。
     */
    startRemoteStream();
  } catch (e) {
    err.value = e instanceof Error ? e.message : String(e);
  } finally {
    window.clearInterval(tick);
    remotePending.value = false;
    remoteBusy.value = false;
  }
}

/**
 * 中文输入法（POC 转正第二项）。
 * 画布上没法直接收 IME 组合串 ⇒ 用隐藏输入框承接：`compositionend` / `input` 时
 * 把**已提交的文字**整段发给远端（`Input.insertText`），然后清空，避免重字。
 */
function remoteImeInput(e: Event): void {
  const el = e.target as HTMLInputElement;
  const text = el.value;
  if (!text) return;
  el.value = '';
  void remoteInput({ kind: 'text', text });
}

function focusRemoteIme(): void {
  remoteIme.value?.focus();
}

function stopRemoteLoop(): void {
  if (remoteTimer) clearInterval(remoteTimer);
  remoteTimer = undefined;
  closeRemoteStream();
}

async function stopRemote(): Promise<void> {
  stopRemoteLoop();
  const id = remoteId.value;
  remoteId.value = '';
  remoteOn.value = false;
  if (id) {
    try {
      await fetch('/api/remote-browser/close', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id }),
      });
    } catch {
      /* 关不掉也不影响界面 */
    }
  }
}

/**
 * 帧推送（SSE）。首帧到达前出错 ⇒ 退回轮询；正常断开（关窗/切源）由 `stopRemoteLoop` 收尾。
 */
function startRemoteStream(): void {
  stopRemoteLoop();
  const id = remoteId.value;
  if (!id) return;
  try {
    remoteStream = new EventSource(`/api/remote-browser/stream?id=${encodeURIComponent(id)}`);
    let got = false;
    remoteStream.onmessage = (ev: MessageEvent<string>) => {
      got = true;
      try {
        applyFrame(JSON.parse(ev.data) as FramePayload);
      } catch {
        /* 坏帧忽略 */
      }
    };
    remoteStream.onerror = () => {
      // 已收到过帧 ⇒ 只在彻底关闭时回退；否则说明服务端流断（重启/超时）
      closeRemoteStream();
      if (remoteOn.value) startRemotePolling();
      void got;
    };
  } catch {
    startRemotePolling();
  }
}

function closeRemoteStream(): void {
  if (remoteStream) {
    remoteStream.close();
    remoteStream = null;
  }
}

/** 回落：原来的 50ms 轮询 */
function startRemotePolling(): void {
  if (remoteTimer) return;
  remoteTimer = setInterval(() => void pullFrame(), 50);
  void pullFrame();
}

/**
 * **本机出声**（`#973` 方案 B）：远程浏览器只有画面（Chromium 没有音频流接口），
 * 这里把远程页里的 media 直链取回来交给**本机** `<video>` —— 延迟 0、不存在音画不同步，
 * 也不要求宿主装 ffmpeg/虚拟声卡。
 * 拿不到直链（WebAudio / 加密流）就**如实提示**，不假装成功。
 */
async function openRemoteSound(): Promise<void> {
  if (!remoteId.value) return;
  remoteMediaBusy.value = true;
  remoteMediaHint.value = '';
  try {
    const r = await fetch(`/api/remote-browser/media?id=${encodeURIComponent(remoteId.value)}`);
    const j = (await r.json()) as { ok?: boolean; items?: string[]; pageUrl?: string; error?: string };
    if (!j.ok) throw new Error(j.error || `HTTP ${r.status}`);
    const items = (j.items ?? []).filter(Boolean);
    if (!items.length) {
      remoteMediaHint.value = '本页没有可提取的媒体直链（WebAudio/加密流无法在本机播放）';
      remoteMedia.value = [];
      return;
    }
    const sid = String(props.sourceId ?? '');
    const ref0 = j.pageUrl ?? '';
    remoteMedia.value = items.map((u, i) => ({
      // 经代理：站点多半校验 Referer/UA，直连会被 403（与正文图片同一条通路）
      url: `/api/proxy?u=${encodeURIComponent(u)}&sid=${encodeURIComponent(sid)}${
        ref0 ? `&r=${encodeURIComponent(ref0)}` : ''
      }`,
      label: i === 0 ? '主音轨' : `备选 ${i}`,
    }));
    remotePlay.value = remoteMedia.value[0]!.url;
  } catch (e) {
    remoteMediaHint.value = e instanceof Error ? e.message : String(e);
  } finally {
    remoteMediaBusy.value = false;
  }
}

async function pullFrame(): Promise<void> {
  if (!remoteOn.value || !remoteId.value) return;
  try {
    const r = await fetch(`/api/remote-browser/frame?id=${encodeURIComponent(remoteId.value)}`);
    const j = (await r.json()) as {
      ok?: boolean; jpeg?: string; seq?: number; url?: string; hover?: string; open?: string;
      filePick?: boolean; error?: string;
    };
    if (!j.ok || !j.jpeg) {
      if (j.error && /不存在|结束/.test(j.error)) await stopRemote();
      return;
    }
    applyFrame(j);
    if (j.filePick !== undefined) remoteFilePick.value = !!j.filePick;
    /**
     * 页面里点了「站外 / 新窗口」链接：服务端代理已 `preventDefault` 并上报 ⇒
     * 这里在**同一个远程浏览器**里打开（等价桌面端 setWindowOpenHandler 分流）。
     */
    if (j.open) void remoteInput({ kind: 'goto', url: j.open });
    if (j.url && j.url !== viewUrl.value) {
      viewUrl.value = j.url;
      input.value = j.url;
    }
    const c = remoteCanvas.value;
    if (!c) return;
    /** 帧序号没变 ⇒ 画面没动，跳过重绘（视频/滚动时才真正画） */
    if (j.seq !== undefined && j.seq === lastFrameSeq) return;
    lastFrameSeq = j.seq ?? -1;
    /**
     * 绘制优化（用户 2026-12-07「清晰度/流畅度不够」）：
     * 旧写法每帧 `new Image()` + onload（主线程解码，帧率一高就排队）。
     * 改 `createImageBitmap` + `requestAnimationFrame`：解码在 worker 侧，绘制合到下一帧。
     */
    void drawRemoteFrame(j.jpeg);
    if (Date.now() - lastDlCheck > 2000) {
      lastDlCheck = Date.now();
      void refreshDownloads();
    }
  } catch {
    /* 单帧失败继续下一帧 */
  }
}

/** 一帧的数据形状（轮询与 SSE 共用） */
interface FramePayload {
  ok?: boolean; jpeg?: string; seq?: number; url?: string; hover?: string; open?: string;
  filePick?: boolean; error?: string;
}

/** 帧后处理：状态条 / 文件选择 / 站外跳转 / 地址栏 / 重绘（轮询与推流走同一份） */
function applyFrame(j: FramePayload): void {
  if (!j.jpeg) return;
  if (j.hover !== undefined) remoteHover.value = j.hover ?? '';
  if (j.filePick !== undefined) remoteFilePick.value = !!j.filePick;
  if (j.open) void remoteInput({ kind: 'goto', url: j.open });
  if (j.url && j.url !== viewUrl.value) {
    viewUrl.value = j.url;
    input.value = j.url;
  }
  if (j.seq !== undefined && j.seq === lastFrameSeq) return;
  lastFrameSeq = j.seq ?? -1;
  void drawRemoteFrame(j.jpeg);
  if (Date.now() - lastDlCheck > 2000) {
    lastDlCheck = Date.now();
    void refreshDownloads();
  }
}

let pendingBitmap: ImageBitmap | null = null;
let rafPending = false;
async function drawRemoteFrame(b64: string): Promise<void> {
  try {
    const res = await fetch(`data:image/jpeg;base64,${b64}`);
    const bmp = await createImageBitmap(await res.blob());
    pendingBitmap?.close();
    pendingBitmap = bmp;
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      const c = remoteCanvas.value;
      const bmp2 = pendingBitmap;
      pendingBitmap = null;
      if (!c || !bmp2) return;
      if (c.width !== bmp2.width || c.height !== bmp2.height) {
        c.width = bmp2.width;
        c.height = bmp2.height;
      }
      c.getContext('2d')?.drawImage(bmp2, 0, 0);
      bmp2.close();
    });
  } catch {
    /* 解码失败：下一帧再试 */
  }
}

async function remoteInput(ev: unknown): Promise<void> {
  if (!remoteId.value) return;
  try {
    await fetch('/api/remote-browser/input', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: remoteId.value, ev }),
    });
  } catch {
    /* 输入失败不阻塞后续 */
  }
}

async function toggleRemoteQuality(): Promise<void> {
  if (!remoteId.value) return;
  const next: 'hd' | 'sd' = remoteQuality.value === 'hd' ? 'sd' : 'hd';
  try {
    const r = await fetch('/api/remote-browser/quality', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: remoteId.value, level: next }),
    });
    const j = (await r.json()) as { ok?: boolean; error?: string };
    if (!j.ok) throw new Error(j.error || '切换失败');
    remoteQuality.value = next;
    lastFrameSeq = -1;
    hoverTip.value = next === 'sd' ? '已切到「流畅」（960×600，省流量）' : '已切到「高清」（1280×800）';
  } catch (e) {
    err.value = `切换画质失败：${e instanceof Error ? e.message : String(e)}`;
  }
}

/** 拉一次下载列表（远程页面下载的文件落在服务端） */
async function refreshDownloads(): Promise<void> {
  if (!remoteId.value) return;
  try {
    const r = await fetch(`/api/remote-browser/downloads?id=${encodeURIComponent(remoteId.value)}`);
    const j = (await r.json()) as { ok?: boolean; files?: Array<{ name: string; size: number }> };
    if (j.ok && j.files) remoteDownloads.value = j.files;
  } catch {
    /* 忽略 */
  }
}

/** 下载文件的取回地址 */
function downloadHref(name: string): string {
  return `/api/remote-browser/download?id=${encodeURIComponent(remoteId.value)}&name=${encodeURIComponent(name)}`;
}

/** 复制：读远端选区文字 ⇒ 写入**本机**剪贴板 */
async function remoteCopy(): Promise<void> {
  if (!remoteId.value) return;
  try {
    const r = await fetch('/api/remote-browser/selection', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: remoteId.value }),
    });
    const j = (await r.json()) as { ok?: boolean; text?: string; error?: string };
    if (!j.ok) throw new Error(j.error || '取选区失败');
    const text = String(j.text ?? '');
    if (!text) {
      err.value = '页面上没有选中文字（先在远程页面里选中）';
      return;
    }
    await navigator.clipboard.writeText(text);
    err.value = '';
    hoverTip.value = `已复制 ${text.length} 字到本机剪贴板`;
  } catch (e) {
    err.value = `复制失败：${e instanceof Error ? e.message : String(e)}`;
  }
}

/** 粘贴：读**本机**剪贴板 ⇒ 以文本插入远端焦点处 */
async function remotePaste(): Promise<void> {
  if (!remoteId.value) return;
  try {
    const text = await navigator.clipboard.readText();
    if (!text) {
      err.value = '剪贴板为空（或浏览器未授权读取）';
      return;
    }
    void remoteInput({ kind: 'text', text });
    hoverTip.value = `已粘贴 ${text.length} 字`;
  } catch (e) {
    err.value = `粘贴失败：${e instanceof Error ? e.message : String(e)}（浏览器可能禁止读取剪贴板）`;
  }
}

/** 页面请求上传：把用户选的文件转 base64 交给服务端写临时文件再回填 */
async function onRemoteFile(e: Event): Promise<void> {
  const el = e.target as HTMLInputElement;
  const f = el.files?.[0];
  el.value = '';
  if (!f || !remoteId.value) return;
  try {
    const buf = await f.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]!);
    const data = btoa(bin);
    const r = await fetch('/api/remote-browser/upload', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: remoteId.value, name: f.name, data }),
    });
    const j = (await r.json()) as { ok?: boolean; error?: string };
    if (!j.ok) throw new Error(j.error || '上传失败');
    remoteFilePick.value = false;
    hoverTip.value = `已上传 ${f.name}`;
  } catch (e2) {
    err.value = `上传失败：${e2 instanceof Error ? e2.message : String(e2)}`;
  }
}

/** canvas 坐标 → 远程视口坐标（帧是 1280×800 的设备像素） */
function canvasPoint(e: MouseEvent): { x: number; y: number } {
  const c = remoteCanvas.value!;
  const rect = c.getBoundingClientRect();
  return {
    x: Math.round(((e.clientX - rect.left) / Math.max(1, rect.width)) * c.width),
    y: Math.round(((e.clientY - rect.top) / Math.max(1, rect.height)) * c.height),
  };
}

function remoteClick(e: MouseEvent): void {
  const p = canvasPoint(e);
  void remoteInput({ kind: 'click', x: p.x, y: p.y });
  focusRemoteIme(); // 点一下就准备好接收键盘/输入法
}

/**
 * 键盘输入（POC 补的第一项）：canvas 聚焦后把可打印字符与常用控制键转发到远端。
 * 中文输入法暂不支持（需要 CDP `Input.imeSetComposition`，见 backlog）。
 */
function remoteKey(e: KeyboardEvent): void {
  if (!remoteOn.value) return;
  const k = e.key;
  // Ctrl=2 / Shift=8 / Alt=1 / Meta=4（CDP modifiers 位）
  const mods = (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
  const named = k === 'Enter' || k === 'Backspace' || k === 'Tab' || k === 'Escape' ||
    k === 'Delete' || k === 'Home' || k === 'End' || k === 'PageUp' || k === 'PageDown' || k.startsWith('Arrow');
  if (named) {
    e.preventDefault();
    void remoteInput({ kind: 'key', key: k, code: e.code, ...(mods ? { modifiers: mods } : {}) });
    return;
  }
  // 快捷键（Ctrl/Cmd+A/C/V/X/Z…）：必须带 modifiers，否则远端只当普通字母
  if ((e.ctrlKey || e.metaKey) && k.length === 1) {
    e.preventDefault();
    void remoteInput({ kind: 'key', key: k, code: e.code, modifiers: mods });
    return;
  }
  if (k.length === 1) {
    e.preventDefault();
    void remoteInput({ kind: 'text', text: k });
  }
}

/** 右键（用户 2026-12-08「右键菜单」）：把 right button 事件原样转发给远端，页面自己的菜单才会弹 */
function remoteRightClick(e: MouseEvent): void {
  const p = canvasPoint(e);
  void remoteInput({ kind: 'click', x: p.x, y: p.y, button: 'right' });
}

function remoteWheel(e: WheelEvent): void {
  e.preventDefault();
  const p = canvasPoint(e);
  void remoteInput({ kind: 'wheel', x: p.x, y: p.y, dy: Math.round(e.deltaY) });
}

function remoteNav(action: 'back' | 'forward' | 'reload'): void {
  if (remoteOn.value) {
    void remoteInput({ kind: 'nav', action });
    return;
  }
  if (action === 'reload') reload();
  else if (action === 'back') back();
  else forward();
}

/**
 * 用户 2026-12-07：站点定制对话框关闭后偶发**黑屏**、地址栏/刷新失效。
 * 真因：真视图被 detach 后，attach 若落在「池已回收 / 会话键已重建」的窗口里会静默失败，
 * 之后所有 `webviewNav` 都返回 `NO_VIEW` ⇒ 看起来就是"死了"。
 * 兜底：attach 后确认状态，不存在就 `embeddedOpen` 重新拉起（同 url，页面与登录态按 partition 仍复用）。
 */
async function reassureView(): Promise<void> {
  if (!useView.value) return;
  syncBounds();
  await new Promise((r) => setTimeout(r, 120));
  try {
    const st = await embeddedStatus({ sourceId: props.sourceId });
    if (!st.ok || !st.exists) {
      await embeddedOpen({ sourceId: props.sourceId, url: cur.value });
      syncBounds();
    }
  } catch {
    /* 兜底失败：用户可用地址栏重开 */
  }
}

/** 把「当前浏览的 host」登记给主进程（清空 = 不接管任何站点） */
/**
 * 用户 2026-12-06：**把嗅探引进应用内浏览器**。
 *
 * 做法与阅读页同一条判据：取当前页原文（`/api/proxy`，带 sid 才有防盗链头）→
 * `collectMediaCandidates()`（core 唯一实现，已按「HLS 优先 / 预览片段降权」排序）→ 起播放器。
 * 多候选**整组进选集**（同一页里的多集/多线路可切换），不是只播第一条。
 */
const player = usePlayerStore();
const sniffing = ref(false);
/**
 * 真视图（桌面端）网络层捕获到的媒体地址（`type:'media'` 事件，见 main.js `hookMediaCapture`）。
 * 用处：MSE（`<video src="blob:">`）页面的直链只存在于运行时，静态 HTML 里没有 ⇒ 只能靠它。
 */
const capturedMedia = ref<string[]>([]);
/** 因导入对话框等浮层而挂起（桌面端 detach，浮层关掉后恢复） */
const suspended = ref(false);
async function sniffHere(): Promise<void> {
  const u = cur.value;
  if (!u || !/^https?:\/\//i.test(u) || sniffing.value) return;
  sniffing.value = true;
  try {
    const sid = String(props.sourceId ?? '');
    /**
     * ① 真视图网络层抓到过媒体 ⇒ **直接用它**（MSE 页唯一可行路径；优先 .m3u8）。
     */
    const captured = [...capturedMedia.value].filter((x) => /^https?:\/\//i.test(x));
    if (captured.length) {
      const ordered = captured
        .map((x, i) => ({ x, i }))
        .sort((a, b) => {
          const rank = (u2: string): number => (/\.m3u8([?#]|$)/i.test(u2) ? 0 : 1);
          return rank(a.x) - rank(b.x) || a.i - b.i;
        })
        .map((o) => o.x);
      const items = ordered.map((x, i) => {
        const f = inferPlayFormat(x);
        return { url: x, ...(f && f !== 'unknown' ? { format: f } : {}), title: `候选 ${i + 1}` };
      });
      suspendForPlayer();
      player.openDirect({
        title: shownTitle.value || u,
        sourceId: sid,
        url: items[0]!.url,
        ...(items[0]!.format ? { format: items[0]!.format } : {}),
        items,
        index: 0,
      });
      err.value = '';
      return;
    }
    /**
     * ① **先问引擎**（`content` 动作用源规则解析这个链接）：能拿到 `media` 最准，
     *    带宽高/防盗链头都由引擎负责。
     */
    let engineHtml = '';
    if (sid) {
      try {
        /**
         * 用户 2026-12-07：「嗅探很慢」。引擎 `content` 走整页解析（该页 111KB）常要数秒 ⇒
         * **6 秒上限**：超时就不再等它，直接落到「网络层捕获 / 原文扫描」。
         */
        const r = (await Promise.race([
          runAction(sid, 'content', { id: JSON.stringify({ link: u, title: shownTitle.value || u }) }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('引擎解析超时（6s）')), 6000)),
        ])) as { media?: { url?: string; alternatives?: string[]; format?: string }; html?: string };
        engineHtml = typeof r?.html === 'string' ? r.html : '';
        const m = r?.media;
        if (m?.url) {
          const all = [m.url, ...(m.alternatives ?? [])].filter((x) => /^https?:\/\//i.test(String(x)));
          const items = [...new Set(all)].map((x, i) => {
            const f = inferPlayFormat(x);
            return { url: x, ...(f && f !== 'unknown' ? { format: f } : {}), title: `候选 ${i + 1}` };
          });
          suspendForPlayer();
          player.openDirect({
            title: shownTitle.value || u,
            sourceId: sid,
            url: items[0]!.url,
            ...(items[0]!.format ? { format: items[0]!.format } : {}),
            items,
            index: 0,
          });
          err.value = '';
          return;
        }
      } catch {
        /* 引擎解析不了 ⇒ 落到页面原文扫描 */
      }
    }
    const raw = await fetchWebSource(u, sid);
    const cands = collectMediaCandidates(raw).filter((x) => /^https?:\/\//i.test(x));
    if (!cands.length) {
      /**
       * 用户 2026-12-06（月見乃依 `bangumi.nl/watch/…`）：页面能播但嗅探报「地址无法加载」。
       * 真因：该页 `<video src="blob:…">`（MSE）—— 播放器在页内用 JS 拉流转成 blob，
       * **原始 HTML 里没有任何可播直链**，静态扫描必然为空。
       */
      err.value = /<video[^>]+src="blob:/i.test(`${raw}\n${engineHtml}`)
        ? '这个页面用 MSE（blob:）播放，播放器在页内自行拉流 —— 静态嗅探拿不到直链，请在页内直接用播放器播放。'
        : '这个页面没有嗅探到可播放的媒体地址（可能是纯网页/需要点击后才加载）';
      return;
    }
    const items = cands.map((x, i) => {
      const f = inferPlayFormat(x);
      return { url: x, ...(f && f !== 'unknown' ? { format: f } : {}), title: `候选 ${i + 1}` };
    });
    const f0 = items[0]?.format;
    suspendForPlayer();
    player.openDirect({
      title: shownTitle.value || u,
      sourceId: String(props.sourceId ?? ''),
      url: items[0]!.url,
      ...(f0 ? { format: f0 } : {}),
      items,
      index: 0,
    });
    err.value = '';
  } catch (e) {
    err.value = `嗅探失败：${e instanceof Error ? e.message : String(e)}`;
  } finally {
    sniffing.value = false;
  }
}

function syncInAppScope(u: string): void {
  let host = '';
  try { host = new URL(u).host; } catch { host = ''; }
  setInAppScope(host ? [host] : []);
}

onMounted(async () => {
  ensureResumeGuard();
  /**
   * 桌面端：导入前**挂起**我（`webviewDetach`），导入后**恢复**（attach 回原页）。
   * 用户 2026-12-06：之前是直接关掉，导完还得重新找回来。
   */
  registerInAppBrowserHost({
    suspend: () => {
      suspended.value = true;
      if (useView.value) void embeddedDetach({ sourceId: props.sourceId });
    },
    resume: () => {
      suspended.value = false;
      void reassureView(); // attach 回占位元素；失败则重新拉起（见 reassureView）
    },
  });
  window.addEventListener('message', onMessage);
  window.addEventListener('keydown', onKey);
  /**
   * 用户 2026-12-06：站内点击 `target=_blank` / `window.open` **要留在当前页**。
   * iframe 通路靠两件事：① src iframe 打开 `allow-popups`（仅桌面桥可用时，浏览器模式维持原样）；
   * ② 主进程把命中的作用域转回来，这里直接 `goTo()` 同页跳转。
   */
  offInAppOpen = onInAppOpen(({ url }) => {
    const t = String(url ?? '');
    if (/^https?:\/\//i.test(t)) goTo(t);
  });
  syncInAppScope(String(props.url ?? ''));
  loadShellPref();
  if (shellMode.value) void loadShellDoc();
  const u = String(props.url ?? '');
  // `#568` iframe 通路：先把定制解析出来（`doc` computed 依赖它；真 view 走 navigated 事件）
  if (!(u && /^https?:\/\//i.test(u) && embeddedAvailable())) void resolveSiteCfg(u);
  // `#453`：桌面端有真 view 且地址是 http(s) ⇒ 走真浏览器（页内跳转/返回用 Chromium 原生能力）
  if (u && /^https?:\/\//i.test(u) && embeddedAvailable()) {
    useView.value = true;
    viewUrl.value = u;
    input.value = u;
    offEvent = onEmbeddedEvent(onViewEvent);
    await nextTick();
    await openView(u);
    if (useView.value) startBoundsSync();
    return;
  }
  goTo(u);
});
onBeforeUnmount(() => {
  if (resumeGuard) clearInterval(resumeGuard);
  resumeGuard = undefined;
  stopRemoteLoop();
  void stopRemote();
  registerInAppBrowserHost(null);
  offInAppOpen();
  setInAppScope([]);
  window.removeEventListener('message', onMessage);
  window.removeEventListener('keydown', onKey);
  offEvent?.();
  offEvent = null;
  boundsObserver?.disconnect();
  boundsObserver = null;
  // ⚠️ 只 **detach**（挂回后台、**不销毁**）：TTL 内重新打开还是同一个页面、同一份登录态
  if (useView.value) void embeddedDetach({ sourceId: props.sourceId });
});
// 同一会话内父组件换地址（如再点另一个按钮）
watch(
  () => props.url,
  (u) => {
    const v = String(u ?? '');
    if (!v || v === cur.value) return;
    goTo(v);
  },
);
// `#568` iframe 通路：地址一变就按新域名解析定制（真 view 由 `navigated` 事件驱动）
watch(cur, (u) => {
  moreOpen.value = false;
  syncInAppScope(u);
  if (!useView.value) void resolveSiteCfg(u);
  if (shellMode.value) void loadShellDoc();
});
</script>

<template>
  <div class="iab-mask" :class="{ suspended }">
    <div class="iab" :class="{ 'iab-compact': props.compact }">
      <div class="iab-bar">
        <span v-if="shownTitle" class="iab-title" :title="shownTitle">{{ shownTitle }}</span>
        <button class="iab-btn" :disabled="useView ? !vstate.canGoBack : idx <= 0" title="后退" @click="remoteNav('back')">←</button>
        <button class="iab-btn" :disabled="useView ? !vstate.canGoForward : idx >= stack.length - 1" title="前进" @click="remoteNav('forward')">→</button>
        <button class="iab-btn" :disabled="!cur" title="重新加载本页" @click="remoteNav('reload')">⟳</button>
        <input
          v-model="input"
          class="iab-url"
          spellcheck="false"
          placeholder="http(s):// 或源内联的 data: 页面"
          @keydown.enter="submitUrl"
        />
        <div class="iab-more-wrap">
          <button
            v-if="cur" class="iab-btn" :class="{ on: moreOpen }"
            :title="moreOpen ? '收起工具浮层' : '更多工具'" @click="moreOpen = !moreOpen"
          >更多 {{ moreOpen ? '▴' : '▾' }}</button>
          <!-- 点击任意一项即收起（动作先执行，再冒泡到这里） -->
          <div v-if="moreOpen" class="iab-more" @click="moreOpen = false">
            <button v-if="cur && siteHost" class="iab-btn" title="站点定制（CSS/JS · 阅读模式）" @click="siteDlgOpen = true">🎨 站点定制</button>
            <button
              v-if="cur && !embeddedAvailable()" class="iab-btn" :class="{ on: shellMode }"
              title="网页壳模式：接管站内点击（静态站点推荐；SPA 请保持关闭）"
              @click="toggleShellMode"
            >壳模式：{{ shellMode ? '开' : '关' }}</button>
            <button
              v-if="cur && !embeddedAvailable()"
              class="iab-btn" :class="{ on: remoteOn }" :disabled="remoteBusy"
              title="远程浏览器（POC）：页面在服务端 Chromium 里跑，可点击、SPA 正常"
              @click="remoteOn ? stopRemote() : startRemote()"
            >{{ remoteBusy ? `启动中 ${remoteWaitSec}s` : remoteOn ? '远程：开' : '远程浏览' }}</button>
            <button
              v-if="cur && remoteOn" class="iab-btn"
              :title="remoteQuality === 'hd' ? '当前高清（1280×800）· 点击切「流畅」省带宽' : '当前流畅（960×600）· 点击切「高清」'"
              @click="toggleRemoteQuality"
            >画质：{{ remoteQuality === 'hd' ? '高清' : '流畅' }}</button>
            <button
              v-if="cur && remoteOn" class="iab-btn" :disabled="remoteMediaBusy"
              title="远程画面没有声音：这里把页内媒体直链交给本机播放器出声"
              @click="openRemoteSound"
            >{{ remoteMediaBusy ? '…' : '🔉 本机播' }}</button>
            <button v-if="cur && remoteOn" class="iab-btn" title="复制远程页面里选中的文字到本机剪贴板" @click="remoteCopy">复制选区</button>
            <button v-if="cur && remoteOn" class="iab-btn" title="把本机剪贴板文字粘贴到远程页面" @click="remotePaste">粘贴文字</button>
            <button
              v-if="cur && useView" class="iab-btn" :disabled="sniffing"
              title="嗅探本页媒体（真视图下浮层会被原生层盖住，故入口在工具条）"
              @click="sniffHere"
            >{{ sniffing ? '…' : '🎬 嗅探媒体' }}</button>
            <button v-if="cur" class="iab-btn" title="用本机真浏览器打开（需要浏览器 Cookie 的源用这个）" @click="emit('open-external', cur)">
              本机浏览器 ↗
            </button>
          </div>
        </div>
        <button class="iab-btn" title="关闭（Esc）" @click="emit('close')">✕</button>
      </div>
      <div v-if="err" class="iab-err">{{ err }}</div>
      <!-- `#568` 站点定制编辑器（与本组件同一页面地址） -->
      <SiteCustomizeDialog
        v-if="siteDlgOpen"
        :url="cur"
        :current="siteCfg"
        :title="shownTitle"
        :html="inlineHtml ?? ''"
        :source-id="props.sourceId ?? ''"
        @close="siteDlgOpen = false"
        @saved="siteCfg = $event"
      />
      <!-- `#975` 启动占位：冷启动 Chromium 实测 41.5s，期间必须让用户看到「在动」 -->
      <div v-if="remotePending && !remoteOn" class="iab-frame iab-remote-wait" data-iab-remote-wait>
        <div class="spinner"></div>
        <div>正在启动远程浏览器… 已 {{ remoteWaitSec }}s</div>
        <div class="dim">首次启动可能要 30~60s（服务端 Chromium 冷启动），之后就快了</div>
      </div>
      <!-- `#453` 真浏览器 view：占位元素只提供位置与尺寸，真浏览器由主进程挂在这块区域上 -->
      <!-- 远程浏览器（POC）：服务端 Chromium 截图 + 输入转发（放在链首，优先于其它通路） -->
      <div v-if="remoteOn" class="iab-frame iab-remote">
        <div class="iab-remote-body">
          <canvas
            ref="remoteCanvas" class="iab-remote-canvas" tabindex="0"
            @click="remoteClick" @wheel="remoteWheel" @keydown="remoteKey"
            @contextmenu.prevent="remoteRightClick"
          ></canvas>
          <div v-if="remotePlay || remoteMediaHint" class="iab-lp" data-iab-localplay>
            <div class="iab-lp-head">
              <b>本机播放（远程画面无声音）</b>
              <span style="flex: 1"></span>
              <button class="iab-btn" title="关闭" @click="remotePlay = ''; remoteMediaHint = ''">✕</button>
            </div>
            <video v-if="remotePlay" class="iab-lp-v" :src="remotePlay" controls autoplay playsinline />
            <div v-if="remoteMediaHint" class="iab-lp-hint">{{ remoteMediaHint }}</div>
            <div v-if="remoteMedia.length > 1" class="iab-lp-alt">
              <button v-for="m in remoteMedia" :key="m.url" class="iab-btn" :class="{ on: remotePlay === m.url }"
                @click="remotePlay = m.url">{{ m.label }}</button>
            </div>
          </div>

          <div v-if="remoteDownloads.length" class="iab-dl">
            <span v-for="f in remoteDownloads.slice(-3)" :key="f.name" class="iab-dl-item">
              <a :href="downloadHref(f.name)" :download="f.name" target="_blank" rel="noopener noreferrer">⬇ {{ f.name }}</a>
              <span class="sz">{{ Math.max(1, Math.round(f.size / 1024)) }}KB</span>
            </span>
          </div>
          <div v-if="hoverTip || remoteFilePick || remoteHover" class="iab-hover">
            <template v-if="hoverTip">{{ hoverTip }}</template>
            <template v-else-if="remoteFilePick">
              页面请求上传文件：
              <button type="button" class="iab-hover-btn" @click="remoteFileInput?.click()">选择文件…</button>
            </template>
            <template v-else>{{ remoteHover }}</template>
          </div>
          <input ref="remoteFileInput" type="file" class="iab-ime" @change="onRemoteFile" />
          <!-- 中文输入法承接框：不可见，只收 IME 提交结果（见 remoteImeInput） -->
          <input
            ref="remoteIme" class="iab-ime" type="text" autocomplete="off"
            @input="remoteImeInput" @compositionend="remoteImeInput"
          />
        </div>
      </div>
      <div v-else-if="useView" ref="host" class="iab-frame iab-host"></div>
      <!-- ⚠️ 两种 sandbox 是有意不同的（回落通路，行为与 #453 之前一致）：
           · srcdoc（**源作者可控的 HTML**）⇒ 不能给 allow-same-origin，否则它能读到本应用的
             DOM/localStorage（正文壳层同理，见 ReaderOverlay 的 `.rd-html-frame`）；
           · src（真实站点）⇒ 给 allow-same-origin 让 cookie/存储按站点原生走，
             但**不给** allow-top-navigation ⇒ 站点无法把整个应用导航走。
           ★ **`allow-popups` 只在桌面端给、浏览器端不给**（用户 2026-12-06 最终口径）：
             跨域 iframe 的 DOM 读不到 ⇒ `<a target="_blank">` / `window.open` 无法代点。
             桌面端有主进程桥（`yuedu:inapp-scope`）：给 `allow-popups` 让请求走到
             `setWindowOpenHandler`，命中「当前应用内浏览的 host」就**转回界面在**同一页打开
             （`onInAppOpen` ⇒ `goTo`），不再跳系统浏览器。
             ⚠️ **仍不给 `allow-popups-to-escape-sandbox`**（那会把页面丢进用户的日常浏览器）。
             ⚠️ 浏览器端（无桥）保持不给：给了只会新开标签页 —— 与「留在 Web 内」冲突，
                这类链接点了仍无反应，需要真浏览器请用「本机 ↗」。
             曾试过「一律改同源壳层」来接管点击：站内 tab 变成整页重取（实测 9 秒）、SPA 直接白屏 ⇒ 已回滚。 -->
      <iframe
        v-else-if="src"
        ref="webFrame"
        :key="'src-' + nonce"
        class="iab-frame"
        :src="src"
        :sandbox="embeddedAvailable() ? 'allow-scripts allow-forms allow-downloads allow-modals allow-same-origin allow-popups' : 'allow-scripts allow-forms allow-downloads allow-modals allow-same-origin'"
        referrerpolicy="no-referrer"
        title="内置浏览器"
      ></iframe>
      <iframe
        v-else-if="doc"
        ref="webFrame"
        :key="'doc-' + nonce"
        class="iab-frame"
        :srcdoc="doc"
        sandbox="allow-scripts allow-popups allow-forms allow-presentation"
        referrerpolicy="no-referrer"
        title="源内联页面"
      ></iframe>
      <div v-else class="iab-empty">（没有可显示的地址）</div>
      <!-- 挂起遮罩：浮层（导入/播放器/站点定制）打开期间把内容整块盖住，
           避免"页面还露在对话框旁边/下面"（用户 2026-12-07 截图） -->
      <div v-if="suspended" class="iab-suspend">
        <div class="iab-suspend-tip">已暂停当前网页，关闭对话框后回到这里</div>
      </div>
      <div v-if="shellDocLoading" class="iab-loading">壳模式取页中…（慢页最多等 25 秒；失败只影响这一页）</div>
      <!-- 用户 2026-12-06：嗅探入口抽成共享组件（与阅读页同一枚「嗅」徽标）
           ⚠️ 桌面端真视图是**原生层**，会盖住 HTML 浮层 ⇒ 此时把入口放到工具条（useView 分支）。 -->
      <SniffBadge v-if="cur && !useView" :busy="sniffing" @click="sniffHere" />
    </div>
  </div>
</template>

<style scoped>
.iab-btn.on { color: var(--brand); border-color: var(--brand); }
/* 挂起时内容整体隐藏（真视图已被 detach；iframe/canvas 用 visibility 收掉，不破坏布局） */
.iab-mask.suspended .iab-frame { visibility: hidden; }
.iab-suspend {
  position: absolute; left: 0; right: 0; top: 52px; bottom: 0; z-index: 5;
  display: flex; align-items: center; justify-content: center;
  background: var(--bg);
}
.iab-suspend-tip { font-size: 12.5px; color: var(--muted); }
.iab-remote { display: flex; flex-direction: column; background: #1b1b1b; overflow: hidden; }
/**
 * `#975` 远程浏览器启动占位（冷启动实测 41.5s）：白屏改成一屏「在动」的提示，
 * 避免用户以为按钮点空。`.dim` 用二级色，主行给秒表。
 */
.iab-frame.iab-remote-wait {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px;
  background: #1b1b1b; color: #e6e6e6; font-size: 13px; text-align: center; padding: 24px;
}
.iab-frame.iab-remote-wait .dim { color: #9a9a9a; font-size: 12px; }
.iab-frame.iab-remote-wait .spinner {
  width: 22px; height: 22px; border-radius: 50%;
  border: 2px solid #4a4a4a; border-top-color: #4ea1ff; animation: iabSpin 0.9s linear infinite;
}
@keyframes iabSpin { to { transform: rotate(360deg); } }
.iab-remote-body { flex: 1 1 auto; display: flex; align-items: flex-start; justify-content: center; overflow: hidden; position: relative; }
.iab-remote-canvas { max-width: 100%; max-height: 100%; height: auto; cursor: pointer; }
/* 悬停链接状态条（远程模式）：服务端注入脚本上报，等价浏览器左下角提示 */
.iab-dl {
  position: absolute; left: 0; right: 0; bottom: 20px; padding: 3px 8px; z-index: 4;
  display: flex; gap: 10px; flex-wrap: wrap;
  background: rgba(0, 0, 0, 0.55); color: #d6d9de; font-size: 11.5px;
}
.iab-dl-item a { color: #9ecbff; text-decoration: none; }
.iab-dl-item a:hover { text-decoration: underline; }
.iab-dl-item .sz { color: #8b94a3; margin-left: 4px; }
.iab-hover-btn {
  background: rgba(255, 255, 255, 0.16); color: #e8eaed; border: 0; border-radius: 5px;
  padding: 1px 6px; font-size: 11.5px; cursor: pointer; margin-left: 4px; pointer-events: auto;
}
.iab-hover {
  position: absolute; left: 0; right: 0; bottom: 0; padding: 2px 8px; font-size: 11.5px;
  background: rgba(0, 0, 0, 0.62); color: #d6d9de; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  z-index: 4;
}
/* 多标签条 */
/* IME 承接框：视觉上不可见，但必须可聚焦（否则输入法不弹） */
.iab-ime { position: absolute; left: 0; bottom: 0; width: 1px; height: 1px; opacity: 0; border: 0; padding: 0; }
.iab-loading {
  position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
  padding: 10px 14px; border-radius: var(--r); background: var(--bg-1);
  border: 1px solid var(--border-strong); font-size: 12.5px; color: var(--text-1); z-index: 3;
}
.iab-mask {
  position: fixed; inset: 0;
  /**
   * 用户 2026-12-07：「出现时加蒙版 + 高斯模糊，和详情页那个效果一样」。
   * 与 `VDetailOverlay .vd-mask` / `ReaderOverlay .se-mask-detail` 同一套：50% 压暗 + blur(10px)。
   */
  background: rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  display: flex; align-items: center; justify-content: center; z-index: 70;
}
.iab {
  position: relative; /* SniffBadge / 链接面板以它为定位基准（否则飘到主界面右下角） */
  /* 用户 2026-12-07：窄了（agedm 等宽页面右侧 overflow）⇒ 宽度 +50%（920 → 1380），高度同步放大 */
  width: min(1380px, 96vw); height: min(88vh, 820px); background: var(--bg);
  display: flex; flex-direction: column; overflow: hidden;
}
/* `#583` 源面板半宽（920 → 460；窄屏仍按 94vw 自适应） */
.iab.iab-compact { width: min(460px, 94vw); }
.iab-bar { display: flex; align-items: center; gap: 6px; padding: 8px 10px; border-bottom: 1px solid var(--line); flex-wrap: nowrap; }
.iab-title { flex: 0 1 auto; min-width: 0; font-size: 12.5px; color: var(--muted); max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* `#1079` 工具条收拢：窄窗（段评页那种长标题）不再把「关闭」挤出屏幕 */
.iab-more-wrap { position: relative; flex: 0 0 auto; }
.iab-more {
  position: absolute; right: 0; top: calc(100% + 6px); z-index: 30;
  display: flex; flex-direction: column; gap: 4px; min-width: 150px; padding: 6px;
  background: var(--bg-1, var(--bg)); border: 1px solid var(--border-strong, var(--line));
  border-radius: 8px; box-shadow: 0 10px 28px rgba(0, 0, 0, 0.35);
}
.iab-more .iab-btn { width: 100%; text-align: left; white-space: nowrap; }
.iab-btn {
  flex: 0 0 auto; background: none; border: 1px solid var(--line); color: inherit;
  border-radius: 6px; padding: 3px 9px; font-size: 12.5px; cursor: pointer;
}
.iab-btn:disabled { opacity: 0.4; cursor: default; }
.iab-url {
  flex: 1 1 auto; min-width: 0; background: var(--bg-soft, rgba(127, 127, 127, 0.08));
  border: 1px solid var(--line); border-radius: 6px; padding: 4px 8px;
  font-size: 12.5px; color: inherit;
}
.iab-err { padding: 8px 12px; color: #e06c75; font-size: 12.5px; }
.iab-frame { flex: 1 1 auto; width: 100%; border: 0; background: #fff; }
/* 真 view 的占位：透明即可 —— 真浏览器由主进程画在这块区域上 */
.iab-host { min-height: 0; background: transparent; }
.iab-empty { flex: 1 1 auto; display: flex; align-items: center; justify-content: center; color: var(--muted); font-size: 13px; }

/* `#973` 本机播放面板：钉在右下，不遮挡远程画面主体 */
.iab-lp {
  position: absolute; right: 12px; bottom: 12px; z-index: 5; width: min(360px, 46vw);
  background: var(--bg-1); border: 1px solid var(--border-strong); border-radius: 10px;
  box-shadow: 0 8px 24px rgba(0,0,0,.35); overflow: hidden;
}
.iab-lp-head { display: flex; align-items: center; gap: 6px; padding: 6px 8px; font-size: 12px; color: var(--text-1); }
.iab-lp-v { display: block; width: 100%; max-height: 200px; background: #000; }
.iab-lp-hint { padding: 8px 10px; font-size: 12px; color: var(--muted); }
.iab-lp-alt { display: flex; flex-wrap: wrap; gap: 6px; padding: 6px 8px; }
</style>
