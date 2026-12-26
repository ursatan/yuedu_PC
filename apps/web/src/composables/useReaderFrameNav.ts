import { computed, ref } from 'vue';
import type { ComputedRef } from 'vue';
import { fetchWebPage } from '../utils/web-doc';
import { toast } from '../toast';

/* ════════════════════════════════════════════════════════════════════════
 * `#335` / `#336` **页内导航（「极简浏览器」）状态机** —— 从 `ReaderOverlay.vue`
 * 原样搬出（批 R13 B 块，行为一字未改）。
 *
 * 为什么阅读页需要一个导航栈：用户实测两条 —— ① 阅读页里点链接 ⇒ 跳**系统浏览器新标签**，
 * 人被带离阅读器；② 就算页内打开了也**没有返回的路**。上游 `ReadRssActivity` 是 WebView ⇒
 * 点击就在同一个 WebView 里前进/后退。壳层（`utils/html-shell.ts` 的 `buildNavBridge`）
 * 负责把跳转拦下来报给宿主，这里负责「真的换页 + 记住来路」。
 *
 * ★ 栈的第 0 项是**本章正文自身**（不是一次跳转）⇒ 返回到底就是回到文章本身。
 *
 * ## ⚠️ 位置纪律（`#374`，2026-10-09 真浏览器实证的 TDZ 崩溃）
 * 本 composable 的**调用点**必须整体位于 `htmlDoc` / `rawChapterHtml` 之后、且在
 * `navSniffMedia`（`frameDoc` 的消费者）与 `watch(sniffUrl)` 之前 —— 与原 NAV 区块在
 * `ReaderOverlay.vue` 里的位置完全一致。原因：`watch(sniffUrl)` 建立时会**立即求值一次**
 * getter（非 immediate 分支也要拿 oldValue），此刻还是 setup 同步段，getter 链
 * `sniffUrl → navSniffMedia → navIdx/frameDoc/curNavUrl` 若有任何一个 const 尚未声明，
 * 就是 `ReferenceError: Cannot access ... before initialization` ⇒ 渲染树中断 ⇒
 * 整个阅读浮层（.se-mask）静默消失。
 * ⇒ 本文件**不自持** setup 期副作用（没有 `watch` / `onMounted`），只有 ref/computed 与动作；
 *    `watch(frameDoc → liveSniff 清空)` 仍留在组件里 `frameDoc` 之后。
 * ════════════════════════════════════════════════════════════════════════ */

export interface NavEntry {
  url: string;
  title: string;
  /** 补好壳的文档（喂 iframe） */
  doc: string;
  /**
   * `#574` 站点原始 HTML（不补壳）—— 站点定制弹窗的「HTML 源码」栏用它。
   * 与 `doc` 同一次取页拿到（见 `fetchWebPage`），不额外再请求一遍。
   */
  raw: string;
}

/** 本块从书源状态里真正读到的字段（只读，不写） */
export interface ReaderFrameNavBook {
  sourceId?: string | null;
  chapter?: { htmlBaseUrl?: string | null; title?: string | null } | null;
}

export interface ReaderFrameNavDeps {
  /** 书源状态（只取 `sourceId` 与当前章的 `htmlBaseUrl` / `title`） */
  r: ReaderFrameNavBook;
  /** 本章正文补好壳的文档（`buildHtmlDoc` 的结果）—— 没跳转时的 srcdoc */
  htmlDoc: ComputedRef<string>;
  /** 本章正文的**原始** HTML（未补壳、未做阅读模式变换）—— 站点定制左栏的栈底内容 */
  rawChapterHtml: ComputedRef<string>;
}

export function useReaderFrameNav({ r, htmlDoc, rawChapterHtml }: ReaderFrameNavDeps) {
const navStack = ref<NavEntry[]>([]);
const navIdx = ref(0);
const navLoading = ref(false);
const navErr = ref('');

/** 实际喂给 iframe 的文档：没跳转过 ⇒ 本章正文；跳转过 ⇒ 栈里当前这一页 */
const frameDoc = computed(() => navStack.value[navIdx.value]?.doc ?? htmlDoc.value);
/** 当前页地址（第 0 项可能是正文，没有 url ⇒ 这时不显示地址、也不给「重新加载」） */
const curNavUrl = computed(() => String(navStack.value[navIdx.value]?.url ?? ''));
/**
 * `#574` 站点定制弹窗左栏显示的源码：
 *  · 页内导航过（`navIdx > 0`）⇒ 当前那一页的**原始 HTML**（`navGo` 同一次取页带回来的 `raw`）；
 *  · 栈底 / 没导航过 ⇒ 本章正文的原始 HTML。
 * ⚠️ 不能用 `frameDoc`：那是**补过壳**的文档（含我们注入的脚本与样式）。
 */
const customizeHtml = computed(() =>
  navIdx.value > 0 ? String(navStack.value[navIdx.value]?.raw ?? '') : rawChapterHtml.value,
);

function resetNav(): void {
  navStack.value = [];
  navIdx.value = 0;
  navErr.value = '';
}
/** 首次跳转前把「本章正文」压成第 0 项（它是返回链的终点，不能是空栈） */
function seedNav(): void {
  if (navStack.value.length) return;
  navStack.value = [{
    url: String(r.chapter?.htmlBaseUrl ?? ''),
    title: String(r.chapter?.title ?? ''),
    doc: htmlDoc.value,
    raw: rawChapterHtml.value,
  }];
  navIdx.value = 0;
}

async function navGo(url: string): Promise<void> {
  if (!/^https?:\/\//i.test(url)) return;
  navLoading.value = true;
  navErr.value = '';
  try {
    const page = await fetchWebPage(url, String(r.sourceId ?? ''));
    seedNav();
    const stack = navStack.value.slice(0, navIdx.value + 1);
    stack.push({ url, title: url, doc: page.doc, raw: page.raw });
    navStack.value = stack;
    navIdx.value = stack.length - 1;
  } catch (e) {
    // 兜底必须留痕（铁律 3）：跳转失败要让用户看见，而不是「点了没反应」
    navErr.value = String(e instanceof Error ? e.message : e);
    toast('页内跳转失败：' + navErr.value, 'error');
  } finally {
    navLoading.value = false;
  }
}
function navBack(): void {
  if (navIdx.value <= 0) return;
  navIdx.value -= 1;
}
function navForward(): void {
  if (navIdx.value >= navStack.value.length - 1) return;
  navIdx.value += 1;
}
async function navReload(): Promise<void> {
  const e = navStack.value[navIdx.value];
  if (!e?.url) return;
  navLoading.value = true;
  navErr.value = '';
  try {
    const page = await fetchWebPage(e.url, String(r.sourceId ?? ''));
    const stack = navStack.value.slice();
    stack[navIdx.value] = { ...e, doc: page.doc, raw: page.raw };
    navStack.value = stack;
  } catch (err2) {
    navErr.value = String(err2 instanceof Error ? err2.message : err2);
    toast('重新加载失败：' + navErr.value, 'error');
  } finally {
    navLoading.value = false;
  }
}

  return {
    navStack, navIdx, navLoading, navErr,
    frameDoc, curNavUrl, customizeHtml,
    resetNav, navGo, navBack, navForward, navReload,
  };
}
