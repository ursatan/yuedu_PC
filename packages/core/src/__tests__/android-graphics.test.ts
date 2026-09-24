/**
 * `android.graphics` 位图桥回归锁（2026-09-24，挂账 `#117`）。
 *
 * 背景：🎨🔞禁漫天堂 的正文图被站点按 `num` 条横向切分后乱序存放，靠
 * `ruleContent.imageDecode` 的脚本还原（Android 端正常）。我们此前**只有**
 * `android.util.Base64` / `android.text.TextUtils`，`Packages.android.graphics`
 * 落到 `nest()` 兜底 ⇒ `BitmapFactory is not defined` ⇒ `decodeImage` 回退原图
 * ⇒ 用户看到「错乱的一横条一横条」。
 *
 * 本测试**不猜测站点的切条算法**，只锁两件能确定的事：
 * 1. **桥的保真度**：给定同一份输入字节与同一个 `num`，脚本经我们的
 *    `BitmapFactory/Bitmap/Canvas/ByteArrayOutputStream` 产出的像素，
 *    必须与测试内**独立写的一份参照实现**（纯 RGBA 数组搬运，逐字节）**完全一致**；
 * 2. **边界与不静默**：`gif`／`bookId < 220980` 原样返回（脚本的早退分支）；
 *    不支持的格式（webp）**抛错带原因**，不得静默返回原图。
 *
 * `num` 由脚本按 `md5(bookId + imgId)` 的末位字符码算出（三种分支），
 * 测试用 `node:crypto` 复算同一个值 —— 这与 `java.md5Encode` 的实现一致（hex md5）。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { PNG } from 'pngjs';

import { AnalyzeRule, createJsEvaluator, createVariableStore } from '../index';

/** 取自 `data/sources/book-482/https___jmcomicui.net.json` 的 `ruleContent.imageDecode`（原文） */
const JM_SCRIPT = `
if (src.search("qyyuapi.com") != -1) {
    result;
} else {
    var Magua = new JavaImporter();
    Magua.importPackage(Packages.java.io, Packages.android.graphics);
    with(Magua) {
        var mac = src.match(/photos\\/(\\d+)?\\/(\\d+)?/);
        var bookId = mac[1];
        var imgId = mac[2];
        if (src.search("gif") != -1 || Number(bookId) < 220980) {
            result;
        } else {
            var num;
            if (Number(bookId) > 421925) {
                var md5 = java.md5Encode((bookId + imgId));
                var ascii = md5.substr( - 1).charCodeAt(0);
                num = (ascii % 8 + 1) * 2;
            } else if (Number(bookId) >= 268850) {
                var md5 = java.md5Encode((bookId + imgId));
                var ascii = md5.substr( - 1).charCodeAt(0);
                num = (ascii % 10 + 1) * 2;
            } else {
                num = 10;
            }
            var img = BitmapFactory.decodeByteArray(result, 0, result.length);
            var height = img.getHeight();
            var width = img.getWidth();
            var y = Math.floor(height / num);
            var remainder = height % num;
            var newImg = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
            var canvas = new Canvas(newImg);
            for (var i = 1; i <= num; i++) {
                var h = i === num ? remainder: 0;
                canvas.drawBitmap(Bitmap.createBitmap(img, 0, y * (i - 1), width, y + h), 0, height - y * i - h, null);
            }
            var newbit = new ByteArrayOutputStream();
            newImg.compress(Bitmap.CompressFormat.PNG, 100, newbit);
            newbit.toByteArray();
        }
    }
}
`;

const BOOK_ID = 300000; // 落在 `>= 268850 && <= 421925` 分支
const IMG_ID = 100;
const SRC_URL = `https://cdn.example.com/media/photos/${BOOK_ID}/${IMG_ID}.jpg`;

/** 复算脚本的 `num`（与 `java.md5Encode` 同为 hex md5） */
function numOf(bookId: number, imgId: number): number {
  const md5 = createHash('md5').update(String(bookId) + String(imgId)).digest('hex');
  const ascii = md5.slice(-1).charCodeAt(0);
  if (bookId > 421925) return (ascii % 8 + 1) * 2;
  if (bookId >= 268850) return (ascii % 10 + 1) * 2;
  return 10;
}

/** 参照实现：完全按脚本的 `Bitmap.createBitmap` + `Canvas.drawBitmap` 语义搬运 RGBA 行 */
function referenceDescramble(rgba: Uint8Array, W: number, H: number, num: number): Uint8Array {
  const y = Math.floor(H / num);
  const remainder = H % num;
  const out = new Uint8Array(W * H * 4);
  for (let i = 1; i <= num; i++) {
    const h = i === num ? remainder : 0;
    const srcY = y * (i - 1);
    const rows = y + h;
    const dstY = H - y * i - h;
    for (let row = 0; row < rows; row++) {
      const s = ((srcY + row) * W) * 4;
      const d = ((dstY + row) * W) * 4;
      out.set(rgba.subarray(s, s + W * 4), d);
    }
  }
  return out;
}

