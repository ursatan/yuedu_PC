/**
 * 挂载级测试的 **jsdom 能力补齐**（只给 `tests/mount/**` 用，不进生产代码）。
 *
 * 为什么需要：`ReaderOverlay.vue` 的滚动 / 分页 / 长按 / 自动滚动都依赖浏览器**布局与动画**能力，
 * jsdom 默认这些都是空实现（`getBoundingClientRect()` 恒 0、`clientWidth` 恒 0、
 * 没有 `ResizeObserver` / `IntersectionObserver`、没有 `requestAnimationFrame`）。
 * 结果就是「组件挂得起来，但一碰这些路径就静默走空分支」—— 搬 composable 时看不出回归。
 *
 * 这里只补**能力**，不改被测逻辑：
 *  · 尺寸可编程（`setSize`）：`getBoundingClientRect` / `clientWidth|Height` / `scrollWidth|Height`
 *    / `offsetWidth|Height` / `scrollTop|Left` 都读同一份「假几何」；
 *  · `ResizeObserver` / `IntersectionObserver` 记录实例，测试可显式触发回调；
 *  · `requestAnimationFrame` 变成**手动泵**（`flushFrames()`），不再靠真实时间；
 *  · `matchMedia` 可按查询串配 `matches`（断点 / `prefers-reduced-motion` / `hover`）；
 *  · `HTMLElement.prototype.scrollTo|scrollBy|scrollIntoView` 记录调用（不断言就不影响行为）；
 *  · 补 `PointerEvent`（jsdom 没有），供长按/拖拽路径 `instanceof` 判定。
 *
 * 用法（每个测试文件自己装，`afterEach` 里 `restore()`）：
 * ```ts
 * const env = installDomEnv();
 * env.setViewport(1280, 800);
 * const page = document.querySelector('.se-body')!;
 * env.setSize(page, { width: 640, height: 720, scrollHeight: 2880 });
 * env.flushFrames();
 * ```
 */

export interface SizeSpec {
  width?: number;
  height?: number;
  scrollWidth?: number;
  scrollHeight?: number;
  scrollTop?: number;
  scrollLeft?: number;
}

interface Metrics {
  width: number;
  height: number;
  scrollWidth: number;
  scrollHeight: number;
  scrollTop: number;
  scrollLeft: number;
}

const DEFAULT_METRICS: Metrics = {
  width: 800, height: 600, scrollWidth: 800, scrollHeight: 600, scrollTop: 0, scrollLeft: 0,
};

type Cb = (...args: never[]) => void;

class ResizeObserverStub {
  static live: ResizeObserverStub[] = [];
  readonly targets = new Set<Element>();
  constructor(public readonly cb: Cb) { ResizeObserverStub.live.push(this); }
  observe(el: Element): void { this.targets.add(el); }
  unobserve(el: Element): void { this.targets.delete(el); }
  disconnect(): void {
    this.targets.clear();
    ResizeObserverStub.live = ResizeObserverStub.live.filter((o) => o !== this);
  }
  /** 手动触发（模拟盒子变化） */
  fire(): void {
    const entries = [...this.targets].map((el) => ({ target: el, contentRect: el.getBoundingClientRect() }));
    (this.cb as unknown as (e: unknown[]) => void)(entries);
  }
}

class IntersectionObserverStub {
  static live: IntersectionObserverStub[] = [];
  readonly targets = new Set<Element>();
  constructor(public readonly cb: Cb, public readonly opts?: unknown) {
    IntersectionObserverStub.live.push(this);
  }
  observe(el: Element): void { this.targets.add(el); }
  unobserve(el: Element): void { this.targets.delete(el); }
  disconnect(): void {
    this.targets.clear();
    IntersectionObserverStub.live = IntersectionObserverStub.live.filter((o) => o !== this);
  }
  takeRecords(): unknown[] { return []; }
  /** 手动触发：默认把全部目标当作「进入视口」 */
  fire(isIntersecting = true): void {
    const entries = [...this.targets].map((el) => ({
      target: el, isIntersecting, intersectionRatio: isIntersecting ? 1 : 0,
      boundingClientRect: el.getBoundingClientRect(),
    }));
    (this.cb as unknown as (e: unknown[]) => void)(entries);
  }
}

