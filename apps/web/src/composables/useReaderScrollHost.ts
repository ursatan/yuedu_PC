import type { ComputedRef, Ref } from 'vue';

/**
 * `#224` **正文格（`.se-body`）的滚动总回调**（批 R10：从 `ReaderOverlay.vue` 原样搬出）。
 *
 * 搬出的是「一次正文滚动要顺带做的四件事」这一整段胶水：
 *  ① 收起两个文字菜单（右键 / 划词）—— 它们都是光标/选区锚定的，滚了就失去语境；
 *  ② `#377①` 站点浮层回灌（浮层出现过才推，见 `useReaderSiteLayer`）；
 *  ③ `#251`「向下滚过 40px」判据（读正文格自己的 `scrollTop`）；
 *  ④ `#833` / `#841` 与进度更新**同一帧**（一帧至多一次几何判定）。
 *
 * ## 为什么与 `onPanelScroll` 分开
 * 判据不同：容器滚动（`.se-scroll`）⇒ 纵向位置变了 ⇒ 判「向下滚过没有」；
 * 列滚动（`.se-body`）⇒ 横向位置变了 ⇒ 判「翻到第几页」。
 * 合成一个函数会互相覆盖状态（这正是 `#231` 页眉闪烁那类反馈环的来源）。
 *
 * ## ★ 刻意**不**做的事（R9 §8 的建议，本轮明确不做）
 * 不把「进度节流」与「滚动节流」合成一个新闸门：节流仍完全在 `useReaderProgress` 的
 * `progressRaf` 里 —— 本组只负责「把回调塞进那一帧」，与搬之前逐字相同。
 *
 * ## 依赖为什么用 getter / ComputedRef 混着传
 * `ctxMenuOpen` / `hideCtxMenu` / `selMenuOpen` / `hideSelMenu` 在组件里的**声明位置都比本组靠后**
 * （`useReaderTextMenu` / `useReaderContextMenu` 反过来还要读 `pageBodyEl` 一类）⇒ 全部按**惰性**读，
 * 保持搬走前「函数体内才取值」的求值时机 —— 不在 setup 期提前读，也就不会撞 TDZ。
 *
 * 行为一字未改：菜单的关闭条件与顺序、浮层回灌的调用点、40px 阈值、分页模式的「直接结束」、
 * 以及同一帧里 `infOnScroll` → `comicOnScroll` 的先后，都与搬之前逐字相同。
 */
export interface ReaderScrollHostDeps {
  /** 正文格 `.se-body`（唯一滚动容器，`#251`） */
  bodyEl: () => HTMLElement | null;
  /** 分页几何是否真正生效（组件内 `pagedActive`） */
  pagedActive: ComputedRef<boolean>;
  /** 正文区是否已向下滚过 40px（页眉自动隐藏判据，在 `useReaderProgress` 里） */
  scrolledDown: Ref<boolean>;
  /** 一帧至多一次进度/几何判定（闸门在 `useReaderProgress`，本组只往里塞回调） */
  scheduleProgress: (onFrame?: () => void) => void;
  /** `#833` 无限滚动（与进度更新同一帧） */
  onInfiniteScroll: () => void;
  /** `#841` 漫画三章拼接的方向判定 + 交界交接（同一拍） */
  onComicScroll: () => void;
  /** `#377①` 站点浮层回灌（惰性调，见 `useReaderSiteLayer`） */
  syncLayerOnScroll: () => void;
  /** 右键菜单是否开着（惰性：`useReaderContextMenu` 声明在本组之后） */
  ctxMenuOpen: () => boolean;
  /** 收起右键菜单（惰性：同上） */
  hideCtxMenu: () => void;
  /** 划词菜单是否开着（惰性：`useReaderTextMenu` 声明在本组之后） */
  selMenuOpen: () => boolean;
  /** 收起划词菜单（惰性：同上） */
  hideSelMenu: () => void;
}

export function useReaderScrollHost(deps: ReaderScrollHostDeps) {
  const {
    bodyEl, pagedActive, scrolledDown, scheduleProgress,
    onInfiniteScroll, onComicScroll, syncLayerOnScroll,
    ctxMenuOpen, hideCtxMenu, selMenuOpen, hideSelMenu,
  } = deps;

  /**
   * `#224` 分页时列容器（`.se-body`）的横向滚动回调。
   *
   * 与 `onPanelScroll` 分开是因为**判据不同**：
   *  · 容器滚动（`.se-scroll`）⇒ 纵向位置变了 ⇒ 判「向下滚过没有」
   *  · 列滚动（`.se-body`）⇒ 横向位置变了 ⇒ 判「翻到第几页」
   * 合成一个函数里会互相覆盖状态（这正是 `#231` 页眉闪烁那类反馈环的来源）。
   */
  function onPageScroll(): void {
    const el = bodyEl();
    if (!el) return;
    // `#807`：右键菜单是光标锚定的，正文一滚就失去语境 ⇒ 直接收掉
    if (ctxMenuOpen()) hideCtxMenu();
    // `#815`：划词菜单同理（选区在滚出视口后就点不到了）—— 两种文字菜单的关闭条件必须一致
    if (selMenuOpen()) hideSelMenu();
    // `#377①` 站点浮层出现后：用户滚到哪，弹层就跟着待在**可见带中央**（回灌 iframe 坐标系 Y）
    syncLayerOnScroll();
    // ★ `#251` 滚动模式：`.se-body` 是**唯一**的滚动容器（`.se-scroll` 已 overflow:hidden）
    //   ⇒ 「向下滚过 40px」的判据改读正文格自己的 scrollTop。
    //   原来读 `.se-scroll` 的（`onPanelScroll` 里）—— 三段布局后它恒为 0，
    //   页眉的「自动隐藏」就永远不会触发。进度条几何也跟着换基准（见 `updateProgress`）。
    // ★ `#811` **这里绝对不能读 `isPaged`** —— 详情页也共用 `.se-body`，
    //   偏好还是分页时会误把详情页的竖向滚动当成「翻页」。
    if (!pagedActive.value) {
      scrolledDown.value = el.scrollTop > 40;
      // 进度更新与「无限滚动 / 漫画三章交接」在**同一帧**（一帧至多一次几何判定）；
      // 闸门在 `useReaderProgress` 里，与 `onPanelScroll` 共用同一个 `requestAnimationFrame`。
      scheduleProgress(() => {
        // `#833` 无限滚动：与进度更新同一帧（一帧至多一次几何判定）
        onInfiniteScroll();
        // `#841` 漫画三章拼接：同一拍做方向判定 + 交界交接
        onComicScroll();
      });
      return;
    }
    // `#825` 分页模式**没有滚动**（`.se-body` 是 `overflow:hidden`，翻页只换切片）
    // ⇒ 落到这里就直接结束：**不许**在滚动回调里做任何测量/重排（`#811` 卡死的教训）。
  }

  return { onPageScroll };
}
