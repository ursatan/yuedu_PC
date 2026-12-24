/**
 * R57（B9）**浮层入历史**：浏览器后退先关浮层，而 **hash 不变**。
 *
 * 为什么需要：书籍详情 / 阅读器 / 影视详情 / 播放器都是挂在 `MainLayout` 根部的**浮层**
 * （见 `stores/reader.ts`、`stores/vod.ts`、`stores/player.ts` 的头注）。浮层打开时按浏览器后退键，
 * 原生行为是**离开整个页面**（回到上一个 hash 或上一个站点）—— 用户只想退出浮层，却丢了整个界面。
 *
 * 做法（每条只做一件事）：
 *  ① 只要有浮层打开，就 `history.pushState({...当前 state, yueduOverlay: 1})` 压**一条同 URL** 的记录
 *     （URL 一个字都不改 ⇒ hash 不变，vue-router 不会被触发）；
 *  ② `popstate` 到我们这条 ⇒ 关掉**最上层**那一层；若上层之下还有浮层，再补压一条（下一按继续关）；
 *  ③ 用户点浮层自己的「关闭」时，收掉我们多压的那条（否则历史里会留一个「按后退没反应」的死项）。
 *     **只在栈顶仍是我们那条时才 `back()`**：用户点了导航（vue-router 已压入新项）时回退会退掉整页。
 *
 * 顺序（从底到顶，`close()` 只关最上面一层）：影视详情 → 播放器 → 阅读器。
 */
import { onBeforeUnmount, watch } from 'vue';

export interface OverlayLayer {
  /** 层名（用例与调试用） */
  name: string;
  /** 这一层现在是否打开 */
  isOpen: () => boolean;
  /** 关掉这一层（与用户点「关闭」同一条路径） */
  close: () => void;
}

/** `history` 的最小接口（方便用例注入替身，不依赖浏览器） */
export interface HistoryHost {
  pushState(state: unknown, url?: string): void;
  back(): void;
  getState(): unknown;
  /** 订阅 `popstate`，返回退订函数 */
  onPop(fn: () => void): () => void;
}

/** 我们在历史项上留的标记键 */
export const OVERLAY_STATE_KEY = 'yueduOverlay';

/** 从顶往下找第一个打开的层 */
export function topOpenLayer(layers: OverlayLayer[]): OverlayLayer | null {
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    const layer = layers[i];
    if (layer?.isOpen()) return layer;
  }
  return null;
}

export interface OverlayHistory {
  /** 浮层开关状态变化时调用（幂等） */
  sync: () => void;
  /** 后退键到达时调用 */
  handlePop: () => void;
  /** 退订 `popstate` */
  dispose: () => void;
}

/**
 * 核心机（不依赖 Vue，用例直接驱动）。`layers` 从底到顶。
 */
export function createOverlayHistory(layers: OverlayLayer[], host: HistoryHost): OverlayHistory {
  /** 我们压入的那条是否**仍在栈顶**（栈顶被别人覆盖后就不能再 `back()`） */
  let armed = false;

  const stateHasMarker = (): boolean => {
    const s = host.getState();
    return !!s && typeof s === 'object' && !!(s as Record<string, unknown>)[OVERLAY_STATE_KEY];
  };

  const arm = (): void => {
    if (armed) return;
    const prev = host.getState();
    const base = prev && typeof prev === 'object' ? { ...(prev as Record<string, unknown>) } : {};
    // 合并原 state：vue-router 的 hash 历史把 `current/back/forward` 存在这里，覆盖掉会让它的前进后退失灵
    host.pushState({ ...base, [OVERLAY_STATE_KEY]: 1 });
    armed = true;
  };

  const disarm = (): void => {
    if (!armed) return;
    armed = false;
    // 栈顶仍是我们那条 ⇒ 收掉；已被导航覆盖 ⇒ 留着（回退会退掉整页，绝不能按）
    if (stateHasMarker()) host.back();
  };

  const sync = (): void => {
    if (topOpenLayer(layers)) arm();
    else disarm();
  };

  const handlePop = (): void => {
    // 不是我们压的那条（用户退的是路由）⇒ 交给 vue-router，这里什么都不做
    if (!armed) return;
    armed = false;
    const top = topOpenLayer(layers);
    if (!top) return;
    top.close();
    // 关掉一层后下面还有浮层 ⇒ 再压一条，让下一次后退继续「一层一层关」
    if (topOpenLayer(layers)) arm();
  };

  const off = host.onPop(handlePop);
  return { sync, handlePop, dispose: off };
}

/** 浏览器的 `HistoryHost` 实现 */
function browserHost(): HistoryHost | null {
  const h = globalThis.history;
  if (!h || typeof h.pushState !== 'function' || typeof globalThis.addEventListener !== 'function') return null;
  return {
    pushState: (state) => h.pushState(state, ''),
    back: () => h.back(),
    getState: () => h.state,
    onPop: (fn) => {
      globalThis.addEventListener('popstate', fn);
      return () => globalThis.removeEventListener('popstate', fn);
    },
  };
}

/**
 * 在宿主组件里接线：`layers` 用函数读取（`isOpen`），任一层的开关变化都会 `sync()`。
 */
export function useOverlayHistory(layers: OverlayLayer[]): void {
  const host = browserHost();
  if (!host) {
    // 用例环境（jsdom 之外的 node）或极老浏览器：不是缺陷，静默跳过
    return;
  }
  const ctl = createOverlayHistory(layers, host);
  const stop = watch(() => layers.map((l) => (l.isOpen() ? '1' : '0')).join(''), () => ctl.sync(), { immediate: true });
  onBeforeUnmount(() => {
    stop();
    ctl.dispose();
  });
}
