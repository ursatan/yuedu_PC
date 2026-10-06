/**
 * 生成桌面端图标（`apps/desktop/assets/icon.png` 256×256 与 `tray.png` 32×32）。
 *
 * ## 为什么要写成脚本，而不是丢两个二进制进仓库
 * ① 二进制没法 review、没法改色 —— 想换个颜色得找设计工具；这里改两个常量重跑即可；
 * ② 本文件**零依赖**（只用 `node:zlib` 手写 PNG），不会为了一个图标往仓库里加图片库；
 * ③ 输出**确定性**（没有时间戳/随机数）⇒ 重跑不会产生无意义的 diff。
 *
 * 跑法：`node scripts/gen-app-icon.mjs`（写完直接看 `git diff --stat apps/desktop/assets`）。
 *
 * ## 图形
 * 圆角方块 + 对角渐变（靛蓝→紫）+ 一本**摊开的书**（左页白、右页淡靛，中间一道书脊）。
 * 用两片镜像四边形近似「书页外翻」：上缘在中间抬起、下缘在中间下沉 —— 一眼能认出是书。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(REPO_ROOT, 'apps', 'desktop', 'assets');

/* ---------------- PNG 编码（手写：IHDR + IDAT + IEND） ---------------- */

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

/** `rgba`：长度 = w*h*4 的 Uint8Array */
function encodePng(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: truecolor + alpha
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace
  // 每行前置一个 filter 字节（0 = None）
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    const o = y * (1 + w * 4);
    raw[o] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, o + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ---------------- 画图（归一化坐标 0..1，便于任意尺寸复用） ---------------- */

const GRAD_FROM = [99, 102, 241]; // #6366f1 靛蓝
const GRAD_TO = [139, 92, 246]; // #8b5cf6 紫
const PAGE_L = [255, 255, 255];
const PAGE_R = [224, 231, 255]; // #e0e7ff 淡靛，做出「两页不是一块板」的层次

/** 圆角矩形内部判定 */
function inRoundRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r || (x >= x0 + r && x <= x1 - r) || (y >= y0 + r && y <= y1 - r);
}

/** 射线法：点是否在凸/凹多边形内（`pts` = [[x,y], …]） */
function inPoly(x, y, pts) {
  let hit = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/**
 * 摊开的书的左右两页（归一化）。
 * ★ 关键在**外缘比内缘长**：外缘（书口）高、内缘（书脊侧）矮 ⇒ 两页像「向外翻开」。
 *   反过来写（内缘更长）透视就翻了，整体会读成一只盒子 —— 第一版就是这么错的。
 */
const PAGE_LEFT = [[0.15, 0.345], [0.492, 0.415], [0.492, 0.645], [0.15, 0.715]];
const PAGE_RIGHT = [[0.85, 0.345], [0.508, 0.415], [0.508, 0.645], [0.85, 0.715]];

/**
 * 页面上的一道「文字行」。
 * 光有轮廓容易被读成蝴蝶结/领结 —— 加上几道横条，眼睛立刻认定是**书页**。
 * 三行 × 两页，左右镜像；`y` 是行中心。
 */
const TEXT_LINES_Y = [0.455, 0.535, 0.615];
const TEXT_LINE_H = 0.028;
function inTextLine(x, y) {
  for (const cy of TEXT_LINES_Y) {
    if (y < cy - TEXT_LINE_H / 2 || y > cy + TEXT_LINE_H / 2) continue;
    const left = x >= 0.205 && x <= 0.425;
    const right = x >= 0.575 && x <= 0.795;
    if (left || right) return true;
  }
  return false;
}

/** 单点采样：返回 [r,g,b,a]（0..255） */
function sample(x, y) {
  if (!inRoundRect(x, y, 0.02, 0.02, 0.98, 0.98, 0.21)) return [0, 0, 0, 0];
  // 对角渐变
  const t = Math.min(1, Math.max(0, (x + y) / 2));
  let rgb = [
    Math.round(GRAD_FROM[0] + (GRAD_TO[0] - GRAD_FROM[0]) * t),
    Math.round(GRAD_FROM[1] + (GRAD_TO[1] - GRAD_FROM[1]) * t),
    Math.round(GRAD_FROM[2] + (GRAD_TO[2] - GRAD_FROM[2]) * t),
  ];
  if (inPoly(x, y, PAGE_RIGHT)) rgb = PAGE_R;
  else if (inPoly(x, y, PAGE_LEFT)) rgb = PAGE_L;
  // 书脊：中间一条窄缝（放在两页判定**之后**，才不会被覆盖掉）
  if (x >= 0.492 && x <= 0.508 && y >= 0.415 && y <= 0.645) {
    rgb = [Math.round(rgb[0] * 0.55), Math.round(rgb[1] * 0.55), Math.round(rgb[2] * 0.55)];
  }
  // 文字行：把页面的「前景色」按 55% 混到靛蓝上（自动适配白页 / 淡靛页）
  if (inTextLine(x, y) && (inPoly(x, y, PAGE_LEFT) || inPoly(x, y, PAGE_RIGHT))) {
    rgb = [0, 1, 2].map((i) => Math.round(rgb[i] * 0.45 + GRAD_FROM[i] * 0.55));
  }
  return [rgb[0], rgb[1], rgb[2], 255];
}

/** 3×3 超采样，得到边缘平滑的图标 */
function render(size) {
  const SS = 3;
  const out = new Uint8Array(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0; let g = 0; let b = 0; let a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = (px + (sx + 0.5) / SS) / size;
          const y = (py + (sy + 0.5) / SS) / size;
          const [cr, cg, cb, ca] = sample(x, y);
          // 按覆盖率加权（预乘），否则半透明边缘会带上黑边
          const w = ca / 255;
          r += cr * w; g += cg * w; b += cb * w; a += ca;
        }
      }
      const n = SS * SS;
      const cov = a / 255 / n;
      const o = (py * size + px) * 4;
      out[o] = cov > 0 ? Math.round(r / n / cov) : 0;
      out[o + 1] = cov > 0 ? Math.round(g / n / cov) : 0;
      out[o + 2] = cov > 0 ? Math.round(b / n / cov) : 0;
      out[o + 3] = Math.round(a / n);
    }
  }
  return out;
}

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const [name, size] of [['icon.png', 256], ['tray.png', 32]]) {
  const file = path.join(OUT_DIR, name);
  const png = encodePng(size, size, render(size));
  fs.writeFileSync(file, png);
  process.stdout.write(`${file}  ${size}x${size}  ${png.length} bytes\n`);
}
