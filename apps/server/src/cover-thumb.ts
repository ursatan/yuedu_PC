/**
 * R98（D-14 拍板「引入图像依赖」后的落地）：**封面缩略图**。
 *
 * ## 为什么必须做
 * R96/R97 的取证：判决档首屏 1,188,794 B 里 **547,122 B（46%）是 `/api/proxy` 转发的封面原图**
 * （单笔最大 203,780 B），而卡片只显示一两百 CSS px；`/api/user` 压完只占 5%。上游不提供尺寸变体
 * （多数源就是一张原图），所以只能**服务端自己缩**。
 *
 * ## 为什么是 `sharp`
 * D-14 由用户拍板「引入图像依赖」。选 `sharp`（libvips 预编译二进制）：JPEG/PNG/WebP/AVIF 全支持、
 * 单张 200 kB 图缩放约几毫秒、Windows 无需编译。备选 `jimp`（纯 JS）单张要几十到上百毫秒、
 * CPU 在 6 并发封面下会顶住事件循环 —— 与 R95 里「不用 `gzipSync`」同一条理由。
 *
 * ## 三条纪律（写死在这里，改之前先读）
 * 1. **必须显式要缩略图**（`&w=…`）才转码。不传 `w` 的请求一个字节都不许动 —— 动图/截图/正文图
 *    走的都是同一条路由，默认行为变了会波及漫画、图集、阅读器。
 * 2. **不缩动图**：GIF / 多帧 WebP（`metadata.pages > 1`）直接返回 `null`（只保留首帧 = 内容丢失）。
 * 3. **失败一律 fail-open**：`sharp` 解不开、比原图还大、尺寸已够小 ⇒ 返回 `null`，调用方发原图。
 *    缩略图是优化，不是正确性依赖。
 *
 * ⚠️ 与 `apps/web/src/utils/img.ts` 头注里那句「服务端只做解密 + 纠正 content-type，**不做任何转码**」
 * 的关系：那句仍然成立 —— **不传 `w` 时确实不转码**；`w` 是新增的显式开关，由前端只对「卡片封面」使用。
 */
import type { Sharp } from 'sharp';

/**
 * `sharp` 的**惰性加载**（R98）。
 *
 * 为什么不写 `import sharp from 'sharp'`：
 *  ① `sharp` 是**原生模块**（`.node` 二进制），而桌面端的服务端是 esbuild 打出来的单文件
 *     `server-bundle.mjs`（`apps/desktop/build-server.mjs`，`bundle: true`）—— 静态 import 会把
 *     二进制塞进 bundle 直接构建失败；所以那里把它标成 `external`，运行期再解析。
 *  ② 桌面端产物里没有 `sharp` 的 `node_modules` 时，`import()` 会抛 ⇒ 这里吞掉并**永久降级**
 *     （发原图），而不是让封面全部 502。
 *     （D-15 / R103 起：打包版**已经带上** sharp 闭包 —— `prepare-dist.mjs` 暂存到
 *     `apps/desktop/native-modules`，electron-builder 用 `extraResources` 放进
 *     `resources/app.asar.unpacked/node_modules`。降级分支仍然保留：老包 / 手删目录 /
 *     安全软件拦截原生 dll 时都要能退回原图。）
 *  ③ 顺带把「只起服务、不看封面」的场景启动开销降到 0（libvips 只在第一次缩图时加载）。
 */
type SharpFactory = typeof import('sharp').default;

let sharpLoader: Promise<SharpFactory | null> | null = null;

function loadSharp(): Promise<SharpFactory | null> {
  if (!sharpLoader) {
    sharpLoader = import('sharp')
      // CJS 包经 ESM 动态导入时会包成 `{ default: … }`；两种形态都接住
      .then((m) => (m as unknown as { default?: SharpFactory }).default ?? (m as unknown as SharpFactory))
      .catch((e: unknown) => {
        console.warn(`[cover-thumb] sharp 不可用，封面缩略图降级为原图：${e instanceof Error ? e.message : String(e)}`);
        return null;
      });
  }
  return sharpLoader;
}

/** 供测试/诊断用：立刻尝试加载一次（`false` = 当前环境没有可用的 sharp） */
export async function sharpAvailable(): Promise<boolean> {
  return (await loadSharp()) !== null;
}

/**
 * 总开关（`YUEDU_COVER_THUMB=0` 关闭）。
 *
 * 为什么留这个开关：①用户环境里 `sharp` 万一装不上（预编译二进制被安全软件拦），
 * 需要一条「不改代码就退回去」的路；②A/B 复测（同一台机器、同一份数据、同一网络条件下
 * 开/关缩略图各跑一遍）必须有开关，否则两次测量之间上游封面成败一变，数字就没法归因。
 */
export function coverThumbEnabled(): boolean {
  return process.env.YUEDU_COVER_THUMB !== '0';
}

/** 允许的宽度区间（越界当没给：图片地址是 UI 拼的，不该让用户看到 400） */
export const COVER_THUMB_MIN_W = 64;
export const COVER_THUMB_MAX_W = 1024;

/** 转码后的质量（WebP）。q=78 在卡片尺寸下与原图肉眼不可辨（R97 的占位图同档） */
const THUMB_QUALITY = 78;

/** 可以转码的 MIME（`image/gif` / `image/svg+xml` 明确排除：动图 / 矢量） */
const RASTER_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/avif']);

/**
 * 解析 `?w=`：合法返回整数宽度，否则 `null`（= 本请求不缩）。
 * 刻意**不做四舍五入到档位表**：上游传给我们的就是 UI 算出来的像素宽，多档位表只多一处漂移。
 */
export function parseCoverThumbWidth(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim();
  if (!s || !/^\d+$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < COVER_THUMB_MIN_W || n > COVER_THUMB_MAX_W) return null;
  return n;
}

export interface ThumbResult {
  buf: Buffer;
  /** 转码后的 MIME（目前恒为 `image/webp`） */
  type: string;
}

/**
 * 把一张图缩到 `width` 宽（等比、不放大）并转成 WebP。
 *
 * @returns `null` = **不缩**（调用方发原图）：非位图类型 / 动图 / 已够小 / 缩小后反而更大 / 解码失败
 */
export async function thumbCover(buf: Buffer, width: number, type: string): Promise<ThumbResult | null> {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return null;
  const mime = String(type ?? '').split(';')[0]!.trim().toLowerCase();
  if (!RASTER_TYPES.has(mime)) return null;
  const sharp = await loadSharp();
  if (!sharp) return null; // 桌面端未带原生模块 / 装不上 ⇒ 发原图（fail-open）
  try {
    const img: Sharp = sharp(buf);
    const meta = await img.metadata();
    if (!meta.width || !meta.height) return null;
    // 多帧（GIF / 动图 WebP / APNG）：只取首帧会丢内容 ⇒ 一律不缩
    if ((meta.pages ?? 1) > 1) return null;
    // 已经是「够小的 WebP」⇒ 再转一次只会掉画质
    if (mime === 'image/webp' && meta.width <= width) return null;
    const out = await img
      .resize({ width, withoutEnlargement: true, fit: 'inside' })
      .webp({ quality: THUMB_QUALITY, effort: 4 })
      .toBuffer();
    // 压完不比原图小 ⇒ 没意义（小图/已高度压缩的图会命中）
    if (!out.length || out.length >= buf.length) return null;
    return { buf: out, type: 'image/webp' };
  } catch {
    // 解码失败（截断/伪扩展名/极端格式）⇒ 发原图，别把一张图的问题升级成 502
    return null;
  }
}
