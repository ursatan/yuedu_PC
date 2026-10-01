/**
 * 回归锁（用户 2026-10-01 Add）：图片二次解密的 `result` 必须带 **InputStream 语义**。
 *
 * ## 缺陷现象
 * 🥝猕猴桃漫画（及逐字相同的「漫蛙」）`coverDecodeJs` 首行是 `const view = result.readAllBytes();`
 * 本仓此前只给 `Uint8Array` ⇒ `TypeError: result.readAllBytes is not a function`
 * ⇒ `decodeImage` 返回 `null` ⇒ 服务端**回传未解密的乱码字节** ⇒ 浏览器 `@error`
 * ⇒ 发现页 49 张卡片全部显示默认封面（用户截图）。
 *
 * ## 为什么是「整类」而不是单源
 * 上游 `OkHttpStreamFetcher.kt:129-146` 对同一个 `ImageUtils.decode` 传**两种类型**：
 * 封面传 `byteStream()`（InputStream）、正文图传 `bytes()`（ByteArray）。
 * 源脚本是按「拿到什么就用什么」写的 ⇒ 两种形态都必须能跑。
 *
 * ## 本测试锁三件事
 * ① `readAllBytes()` 能用，且返回**副本**（Java 语义：读掉流并返回副本，不是返回自身）。
 * ② 下标 / `length` / `slice()` **不受影响**（ByteArray 那一路不能因此坏掉）。
 * ③ 挂的方法**非枚举** —— 否则 `isCloneable` 判失败，含图片字节的脚本被静默推回 L1
 *    （与 `json-map-binding.test.ts` 锁的是同一条纪律）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asImageStreamResult } from '../selector/image-bytes';

const BYTES = Uint8Array.from([0x8c, 0xfb, 0xe9, 0xe5, 0x47, 0xc5, 0xcb, 0x56]);

test('图片解密①: readAllBytes() 返回全部字节（副本，不是自身）', () => {
  const r = asImageStreamResult(BYTES);
  const view = (r as unknown as { readAllBytes: () => Uint8Array }).readAllBytes();
  assert.deepEqual([...view], [...BYTES], '内容一致');
  assert.notEqual(view, r, '必须返回副本：源脚本拿 view 切片/原地改都不得影响 result');
});

test('图片解密②: 下标写法（ByteArray 语义）照旧可用', () => {
  const r = asImageStreamResult(BYTES);
  assert.equal(r[0], 0x8c, 'result[0] 仍是首字节');
  assert.equal(r.length, BYTES.length);
  assert.deepEqual([...r.slice(0, 2)], [0x8c, 0xfb], 'slice 正常');
});

test('图片解密③: 挂的方法必须非枚举（不得新增可枚举面）', () => {
  const r = asImageStreamResult(BYTES) as unknown as Record<string, unknown>;
  for (const m of ['readAllBytes', 'available', 'readBytes', 'close']) {
    assert.equal(typeof r[m], 'function', `${m} 存在`);
    assert.ok(!Object.keys(r).includes(m), `${m} 不可枚举（Object.keys 不得出现）`);
    assert.ok(!Object.values(r).includes(r[m]), `${m} 不可枚举（Object.values 不得出现）`);
  }
  /**
   * ⚠️ `Object.keys` 里出现 `'0'..'7'` 是 **TypedArray 自带的索引**（不是我们挂的），
   * 改动前就如此。图片解密这条路径本来就落在 L1（`isCloneable` 对 `Uint8Array`
   * 一律判 false，因为它的原型不是 `Object.prototype`）⇒ 挂不挂方法都在 L1，
   * 非枚举是「不引入新的可枚举属性」这一条底线，不是性能开关。
   */
  assert.deepEqual(Object.keys(r), [...BYTES.keys()].map(String), '只多出 TypedArray 自己的索引');
});

test('图片解密④: 幂等 + 其余流方法语义正确', () => {
  const r = asImageStreamResult(BYTES);
  const again = asImageStreamResult(r);
  assert.equal(again, r, '重复调用返回同一个对象（不重复挂方法）');
  const s = r as unknown as {
    available: () => number;
    readBytes: (n: number) => Uint8Array;
    close: () => void;
  };
  assert.equal(s.available(), BYTES.length, '内存字节 available = 全长');
  assert.deepEqual([...s.readBytes(2)], [0x8c, 0xfb], 'readBytes(n) 取前 n 字节');
  assert.equal(s.close(), undefined, 'close() 空实现不抛');
});

test('图片解密⑤: 不改动调用方传入的那个数组（真源只应改 result 指向的对象）', () => {
  const src = Uint8Array.from([1, 2, 3]);
  const r = asImageStreamResult(src);
  assert.equal(r, src, '就是同一个数组（避免多一次拷贝）');
  (r as unknown as { readAllBytes: () => Uint8Array }).readAllBytes();
  assert.deepEqual([...src], [1, 2, 3], '调用流方法不会改动原字节');
});