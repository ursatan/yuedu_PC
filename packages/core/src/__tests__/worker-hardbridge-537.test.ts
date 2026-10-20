/**
 * `#537` **bitmap 桥三条优化**回归锁（用户 10-20 指示「完成」）：
 *  ① 句柄空闲 30s 自动回收（`now` 注入 ⇒ 免时钟造假）；
 *  ② compress 走 SAB 原始字节回包（status=3，免 base64/JSON 化）—— 与 L1 逐字节对拍；
 *  ③ draw/fill/release 并入**有序**非阻塞通道 —— 保序由「draw 后立刻 compress 仍看得见」
 *     间接证明（若乱序，白点会丢）。
 *
 * 对拍纪律同 `#526`：只测 worker = 把源从「能用」改成「不能用」，所以每条都拉 L1 作基线。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { hostRpc, createHybridJsEvaluator } from '../selector/js';
import { createWorkerSandboxPool, RAW_REPLY_FIELD } from '../sandbox/worker-pool';
import { sweepBitmapHandles } from '../selector/js';
import { createVariableStore } from '../store';

/** 8×8 PNG：纯色底 + 左上角一个白点（白点是③保序判据：丢了就是乱序） */
function tinyPng(): Uint8Array {
  const png = new PNG({ width: 8, height: 8 });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = 10;
    png.data[i + 1] = 20;
    png.data[i + 2] = 30;
    png.data[i + 3] = 255;
  }
  png.data[0] = 255;
  png.data[1] = 255;
  png.data[2] = 255;
  return new Uint8Array(PNG.sync.write(png));
}

/** 经宿主句柄表持一张图（与 worker rpc 同一张表） */
async function holdPng(): Promise<number> {
  const r = (await hostRpc(undefined, 'bitmap', { op: 'decode', bytes: tinyPng() })) as { id: number };
  assert.ok(r.id > 0, '宿主未返回句柄');
  return r.id;
}

test('① 句柄空闲 30s 自动回收：到期释放、活跃保留、失效句柄明确报错', async () => {
  const id = await holdPng();
  // 未到期（10s）⇒ 不动
  assert.equal(sweepBitmapHandles(Date.now() + 10_000), 0, '未到期就被回收了');
  // 到期（60s）⇒ 释放
  assert.equal(sweepBitmapHandles(Date.now() + 60_000), 1, '到期未回收');
  // 失效句柄 ⇒ 明确抛错，不静默
  await assert.rejects(
    () => hostRpc(undefined, 'bitmap', { op: 'compress', id, format: 'PNG', quality: 100 }),
    /句柄失效/,
    '回收后的句柄应明确报错',
  );
  // 活跃句柄（刚持有）在别的句柄到期时不受影响（10s < 30s 阈值）
  const id2 = await holdPng();
  assert.equal(sweepBitmapHandles(Date.now() + 10_000), 0, '活跃句柄被误回收');
  const ok = (await hostRpc(undefined, 'bitmap', { op: 'compress', id: id2, format: 'PNG', quality: 100 })) as Record<string, unknown>;
  assert.ok(ok[RAW_REPLY_FIELD], '活跃句柄应仍可 compress');
});

test('② compress 二进制回包：宿主标记原始字节，且 worker 与 L1 逐字节一致', async () => {
  const id = await holdPng();
  const r = (await hostRpc(undefined, 'bitmap', { op: 'compress', id, format: 'PNG', quality: 100 })) as Record<string, unknown>;
  const raw = r[RAW_REPLY_FIELD];
  assert.ok(raw instanceof Uint8Array, 'compress 未走原始字节回包');
  assert.ok(raw.length > 0, '编码出 0 字节');
  // `#128` 体积策略：compress(PNG) 默认改输 JPEG ⇒ magic 是 FF D8 FF（不是 PNG 头）
  assert.deepEqual([...raw.subarray(0, 3)], [0xff, 0xd8, 0xff], '回包字节不是 JPEG（#128 策略）');

  // worker 路径对拍：L1 与 worker 编出的 PNG 应逐字节相同（同一份 android-graphics 实现）
  const code = [
    'var Magua = new JavaImporter();',
    'Magua.importPackage(Packages.java.io, Packages.android.graphics);',
    'with (Magua) {',
    '  var bytes = Packages.android.util.Base64.decode(imgB64, 0);',
    '  var img = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);',
    '  var out = new ByteArrayOutputStream();',
    '  img.compress(Bitmap.CompressFormat.PNG, 100, out);',
    '  Packages.android.util.Base64.encodeToString(out.toByteArray(), 2);',
    '}',
  ].join('\n');
  const vars = createVariableStore();
  const l1 = String(await Promise.resolve(createHybridJsEvaluator({ variables: vars })(code, { imgB64: Buffer.from(tinyPng()).toString('base64') })));
  const pool = createWorkerSandboxPool({ size: 1 });
  const wk = String(await Promise.resolve(createHybridJsEvaluator({ variables: createVariableStore(), pool })(code, { imgB64: Buffer.from(tinyPng()).toString('base64') })));
  assert.ok(l1.length > 100, `L1 基线不对：${l1.slice(0, 40)}`);
  assert.equal(wk, l1, 'worker（二进制回包）与 L1 编出的 PNG 不一致');
  // 注：pool 无 close API（worker 随进程退出回收）
});

test('③ 免回复 op 保序：drawBitmap/drawColor 后立刻 compress，worker 与 L1 逐字节一致', async () => {
  const code = [
    'var Magua = new JavaImporter();',
    'Magua.importPackage(Packages.java.io, Packages.android.graphics);',
    'with (Magua) {',
    '  var bytes = Packages.android.util.Base64.decode(imgB64, 0);',
    '  var img = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);',
    '  var w = img.getWidth(); var h = img.getHeight();',
    '  var dst = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);',
    '  var canvas = new Canvas(dst);',
    '  canvas.drawColor(0xFF336699);',           // 免回复：fill
    '  canvas.drawBitmap(img, 0, 0);',           // 免回复：draw（左上角白点的来源）
    '  var out = new ByteArrayOutputStream();',
    '  dst.compress(Bitmap.CompressFormat.PNG, 100, out);', // 同步：必须看得到前两次绘制
    '  Packages.android.util.Base64.encodeToString(out.toByteArray(), 2);',
    '}',
  ].join('\n');
  const bindings = { imgB64: Buffer.from(tinyPng()).toString('base64') };
  const l1 = String(await Promise.resolve(createHybridJsEvaluator({ variables: createVariableStore() })(code, bindings)));
  const pool = createWorkerSandboxPool({ size: 1 });
  const wk = String(await Promise.resolve(createHybridJsEvaluator({ variables: createVariableStore(), pool })(code, bindings)));
  // 注：pool 无 close API（worker 随进程退出回收）
  assert.ok(l1.length > 100, `L1 基线不对：${l1.slice(0, 40)}`);
  assert.equal(wk, l1, '免回复 op 疑似乱序/丢失：worker 与 L1 像素不一致');
});
