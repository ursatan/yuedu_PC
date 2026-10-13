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
 * ## 两种渲染路径
 *  · `data:text/html[;base64],…`（源作者内联的整页 HTML）⇒ 我们**自己解码**后交 `buildHtmlDoc`
 *    （无条件注入壳层导航桥 + 存储垫片）再 `srcdoc` 渲染 ⇒ 导入链接可点（见 `utils/data-url.ts`）。
 *  · `http(s)://…` ⇒ `src` 直连（cookie/存储按站点原生走，只加 sandbox 去掉 top 导航权）。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import { buildHtmlDoc } from '../utils/html-shell';
import { dataUrlHtml } from '../utils/data-url';
import { dispatchSchemeImport } from '../utils/scheme-import';

const props = defineProps<{
  /** 初始地址（父组件用 `v-if` 控制挂载 ⇒ 挂载即打开） */
  url?: string;
  /** 标题（显示在工具条左侧） */
  title?: string;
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

const cur = computed(() => stack.value[idx.value] ?? '');
/** `data:` 内联页 ⇒ 解码后的 HTML（null = 走 src 直连） */
const inlineHtml = computed(() => dataUrlHtml(cur.value));
const doc = computed(() => (inlineHtml.value == null ? '' : buildHtmlDoc(inlineHtml.value)));
const src = computed(() => (inlineHtml.value != null ? '' : cur.value));

function goTo(url: string, push = true): void {
  const u = String(url ?? '').trim();
  if (!u) return;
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
  if (idx.value > 0) {
    idx.value--;
    input.value = cur.value;
    nonce.value++;
  }
}
function forward(): void {
  if (idx.value < stack.value.length - 1) {
    idx.value++;
    input.value = cur.value;
    nonce.value++;
  }
}
function reload(): void {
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
  const n = (e.data as { yueduNav?: { url?: string; kind?: string } } | null)?.yueduNav;
  const u = String(n?.url ?? '');
  if (!u) return;
  if (n?.kind === 'legado') {
    dispatchSchemeImport(u);
    return;
  }
  goTo(u);
}
function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') emit('close');
}

onMounted(() => {
  window.addEventListener('message', onMessage);
  window.addEventListener('keydown', onKey);
  goTo(String(props.url ?? ''));
});
onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage);
  window.removeEventListener('keydown', onKey);
});
// 同一会话内父组件换地址（如再点另一个按钮）
watch(
  () => props.url,
  (u) => {
    if (u && u !== cur.value) goTo(u);
  },
);
</script>

<template>
  <div class="iab-mask">
    <div class="iab">
      <div class="iab-bar">
        <span v-if="title" class="iab-title" :title="title">{{ title }}</span>
        <button class="iab-btn" :disabled="idx <= 0" title="后退" @click="back">←</button>
        <button class="iab-btn" :disabled="idx >= stack.length - 1" title="前进" @click="forward">→</button>
        <button class="iab-btn" :disabled="!cur" title="重新加载本页" @click="reload">⟳</button>
        <input
          v-model="input"
          class="iab-url"
          spellcheck="false"
          placeholder="http(s):// 或源内联的 data: 页面"
          @keydown.enter="submitUrl"
        />
        <button v-if="cur" class="iab-btn" title="用本机真浏览器打开（需要浏览器 Cookie 的源用这个）" @click="emit('open-external', cur)">
          本机 ↗
        </button>
        <button class="iab-btn" title="关闭（Esc）" @click="emit('close')">关闭</button>
      </div>
      <div v-if="err" class="iab-err">{{ err }}</div>
      <!-- ⚠️ 两种 sandbox 是有意不同的：
           · srcdoc（**源作者可控的 HTML**）⇒ 不能给 allow-same-origin，否则它能读到本应用的
             DOM/localStorage（正文壳层同理，见 ReaderOverlay 的 `.rd-html-frame`）；
           · src（真实站点）⇒ 给 allow-same-origin 让 cookie/存储按站点原生走，
             但**不给** allow-top-navigation ⇒ 站点无法把整个应用导航走。 -->
      <iframe
        v-if="src"
        ref="webFrame"
        :key="'src-' + nonce"
        class="iab-frame"
        :src="src"
        sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals allow-same-origin"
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
      <div class="iab-tip">
        应用内浏览器：源作者的「更新 / 发布页 / 仓库」这类页面在这里打开 —— 页面里的
        <b>导入书源</b> 按钮点了就生效（外部浏览器点了没用）。<br />
        需要<b>浏览器 Cookie</b> 的登录（源用 `startBrowserAwait` / 登录页型）请点「本机 ↗」：
        跨域站点的 Cookie 取不回服务端，只能由本机真浏览器登录后自动回传。
      </div>
    </div>
  </div>
</template>

<style scoped>
.iab-mask {
  position: fixed; inset: 0; background: rgba(0, 0, 0, 0.45);
  display: flex; align-items: center; justify-content: center; z-index: 70;
}
.iab {
  width: min(920px, 94vw); height: min(84vh, 760px); background: var(--bg);
  display: flex; flex-direction: column; overflow: hidden;
}
.iab-bar { display: flex; align-items: center; gap: 6px; padding: 8px 10px; border-bottom: 1px solid var(--line); }
.iab-title { flex: 0 0 auto; font-size: 12.5px; color: var(--muted); max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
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
.iab-empty { flex: 1 1 auto; display: flex; align-items: center; justify-content: center; color: var(--muted); font-size: 13px; }
.iab-tip { flex: 0 0 auto; padding: 8px 12px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; line-height: 1.6; }
</style>