/** 造一张「每一行都不同」的测试图（便于逐行定位串位） */
function makeImage(W: number, H: number): Uint8Array {
  const a = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      a[o] = (y * 13 + x * 7) & 0xff;
      a[o + 1] = (y * 29 + x * 3) & 0xff;
      a[o + 2] = (y * 61 + x * 5) & 0xff;
      a[o + 3] = 255;
    }
  }
  return a;
}

function encodePng(rgba: Uint8Array, W: number, H: number): Uint8Array {
  const png = new PNG({ width: W, height: H });
  png.data = Buffer.from(rgba);
  return new Uint8Array(PNG.sync.write(png));
}

function decodePng(bytes: Uint8Array): { w: number; h: number; data: Uint8Array } {
  const d = PNG.sync.read(Buffer.from(bytes));
  return { w: d.width, h: d.height, data: new Uint8Array(d.data) };
}

/** 用真实脚本跑一遍（走 L1 的 java 桥 + Packages/JavaImporter） */
async function runScript(bytes: Uint8Array, src: string): Promise<unknown> {
  const variables = createVariableStore();
  const jsEval = createJsEvaluator({ variables });
  const env = { baseUrl: src, variables, jsEval, jsEvalSync: jsEval } as never;
  return new AnalyzeRule(env).runJs(JM_SCRIPT, { result: bytes, src });
}

const W = 6;

test('① 保真度：脚本产出与独立参照实现逐字节一致（含 remainder≠0 的错位情形）', async () => {
  const num = numOf(BOOK_ID, IMG_ID);
  assert.ok(num >= 2 && num % 2 === 0, `num 应为偶数，实际 ${num}`);
  const y = 7;
  const H = num * y + 3; // 故意留余数：dest 边界会相对条边界错位
  const input = makeImage(W, H);

  const out = (await runScript(encodePng(input, W, H), SRC_URL)) as Uint8Array;
  assert.ok(out && out.length, `脚本应返回字节，实际 ${typeof out}`);
  const got = decodePng(out);
  const want = referenceDescramble(input, W, H, num);

  assert.equal(got.w, W, '宽度必须保持');
  assert.equal(got.h, H, '高度必须保持');
  assert.deepEqual(Array.from(got.data), Array.from(want), '像素必须与参照实现完全一致');
  // 顺带证明「真的干活了」：输出与输入不同（否则等于原图直返）
  assert.notDeepEqual(Array.from(got.data), Array.from(input), '输出不应与输入相同（说明确实重排了）');
});

test('② 往返：高度能被 num 整除时，脚本对「已打乱的图」能还原出原图', async () => {
  const num = numOf(BOOK_ID, IMG_ID);
  const H = num * 8; // 整除 ⇒ dest 与条边界对齐，该变换是自身的逆（整条竖切反转）
  const original = makeImage(W, H);
  const scrambled = referenceDescramble(original, W, H, num);
  assert.notDeepEqual(Array.from(scrambled), Array.from(original), '前提：打乱后应与原图不同');

  const out = (await runScript(encodePng(scrambled, W, H), SRC_URL)) as Uint8Array;
  const got = decodePng(out);
  assert.deepEqual(Array.from(got.data), Array.from(original), '必须还原出原图');
});

test('③ 早退分支：gif / bookId < 220980 原样返回（不得被二次处理）', async () => {
  const num = numOf(BOOK_ID, IMG_ID);
  const H = num * 8;
  const img = encodePng(makeImage(W, H), W, H);

  const gifSrc = `https://cdn.example.com/media/photos/${BOOK_ID}/${IMG_ID}.gif`;
  const byGif = (await runScript(img, gifSrc)) as Uint8Array;
  assert.deepEqual(Array.from(byGif), Array.from(img), 'gif 应原样返回');

  const smallSrc = 'https://cdn.example.com/media/photos/200000/9.jpg';
  const byId = (await runScript(img, smallSrc)) as Uint8Array;
  assert.deepEqual(Array.from(byId), Array.from(img), 'bookId < 220980 应原样返回');
});

test('④ 不支持的格式必须抛错带原因（不得静默回退原图）', async () => {
  const webp = new Uint8Array(24);
  webp.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  webp.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  await assert.rejects(
    () => runScript(webp, SRC_URL),
    (e: Error) => {
      assert.match(e.message, /不支持|webp|WASM/i, `错误信息应说明原因：${e.message}`);
      return true;
    },
    'webp 必须显式报错（由引擎层留痕），不能静默',
  );
});
