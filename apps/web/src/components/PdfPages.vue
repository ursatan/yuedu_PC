<script setup lang="ts">
/**
 * PDF 页渲染器（`#212` Step4）
 *
 * ## 它解决什么
 * 本仓的 PDF 通路是**前端渲染**（见 `core/local-book/pdf.ts` 顶部注释）：服务端只数页数、
 * 切章，并把整本 PDF 经 `/api/local-looks/file` 交给前端；真正把某页画出来要靠 `pdfjs-dist`。
 * 这个组件就是那个「画」的落点。
 *
 * ## 为什么单独一个组件（而不是塞进 ReaderOverlay 的漫画分支）
 * ① 漫画分支是 `<img src=…>`（浏览器自己解码）；PDF 页是 canvas 绘制 —— 两条通路
 *    **渲染机制完全不同**，硬塞会让那个分支同时长两种逻辑。
 * ② `pdfjs-dist` 是**懒加载**的（`import()`）：不打开 PDF 的用户不该为它付 1MB 的包体。
 *    单独组件让 `import()` 的边界清清楚楚。
 *
 * ## 与阅读器的接线
 * `ReaderOverlay` 见到某章 `paragraphs` 全是 `/api/local-looks/pdf-page?…` 前缀 ⇒ 走本组件，
 * 并把 `page` 参数解析出来传进来（`bookUrl` 用于取整本 PDF）。
 */

import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';

const props = defineProps<{
  /** 整本 PDF 的取数地址（`/api/local-looks/file?bookUrl=…`） */
  fileUrl: string;
  /** 本章要渲染的页码（0 基，升序） */
  pages: number[];
  /** 单页渲染宽度上限（px）；`0` = 跟随容器宽度 */
  maxWidth?: number;
}>();

const host = ref<HTMLElement | null>(null);
/** 每页的状态：绘制中 / 完成 / 失败（失败带原因，铁律 3） */
type PageState = { status: 'loading' | 'ok' | 'err'; error?: string };
const states = ref<PageState[]>([]);
/** 已绘制完成的 canvas（`shallowRef`：canvas 元素不需要深层响应式） */
const canvases = shallowRef<(HTMLCanvasElement | null)[]>([]);

/** pdf.js 文档句柄（复用 —— 翻章时同一本文档不该重复下载/解析） */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let doc: any = null;
let loadSeq = 0;
/** 缓存：服务端返回的 ETag 变了（重新导入同一本书）要重取 */
let loadedFileUrl = '';

/**
 * 懒加载 pdfjs。
 *
 * ⚠️ worker 必须显式指定：pdf.js 默认会去推断 worker 地址，Vite 打包后那个路径不存在
 *   ⇒ 会退化成「主线程解析」（用户看到长卡顿）或直接报错。用 `?url` 让 Vite 把 worker
 *   当静态资源发出去，再把它的 URL 交给 pdf.js。
 * ⚠️ 版本号必须与 `pdfjs-dist` 的 `version` **完全一致**，否则 pdf.js 会以
 *   「版本不匹配」拒载 worker（它会抛一个不太好懂的错）。
 */
async function getPdfjs() {
  const [lib, workerSrc] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  const mod = lib as unknown as { GlobalWorkerOptions: { workerSrc: string }; getDocument: (o: unknown) => unknown; version: string };
  mod.GlobalWorkerOptions.workerSrc = (workerSrc as { default: string }).default;
  return mod;
}

async function ensureDoc(): Promise<unknown> {
  if (doc && loadedFileUrl === props.fileUrl) return doc;
  const pdfjs = await getPdfjs();
  if (doc) {
    try {
      await doc.destroy();
    } catch {
      /* 销毁失败无所谓 */
    }
    doc = null;
  }
  doc = await (pdfjs as { getDocument: (o: unknown) => { promise: Promise<unknown> } }).getDocument({
    url: props.fileUrl,
    // 逐页请求（`range` 端点是 Fastify 静态文件，未开 range ⇒ 整本取；这里不启用 range 分块）
    disableAutoFetch: false,
  }).promise;
  loadedFileUrl = props.fileUrl;
  return doc;
}

