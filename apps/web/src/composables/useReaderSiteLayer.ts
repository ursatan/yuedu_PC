import { ref } from 'vue';
import type { Ref } from 'vue';

/**
 * `#377①` **站点浮层「对齐父页可见带」**（从 `ReaderOverlay.vue` 原样搬出）。
 *
 * ## 缺陷（用户实测）
 * yckceo 列表页「生成」弹层（layui `layer.open`）落在文档中段（`top≈2188px`，实测），
 * 用户必须**滚动**才看得到。根因见 `html-shell.ts` 的 `LAYER_FIX_CSS` 注释：
 * iframe 被撑到内容全高 ⇒ 子文档 `innerHeight` = 全高 ⇒ 站点用文档高算的居中必然错位。
 *
 * ## 父页侧：算「iframe 自身视口里，可见带顶部在哪」并回灌
 * 子文档里 `position:fixed` 的浮层，其 `top` 是**相对 iframe 自身盒子**（被撑到内容全高）
 * 的坐标，不是相对父页可见窗口。所以要把「可见带顶部」换算进**同一个坐标系**：
 *
 *   iframe 顶边相对可见带顶的距离 `bandRelTop = frameRect.top - scrollerRect.top`
 *   ⇒ 要让浮层落在可见带内 `MARGIN` 处，桥里 `T` 必须满足 `bandRelTop + T = MARGIN`
 *   ⇒ `T = MARGIN - bandRelTop`（钳到 ≥0）
 *
 * 全程不用 `scrollTop`（`bandRelTop` 已含滚动效应）⇒ 滚动中/滚动后都自动正确。
 *
 * ⚠️ 用户 2026-10-09 修正：「**不是**固定到视口中间，是弹出时在**页面上方**、滚动条还没滚动
 *   时的视口内，无需固定」⇒ 目标位置 = 可见带**顶部偏内一点**（MARGIN），不做垂直居中。
 * ⚠️ 只在**真的出现过浮层**后回灌（`yueduLayer` 报文触发）—— 不给所有页面加噪声。
 *
 * ★ 串扰防护（`#444`）留在组件的报文入口：只有**本组件的正文 iframe**发来的报文
 *   才会走到本组（见 `onHtmlFrameMessage` 的 `e.source` 校验）。
 */

export interface ReaderSiteLayerDeps {
  /** 正文滚动容器 `.se-body`（可见带顶的基准） */
  pageBodyEl: Ref<HTMLElement | null>;
}

/** 浮层目标位置：可见带顶往下留白（避免贴边 + 让过站点自己的带动画） */
const LAYER_MARGIN = 28;

export function useReaderSiteLayer(deps: ReaderSiteLayerDeps) {
  const { pageBodyEl } = deps;

  /** 浮层出现标记：只有真出现过浮层才在滚动时回灌（不给所有页面加噪声） */
  const layerSeen = ref(false);

  function pushLayerViewportTop(): void {
    const scroller = pageBodyEl.value;
    const frame = scroller?.querySelector<HTMLIFrameElement>('.rd-html-frame');
    if (!frame?.contentWindow || !scroller) return;
    // 可见带顶（`.se-body` 盒子顶）与 iframe 顶都在屏幕坐标系里量，差即「iframe 顶边相对可见带顶」
    const bandRelTop = frame.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    const vpTop = Math.max(0, Math.round(LAYER_MARGIN - bandRelTop));
    try {
      frame.contentWindow.postMessage({ yueduVpTop: vpTop }, '*');
    } catch {
      /* 跨域/已卸载：静默（退回 CSS 兜底 0） */
    }
  }

  /**
   * 首次（或再次）收到 `yueduLayer` 报文：标记「出现过浮层」并立刻回灌一次。
   *
   * ⚠️ 只推一次不够：弹层出现瞬间 iframe 可能仍在重排（内容撑高 ⇒ frameTop 变了）
   * ⇒ 用一串延迟重推追平布局落定（`setTimeout` 里再量一次真几何）；用户「无需固定」
   *   ⇒ 不做常驻轮询，这几次落定后即止。
   */
  function onLayerSeen(): void {
    layerSeen.value = true;
    pushLayerViewportTop();
    for (const delay of [120, 360, 800]) window.setTimeout(pushLayerViewportTop, delay);
  }

  /**
   * 正文每次滚动：浮层出现过就按新几何重推（`T = MARGIN - bandRelTop`）。
   * 没出现过浮层的页面**零开销**（不量 DOM、不发报文）。
   */
  function syncLayerOnScroll(): void {
    if (layerSeen.value) pushLayerViewportTop();
  }

  return { layerSeen, pushLayerViewportTop, onLayerSeen, syncLayerOnScroll };
}