export interface DomEnv {
  /** 给某个元素设假几何（尺寸/滚动量/内容高度） */
  setSize(el: Element, spec: SizeSpec): void;
  /** 读回某个元素当前的假几何 */
  metricsOf(el: Element): Metrics;
  setViewport(width: number, height: number): void;
  /** 手动泵动画帧（默认泵 3 帧；返回执行的回调数） */
  flushFrames(times?: number): number;
  /** 触发所有存活 `ResizeObserver` */
  fireResize(): void;
  /** 触发所有存活 `IntersectionObserver` */
  fireIntersect(isIntersecting?: boolean): void;
  /** 配 `matchMedia(query).matches` */
  setMedia(query: string, matches: boolean): void;
  /** `scrollIntoView` / `scrollTo` / `scrollBy` 的调用记录 */
  scrollCalls: Array<{ el: Element; kind: 'intoView' | 'to' | 'by'; top?: number }>;
  /**
   * 给**选区**设一个假视口矩形（jsdom 的 `Range` 没有 `getBoundingClientRect`）。
   *
   * 划词菜单的锚点、`#255`「更多」下拉的翻转判据都读 `selection.getRangeAt(0).getBoundingClientRect()`；
   * 不补这一层，「选中文字 → 弹菜单」这条路径在 jsdom 里会直接抛
   * `sel.getRangeAt(...).getBoundingClientRect is not a function`。
   */
  setSelectionRect(spec: { left?: number; top?: number; width?: number; height?: number }): void;
  restore(): void;
}

