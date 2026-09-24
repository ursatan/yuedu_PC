/** 禁漫天堂解码：合成一张「打乱图」→ 走 engine.decodeImage（真实服务端路径）→ 校验还原 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '../packages/core/src/index';
import { PNG } from 'pngjs';

const raw = JSON.parse(readFileSync('data/sources/book-482/https___jmcomicui.net.json', 'utf8')) as Record<string, unknown>;
const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) throw new Error('compile 失败');
const ctx = {
  reqId: 'jm3', sourceId: String(raw['bookSourceUrl']), signal: new AbortController().signal,
  http: { async request() { return { status: 200, headers: {}, body: '', url: '' }; } },
  sandbox: { async eval() { return ''; } }, trace: createTraceSink(),
  variables: createVariableStore(), storage: createMemoryKeyValueStore(),
} as never;

const bookId = 300000, imgId = 100;
const md5 = createHash('md5').update(String(bookId) + String(imgId)).digest('hex');
const num = (md5.slice(-1).charCodeAt(0) % 10 + 1) * 2;
const W = 6, Y = 8, H = num * Y;
const orig = new Uint8Array(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const o = (y * W + x) * 4; orig[o] = (y * 13) & 255; orig[o + 1] = (y * 29) & 255; orig[o + 2] = (y * 61) & 255; orig[o + 3] = 255;
}
// 用与脚本同一映射造「打乱图」（整除时该映射是自身的逆）
const scr = new Uint8Array(W * H * 4);
for (let i = 1; i <= num; i++) {
  const h = i === num ? H % num : 0, srcY = Y * (i - 1), dstY = H - Y * i - h;
  for (let r = 0; r < Y + h; r++) scr.set(orig.subarray(((srcY + r) * W) * 4, ((srcY + r) * W) * 4 + W * 4), ((dstY + r) * W) * 4);
}
const p = new PNG({ width: W, height: H }); p.data = Buffer.from(scr);
const bytes = new Uint8Array(PNG.sync.write(p));
console.log(`num=${num} 尺寸=${W}x${H} 打乱图 ${bytes.length} 字节`);

const out = await new LegadoEngine().decodeImage(compiled.rule, { url: `https://cdn.example.com/media/photos/${bookId}/${imgId}.jpg`, bytes }, ctx);
if (!out) { console.log('★ decodeImage 返回 null（仍回退原图）'); process.exit(1); }
const d = PNG.sync.read(Buffer.from(out));
console.log(`decodeImage → ${out.length} 字节 PNG ${d.width}x${d.height}`);
const same = Buffer.compare(Buffer.from(d.data), Buffer.from(orig)) === 0;
console.log(same ? '✅ 还原出的像素与原图完全一致' : '❌ 像素不一致');
process.exit(same ? 0 : 1);
