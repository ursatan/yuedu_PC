/**
 * 回归锁：`imgSrc()` 的 **缩略图宽度**参数（R98 / D-14 落地后）。
 *
 * 为什么单独锁：`w` 一旦被**默认**带上（或对动图/正文图也带上），服务端就会开始转码 ——
 * 漫画动图只剩第一帧、阅读器插图被重压，而症状是「图糊了/不动了」，很难归因。
 * 所以这里钉死三条：只有显式传 `thumbWidth` 才带 `w`；越界值**不传**（与服务端同区间）；
 * 不走代理的地址（`data:` / `blob:` / 相对路径）一个字符都不改。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imgSrc } from '../src/utils/img';

const URL_JPG = 'https://cdn.example.com/cover/a.jpg';

test('R98 ① 显式传 thumbWidth 才带 `w`（且与 cover 共存）', () => {
  const withThumb = new URLSearchParams(imgSrc(URL_JPG, { sourceId: 's1', cover: true, thumbWidth: 360 }).split('?')[1]);
  assert.equal(withThumb.get('w'), '360');
  assert.equal(withThumb.get('cover'), '1');
  assert.equal(withThumb.get('sid'), 's1');

  const noThumb = new URLSearchParams(imgSrc(URL_JPG, { sourceId: 's1', cover: true }).split('?')[1]);
  assert.equal(noThumb.get('w'), null, '不传就必须完全没有 w（默认行为不许变）');

  // 正文图 / 字典图这类不带 thumbWidth 的调用保持原样
  assert.equal(new URLSearchParams(imgSrc(URL_JPG).split('?')[1]).get('w'), null);
});

test('R98 ② 越界宽度一律不传（与服务端 parseCoverThumbWidth 同区间 64–1024）；小数四舍五入', () => {
  for (const bad of [0, 32, 63, 1025, 4096, Number.NaN]) {
    const q = new URLSearchParams(imgSrc(URL_JPG, { cover: true, thumbWidth: bad }).split('?')[1]);
    assert.equal(q.get('w'), null, `thumbWidth=${bad} 不该带 w`);
  }
  for (const ok of [64, 360, 1024]) {
    const q = new URLSearchParams(imgSrc(URL_JPG, { cover: true, thumbWidth: ok }).split('?')[1]);
    assert.equal(q.get('w'), String(ok));
  }
  // 小数按四舍五入成整数像素（DPR 折算会算出小数；服务端只认 `^\d+$`）
  const rounded = new URLSearchParams(imgSrc(URL_JPG, { cover: true, thumbWidth: 360.6 }).split('?')[1]);
  assert.equal(rounded.get('w'), '361');
});

test('R98 ③ 不走代理的地址原样返回（data: / blob: / 相对路径）', () => {
  const dataUrl = 'data:image/png;base64,iVBORw0KGgo=';
  assert.equal(imgSrc(dataUrl, { thumbWidth: 360 }), dataUrl);
  assert.equal(imgSrc('blob:http://x/1', { thumbWidth: 360 }), 'blob:http://x/1');
  assert.equal(imgSrc('/local/a.png', { thumbWidth: 360 }), '/local/a.png');
});
