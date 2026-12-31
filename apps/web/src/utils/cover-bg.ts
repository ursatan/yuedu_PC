/**
 * R97（优化项 O5）：默认封面底图的**取字节策略**（纯函数，单测只锁这里）。
 *
 * ## 为什么要有它
 * 内置占位封面是一张 600×900 的整图（`apps/web/public/assets/default-cover.jpg`），
 * 首屏每张「没有真封面」的卡片都用它当 `background-image`；R96 实测这张图在原图
 * 96,935 B 时占判决档首屏传输的 8%（卡片宽度只有一两百 CSS px，字节全是白付的）。
 *
 * 同尺寸重编码后 WebP 只有 **33,070 B**（600×900 q=0.8，按卡片显示尺寸 360×540 比，
 * 与原图平均通道差 1.41 / 最大 19 —— 肉眼不可辨），而 JPEG 即使降到 q=0.6 也有 49,232 B。
 * ⇒ 现代浏览器走 WebP，旧内核回落 JPEG。
 *
 * ## 为什么用 `image-set()` 而不是改路径
 * 偏好里存的是**路径字符串**（契约 `emptyUiCoverConfig()` 的默认值就是
 * `/assets/default-cover.jpg`），已装机用户的 `kv.json` / localStorage 里也是这个值。
 * 换路径 = 老数据 404 ⇒ 封面变空。所以路径不动，靠 `image-set()` 在同一条声明里
 * 按「浏览器支持的类型」挑字节；`CSS.supports` 不支持时仍发原来的 `url()`。
 */

/** 内置默认封面的 WebP 变体（与 `.jpg` 同尺寸，仅编码不同） */
export const BUILT_IN_DEFAULT_COVER_WEBP = '/assets/default-cover.webp';

/** `url()` 里的字符串要转义双引号与反斜杠（用户自定义图是 `blob:`，一般不会命中，但不写死假设） */
function cssUrl(u: string): string {
  return u.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export interface CoverBackgroundOptions {
  /** 内置默认封面路径（= 契约默认值） */
  builtIn: string;
  /** `CSS.supports('background-image', 'image-set(url(x) type("image/webp"))')` 的结果 */
  imageSet: boolean;
}

/**
 * 生成 `background-image` 的值。
 *
 * - 内置图 + 支持 `image-set()` ⇒ WebP / JPEG 两档，浏览器按类型挑（同尺寸，无 `x` 描述符歧义）；
 * - 自定义图（`blob:` 或用户自己的路径）⇒ 一律原样 `url()` —— 我们只有一份字节；
 * - 不支持 `image-set()` ⇒ 原样 `url()`（**不许**输出浏览器解析不了的值，否则整条声明被丢弃、
 *   封面会连底色图都没有）。
 */
export function coverBackgroundImage(bg: string, opts: CoverBackgroundOptions): string {
  const target = String(bg ?? '').trim() || opts.builtIn;
  if (!opts.imageSet || target !== opts.builtIn) return `url("${cssUrl(target)}")`;
  return `image-set(url("${cssUrl(BUILT_IN_DEFAULT_COVER_WEBP)}") type("image/webp"), url("${cssUrl(target)}") type("image/jpeg"))`;
}
