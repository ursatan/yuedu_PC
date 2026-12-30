/**
 * R97（优化项 O5）回归锁：**默认封面底图的取字节策略**。
 *
 * 背景：内置占位图是 600×900 整图，卡片只显示一两百 CSS px；同尺寸 WebP 重编码
 * 96,935 → 33,070 B（按卡片显示尺寸比平均通道差 1.41）。但偏好里存的是**路径字符串**
 * （契约默认 `/assets/default-cover.jpg`），换扩展名会让老数据 404 ⇒ 只能靠 `image-set()`
 * 在同一条 `background-image` 里按浏览器支持的类型挑字节。
 *
 * 三条必须成立，否则表现都是「封面空白」这种静默故障：
 *   ① 支持 image-set + 内置图 ⇒ 输出两档（webp 在前、jpg 兜底，都带 `type()`）；
 *   ② 自定义图（`blob:` / 用户路径）⇒ 只有一份字节，不许硬塞 webp 变体；
 *   ③ 不支持 image-set ⇒ 只能输出 `url()`（输出浏览器解析不了的值 = 整条声明被丢弃）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUILT_IN_DEFAULT_COVER_WEBP, coverBackgroundImage } from '../src/utils/cover-bg';

const BUILT_IN = '/assets/default-cover.jpg';
const OK = { builtIn: BUILT_IN, imageSet: true };
const NO = { builtIn: BUILT_IN, imageSet: false };

test('R97 ① 支持 image-set：内置图输出 webp + jpg 两档，且都带 type()', () => {
  const v = coverBackgroundImage(BUILT_IN, OK);
  assert.match(v, /^image-set\(/);
  assert.ok(v.includes(BUILT_IN_DEFAULT_COVER_WEBP), '必须包含 WebP 变体');
  assert.ok(v.includes(BUILT_IN), '必须保留 JPEG 兜底（同一路径，老数据不 404）');
  assert.equal(v.match(/type\("image\/webp"\)/g)?.length, 1);
  assert.equal(v.match(/type\("image\/jpeg"\)/g)?.length, 1);
  assert.ok(v.indexOf('webp') < v.indexOf('jpeg'), 'WebP 排在前面（同尺寸时按顺序挑支持的）');
  // 不能带 `1x` / `2x` 描述符：两档是同尺寸的不同编码，写了会让浏览器按 DPR 挑错
  assert.doesNotMatch(v, /\b[12]x\b/);
});

test('R97 ② 自定义图：只发它自己那一份（不硬塞 webp 变体）', () => {
  const blob = 'blob:http://127.0.0.1:3000/8f3a';
  assert.equal(coverBackgroundImage(blob, OK), `url("${blob}")`);
  const userPath = '/api/blobs/my-cover';
  assert.equal(coverBackgroundImage(userPath, OK), `url("${userPath}")`);
});

test('R97 ③ 不支持 image-set：一律 url()，且空值回落到内置图', () => {
  assert.equal(coverBackgroundImage(BUILT_IN, NO), `url("${BUILT_IN}")`);
  assert.equal(coverBackgroundImage('', OK), `image-set(url("${BUILT_IN_DEFAULT_COVER_WEBP}") type("image/webp"), url("${BUILT_IN}") type("image/jpeg"))`);
  // 引号要转义，不能拼出非法 CSS
  const weird = 'blob:http://h/1"2';
  assert.equal(coverBackgroundImage(weird, OK), 'url("blob:http://h/1\\"2")');
});
