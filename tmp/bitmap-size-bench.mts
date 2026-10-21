/** 位图输出体积实测：合成一张漫画页（线稿+网点+灰阶渐变），比 PNG/JPEG 各质量 */
import { PNG } from 'pngjs';
import { encode as jpegEncode } from 'jpeg-js';

const W = 800, H = 1200;
const png = new PNG({ width: W, height: H });
// 白底 + 灰阶渐变（模拟网点/阴影）+ 黑色线条（模拟线稿）+ 少量彩色（彩页）
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    let v = 245 - Math.floor((y / H) * 60);           // 上下渐变
    if ((x + y) % 7 < 2) v -= 25;                      // 网点
    let r = v, g = v, b = v;
    if (y === 300 || y === 301) { r = g = b = 20; }    // 横线
    if (x > 120 && x < 128 && y > 400 && y < 900) { r = g = b = 15; } // 竖线
    if (x > 500 && x < 700 && y > 950 && y < 1100) { r = 200; g = 80; b = 60; } // 彩块
    png.data[i] = r; png.data[i + 1] = g; png.data[i + 2] = b; png.data[i + 3] = 255;
  }
}
const rgba = Buffer.from(png.data);
const pngBytes = PNG.sync.write(png).length;
const jpeg = (q: number) => jpegEncode({ data: rgba, width: W, height: H }, q).data.length;
const fmt = (n: number) => (n / 1024).toFixed(0) + 'KB';
const raw = W * H * 4;
console.log(`画布 ${W}×${H} | 原始 RGBA ${fmt(raw)}`);
console.log(`PNG(无损)      ${fmt(pngBytes)}  (= 1.00×)`);
for (const q of [95, 90, 85, 80, 75, 70, 60]) {
  const n = jpeg(q);
  console.log(`JPEG q=${String(q).padEnd(3)}   ${fmt(n)}  (= ${(n / pngBytes).toFixed(2)}× PNG · ${(n / raw).toFixed(1)}% 原始)`);
}