/** 把所有页都排上「加载中」，然后逐页画（串行 —— 一页几十 MB 的位图并发会打爆内存） */
async function render(): Promise<void> {
  const seq = ++loadSeq;
  const pages = props.pages;
  states.value = pages.map(() => ({ status: 'loading' as const }));
  canvases.value = pages.map(() => null);
  let d: unknown;
  try {
    d = await ensureDoc();
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    states.value = pages.map(() => ({ status: 'err' as const, error: `打不开 PDF：${msg}` }));
    return;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdf = d as any;
  for (let i = 0; i < pages.length; i++) {
    // 组件已被卸载 / 已换章 ⇒ 停（避免把 canvas 画到一个已经不存在的 DOM 上）
    if (seq !== loadSeq) return;
    const pageNo = pages[i]! + 1; // pdf.js 的页号是 1 基
    try {
      const page = await pdf.getPage(pageNo);
      if (seq !== loadSeq) return;
      const containerW = host.value?.clientWidth || 800;
      const cap = props.maxWidth && props.maxWidth > 0 ? props.maxWidth : containerW;
      const base = page.getViewport({ scale: 1 });
      // 渲染精度跟设备像素比走（否则高清屏上字发虚）
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const scale = (cap / base.width) * dpr;
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = '100%';
      canvas.style.height = 'auto';
      canvas.className = 'pdf-page-canvas';
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('浏览器不支持 canvas 2d');
      await page.render({ canvasContext: ctx, viewport }).promise;
      if (seq !== loadSeq) return;
      canvases.value = canvases.value.map((c, k) => (k === i ? canvas : c));
      states.value = states.value.map((s, k) => (k === i ? { status: 'ok' as const } : s));
      page.cleanup?.();
    } catch (e) {
      if (seq !== loadSeq) return;
      const msg = String((e as Error)?.message ?? e);
      states.value = states.value.map((s, k) => (k === i ? { status: 'err' as const, error: `第 ${pageNo} 页渲染失败：${msg}` } : s));
    }
  }
}

watch(() => [props.fileUrl, props.pages.join(',')], () => void render(), { immediate: true, flush: 'post' });

onBeforeUnmount(() => {
  loadSeq++;
  try {
    doc?.destroy?.();
  } catch {
    /* 忽略 */
  }
  doc = null;
});

const anyErr = computed(() => states.value.find((s) => s.status === 'err')?.error ?? '');
</script>

<template>
  <div ref="host" class="pdf-pages">
    <div v-for="(st, i) in states" :key="i" class="pdf-page" :class="st.status">
      <!-- 每页一个槽：画好后把 canvas 挂进来（v-if + ref 的方式会丢 ctx，直接操作 DOM 槽） -->
      <div :ref="(el) => { const d = el as HTMLElement | null; if (d && canvases[i] && d.firstChild !== canvases[i]) { d.replaceChildren(canvases[i]!); } }" />
      <div v-if="st.status === 'loading'" class="pdf-page-load">
        <span class="rd-spin"></span>第 {{ pages[i]! + 1 }} 页渲染中…
      </div>
      <div v-else-if="st.status === 'err'" class="pdf-page-err">{{ st.error }}</div>
    </div>
    <p v-if="anyErr && states.every((s) => s.status !== 'ok')" class="pdf-hint">
      整个 PDF 都打不开 —— 文件可能不是有效的 PDF，或服务端上的原文件已丢失。
    </p>
  </div>
</template>

<style scoped>
.pdf-pages { display: flex; flex-direction: column; align-items: center; gap: 10px; width: 100%; }
.pdf-page { width: 100%; display: flex; flex-direction: column; align-items: center; background: #fff; }
.pdf-page.loading { min-height: 40vh; justify-content: center; background: transparent; }
.pdf-page-canvas { display: block; max-width: 100%; }
.pdf-page-load { display: flex; align-items: center; gap: 8px; opacity: 0.75; font-size: 13px; padding: 24px 0; }
.pdf-page-err { color: #c0392b; font-size: 13px; padding: 16px; text-align: center; }
.pdf-hint { opacity: 0.7; font-size: 12px; margin-top: 8px; }
</style>
