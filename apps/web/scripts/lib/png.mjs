/**
 * 最小 PNG 解码 / 逐像素对比（R34 视觉基线用，零新依赖）
 *
 * 为什么自己写：仓库硬约束是「零新依赖」，而 `Page.captureScreenshot` 只给 PNG。
 * 这里只支持 Chrome 截图会产出的形态：8 bit、非隔行、colorType 2(RGB) / 6(RGBA)；
 * 其他形态直接抛错（宁可红，也不静默算错）。
 */
import zlib from 'node:zlib';

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** @returns {{width:number,height:number,channels:number,data:Buffer}} */
export function decodePng(buf) {
  if (!buf.subarray(0, 8).equals(SIG)) throw new Error('不是 PNG（签名不符）');
  let off = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  let bitDepth = 0;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const body = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      bitDepth = body[8];
      colorType = body[9];
      if (body[12] !== 0) throw new Error('不支持隔行 PNG');
    } else if (type === 'IDAT') {
      idat.push(body);
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`不支持的 PNG 形态：bitDepth=${bitDepth} colorType=${colorType}`);
  }
  const channels = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = out.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev ? prev[x] : 0;
      const c = prev && x >= channels ? prev[x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += Math.floor((a + b) / 2);
      else if (filter === 4) v += paeth(a, b, c);
      else if (filter !== 0) throw new Error(`未知 PNG filter=${filter}`);
      cur[x] = v & 0xff;
    }
  }
  return { width, height, channels, data: out };
}

/**
 * 逐像素比较：不同像素数 / 占比 / 单通道最大差（0–255）/ 差异包围盒。
 * 尺寸不同直接整幅算不同（并按较小重叠区算 maxDelta，便于报告）。
 */
export function diffPng(a, b) {
  if (a.width !== b.width || a.height !== b.height) {
    return { sameSize: false, differentPixels: a.width * a.height, ratio: 1, maxDelta: 255, totalPixels: a.width * a.height };
  }
  let different = 0;
  let maxDelta = 0;
  let minX = a.width;
  let minY = a.height;
  let maxX = -1;
  let maxY = -1;
  const ca = a.channels;
  const cb = b.channels;
  for (let y = 0; y < a.height; y += 1) {
    for (let x = 0; x < a.width; x += 1) {
      const ia = (y * a.width + x) * ca;
      const ib = (y * b.width + x) * cb;
      // 统一比 RGB 三通道（alpha 只影响合成结果，Chrome 截图为不透明）
      const d = Math.max(
        Math.abs(a.data[ia] - b.data[ib]),
        Math.abs(a.data[ia + 1] - b.data[ib + 1]),
        Math.abs(a.data[ia + 2] - b.data[ib + 2]),
      );
      if (d > 0) {
        different += 1;
        if (d > maxDelta) maxDelta = d;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  const totalPixels = a.width * a.height;
  return {
    sameSize: true,
    differentPixels: different,
    ratio: different / totalPixels,
    maxDelta,
    totalPixels,
    bbox: different ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } : null,
  };
}

/* ---------------- 编码（R36：`diff.png` 要落盘，仍零新依赖） ---------------- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** 只写 **8bit / colorType 2(RGB) / filter 0** 的 PNG —— 差异图自己画，不需要更复杂的形态 */
export function encodePng({ width, height, data, channels = 3 }) {
  const stride = width * 3;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    const row = y * (stride + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      const s = (y * width + x) * channels;
      const d = row + 1 + x * 3;
      raw[d] = data[s];
      raw[d + 1] = data[s + 1];
      raw[d + 2] = data[s + 2];
    }
  }
  const chunk = (type, body) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(body.length);
    const name = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([name, body])));
    return Buffer.concat([len, name, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bitDepth
  ihdr[9] = 2; // colorType: RGB
  return Buffer.concat([
    SIG,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 差异图：底图压成灰阶，差异像素涂红 —— 一眼看出「哪块变了」 */
export function renderDiffMask(actual, baseline) {
  const { width, height } = actual;
  const out = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i += 1) {
    const s = i * actual.channels;
    const g = Math.round((actual.data[s] * 0.299 + actual.data[s + 1] * 0.587 + actual.data[s + 2] * 0.114) * 0.35);
    out[i * 3] = g;
    out[i * 3 + 1] = g;
    out[i * 3 + 2] = g;
  }
  const sameSize = actual.width === baseline.width && actual.height === baseline.height;
  if (!sameSize) return { data: out, pixels: width * height };
  let pixels = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const a = (y * width + x) * actual.channels;
      const b = (y * width + x) * baseline.channels;
      const d = Math.max(
        Math.abs(actual.data[a] - baseline.data[b]),
        Math.abs(actual.data[a + 1] - baseline.data[b + 1]),
        Math.abs(actual.data[a + 2] - baseline.data[b + 2]),
      );
      if (!d) continue;
      pixels += 1;
      const o = (y * width + x) * 3;
      out[o] = 255;
      out[o + 1] = 0;
      out[o + 2] = 0;
    }
  }
  return { data: out, pixels };
}
