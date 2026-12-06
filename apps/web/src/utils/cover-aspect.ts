/**
 * 封面**实际朝向**的测量与判定（用户 2026-12-06：「增加自动模式：根据封面图片实际的竖屏/横屏样式自动选择」）。
 *
 * ## 为什么要真测，而不是按「源类型」猜
 * 同一个源里也可能混着竖版海报（书籍/剧集）与横版剧照（综艺/演唱会），
 * 按 kind 推断必然错一半。图片加载完成时浏览器已经给了 `naturalWidth/naturalHeight`，
 * 这是**唯一不需要额外请求**的真实数据。
 *
 * ## 为什么用模块级 Map 而不是存 localStorage
 * 它只是「这次会话里这张图多大」，换源/刷新都会重新测；
 * 落盘既脏又容易过期（同一 URL 换了图）。持久化只属于「布局模式」这种用户偏好。
 *
 * ## 为什么是 reactive(Map)
 * `DiscoverView` 需要在图片陆续加载完成后**重新判定**自动布局（首屏往往先到几张），
 * 普通 Map 改了不触发重渲染 ⇒ 用户会看到「先竖版、后跳横版」却没有任何更新，
 * 或永远停在一开始的兜底值。
 */
import { reactive } from 'vue';

/** url → 宽高比（w / h）；> 1 为横版，< 1 为竖版 */
const ratios = reactive(new Map<string, number>());

/** 归一化 key：去掉首尾空白（同一 URL 的不同写法尽量合并） */
function keyOf(url: string): string {
  return String(url ?? '').trim();
}

/** 记录一张封面的实际尺寸（由 `CoverImage` 加载成功后调用） */
export function recordCoverAspect(url: string, width: number, height: number): void {
  const k = keyOf(url);
  if (!k || !(width > 0) || !(height > 0)) return;
  const r = width / height;
  const prev = ratios.get(k);
  // 同一 URL 只改一次；相同则不动，避免无谓触发
  if (prev !== undefined && Math.abs(prev - r) < 0.01) return;
  ratios.set(k, r);
}

/** 已知则返回宽高比，未知返回 undefined（**不要用 1 当默认**，那会把未知当正方形） */
export function coverAspect(url: string): number | undefined {
  return ratios.get(keyOf(url));
}

/** 判定阈值：宽高比 ≥ 1.15 视为横版，≤ 0.87 视为竖版，其余算「接近方形」按竖版处理 */
export const LANDSCAPE_MIN_RATIO = 1.15;

/**
 * 这批封面里「横版占多数」吗？
 *
 * - 只统计**已知尺寸**的封面（未加载完的不参与，避免早期样本偏差）；
 * - 已知样本少于 3 张 ⇒ 返回 `false`（先按竖版/多列显示，等更多图到了再切，避免抖动）；
 * - 横版占比 ≥ 60% ⇒ `true`。
 */
export function looksLandscape(covers: readonly string[]): boolean {
  let known = 0;
  let landscape = 0;
  for (const c of covers) {
    const r = coverAspect(c);
    if (r === undefined) continue;
    known += 1;
    if (r >= LANDSCAPE_MIN_RATIO) landscape += 1;
  }
  if (known < 3) return false;
  return landscape / known >= 0.6;
}

/** 测试用：清空测量结果 */
export function __resetCoverAspect(): void {
  ratios.clear();
}