export function installDomEnv(): DomEnv {
  const saved: Array<() => void> = [];
  const store = new WeakMap<Element, Metrics>();
  const scrollCalls: DomEnv['scrollCalls'] = [];

  const setProp = (obj: object, key: string, desc: PropertyDescriptor): void => {
    const prev = Object.getOwnPropertyDescriptor(obj, key);
    Object.defineProperty(obj, key, { configurable: true, ...desc });
    saved.push(() => {
      if (prev) Object.defineProperty(obj, key, prev);
      else delete (obj as Record<string, unknown>)[key];
    });
  };

  const metricsOf = (el: Element): Metrics => {
    let m = store.get(el);
    if (!m) { m = { ...DEFAULT_METRICS }; store.set(el, m); }
    return m;
  };

  // ---- 元素几何：一个 store 供所有读数路径共用 ----
  setProp(Element.prototype, 'getBoundingClientRect', {
    value(this: Element) {
      const m = metricsOf(this);
      const top = -(m.scrollTop);
      return {
        x: 0, y: top, top, left: 0, right: m.width, bottom: top + m.height,
        width: m.width, height: m.height, toJSON() { return this; },
      } as DOMRect;
    },
  });
  for (const [key, field] of [
    ['clientWidth', 'width'], ['clientHeight', 'height'],
    ['offsetWidth', 'width'], ['offsetHeight', 'height'],
    ['scrollWidth', 'scrollWidth'], ['scrollHeight', 'scrollHeight'],
  ] as const) {
    setProp(Element.prototype, key, { get(this: Element) { return metricsOf(this)[field]; } });
  }
  setProp(Element.prototype, 'scrollTop', {
    get(this: Element) { return metricsOf(this).scrollTop; },
    set(this: Element, v: number) { metricsOf(this).scrollTop = Number(v) || 0; },
  });
  setProp(Element.prototype, 'scrollLeft', {
    get(this: Element) { return metricsOf(this).scrollLeft; },
    set(this: Element, v: number) { metricsOf(this).scrollLeft = Number(v) || 0; },
  });

  // ---- 滚动 API：记录但不真的滚 ----
  const g = globalThis as unknown as Record<string, unknown>;
  saved.push(() => { /* noop：HTMLElement 方法记录，恢复在下面逐个 push */ });
  const scrollMethods: Array<['scrollTo' | 'scrollBy', 'to' | 'by']> = [['scrollTo', 'to'], ['scrollBy', 'by']];
  for (const [name, kind] of scrollMethods) {
    const prev = HTMLElement.prototype[name];
    HTMLElement.prototype[name] = function (this: HTMLElement, arg?: unknown) {
      const top = typeof arg === 'object' && arg ? Number((arg as { top?: number }).top ?? 0) : Number(arg ?? 0);
      scrollCalls.push({ el: this, kind, top });
    } as typeof prev;
    saved.push(() => { HTMLElement.prototype[name] = prev; });
  }
  const prevIntoView = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
    scrollCalls.push({ el: this, kind: 'intoView' });
  };
  saved.push(() => { HTMLElement.prototype.scrollIntoView = prevIntoView; });

  // ---- 选区矩形：`Range#getBoundingClientRect`（jsdom 未实现，划词菜单的锚点靠它）----
  const selRect = { left: 0, top: 120, width: 200, height: 20 };
  const rangeProto = Range.prototype as unknown as Record<string, unknown>;
  const prevRangeRect = rangeProto.getBoundingClientRect;
  rangeProto.getBoundingClientRect = function (this: Range) {
    const left = selRect.left;
    const top = selRect.top;
    return {
      x: left, y: top, left, top, right: left + selRect.width, bottom: top + selRect.height,
      width: selRect.width, height: selRect.height, toJSON() { return this; },
    } as DOMRect;
  };
  saved.push(() => {
    if (prevRangeRect) rangeProto.getBoundingClientRect = prevRangeRect;
    else delete rangeProto.getBoundingClientRect;
  });

  // ---- 观察者 ----
  const prevRO = g.ResizeObserver;
  const prevIO = g.IntersectionObserver;
  g.ResizeObserver = ResizeObserverStub as unknown;
  g.IntersectionObserver = IntersectionObserverStub as unknown;
  saved.push(() => { g.ResizeObserver = prevRO; g.IntersectionObserver = prevIO; });

  // ---- 动画帧：手动泵 ----
  const frames = new Map<number, FrameRequestCallback>();
  let seq = 1;
  const prevRaf = g.requestAnimationFrame;
  const prevCaf = g.cancelAnimationFrame;
  g.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    const id = seq++;
    frames.set(id, cb);
    return id;
  }) as unknown;
  g.cancelAnimationFrame = ((id: number) => { frames.delete(id); }) as unknown;
  saved.push(() => { g.requestAnimationFrame = prevRaf; g.cancelAnimationFrame = prevCaf; });

  // ---- matchMedia：按查询串配置 ----
  const media = new Map<string, boolean>();
  const prevMatchMedia = (window as unknown as Record<string, unknown>).matchMedia;
  (window as unknown as Record<string, unknown>).matchMedia = ((query: string) => {
    const listeners = new Set<(e: { matches: boolean; media: string }) => void>();
    const mql = {
      media: query,
      get matches() { return media.get(query) ?? false; },
      onchange: null as null | ((e: unknown) => void),
      addEventListener: (_t: string, cb: (e: unknown) => void) => { listeners.add(cb as never); },
      removeEventListener: (_t: string, cb: (e: unknown) => void) => { listeners.delete(cb as never); },
      addListener: (cb: (e: unknown) => void) => { listeners.add(cb as never); },
      removeListener: (cb: (e: unknown) => void) => { listeners.delete(cb as never); },
      dispatchEvent: () => true,
    };
    return mql;
  }) as unknown;
  saved.push(() => { (window as unknown as Record<string, unknown>).matchMedia = prevMatchMedia; });

  // ---- 视口 ----
  setProp(window, 'innerWidth', { get: () => viewport.w, configurable: true });
  setProp(window, 'innerHeight', { get: () => viewport.h, configurable: true });
  const viewport = { w: 1280, h: 800 };

  // ---- PointerEvent（jsdom 缺失；长按/拖拽路径靠 `instanceof` 分流）----
  if (typeof g.PointerEvent === 'undefined') {
    class PointerEventStub extends MouseEvent {
      readonly pointerId: number;
      readonly pointerType: string;
      readonly isPrimary: boolean;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
        this.pointerType = init.pointerType ?? 'mouse';
        this.isPrimary = init.isPrimary ?? true;
      }
    }
    g.PointerEvent = PointerEventStub as unknown;
    saved.push(() => { delete g.PointerEvent; });
  }

  return {
    setSize(el, spec) {
      const m = metricsOf(el);
      if (spec.width !== undefined) m.width = spec.width;
      if (spec.height !== undefined) m.height = spec.height;
      if (spec.scrollWidth !== undefined) m.scrollWidth = spec.scrollWidth;
      if (spec.scrollHeight !== undefined) m.scrollHeight = spec.scrollHeight;
      if (spec.scrollTop !== undefined) m.scrollTop = spec.scrollTop;
      if (spec.scrollLeft !== undefined) m.scrollLeft = spec.scrollLeft;
    },
    metricsOf,
    setViewport(width, height) { viewport.w = width; viewport.h = height; },
    flushFrames(times = 3) {
      let ran = 0;
      for (let i = 0; i < times; i++) {
        const batch = [...frames.entries()];
        frames.clear();
        if (!batch.length) break;
        for (const [, cb] of batch) { cb(performance.now()); ran += 1; }
      }
      return ran;
    },
    fireResize() { for (const o of [...ResizeObserverStub.live]) o.fire(); },
    fireIntersect(isIntersecting = true) { for (const o of [...IntersectionObserverStub.live]) o.fire(isIntersecting); },
    setMedia(query, matches) { media.set(query, matches); },
    setSelectionRect(spec) {
      if (spec.left !== undefined) selRect.left = spec.left;
      if (spec.top !== undefined) selRect.top = spec.top;
      if (spec.width !== undefined) selRect.width = spec.width;
      if (spec.height !== undefined) selRect.height = spec.height;
    },
    scrollCalls,
    restore() { while (saved.length) saved.pop()!(); },
  };
}
