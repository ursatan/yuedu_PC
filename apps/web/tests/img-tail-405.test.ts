/**
 * `#405①` 回归锁：封面/图片 URL 尾部的 `,{...}` 选项尾巴必须被拆开（上游在图片加载器里拆）。
 *
 * 实证（🎨咚漫 `ruleSearch.coverUrl` 尾段 `@js:`）：
 *   `https://cdn…/x.jpg?x-oss-process=image/resize,limit_0,m_fill,w_240,h_254/quality,q_70,{"headers":"{\"Referer\":\"https://m.dongmanmanhua.cn/dailySchedule\"}"}`
 * 旧行为：整串当 `<img src>` ⇒ 非法 URL ⇒ 封面 404/塌缩。
 * 修法：拆出主 URL + `Referer`（走 `/api/proxy` 的 `r=`）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imgSrc, splitImageUrlTail } from '../src/utils/img';

const COVER =
  'https://cdn.dongmanmanhua.cn/ce2c.jpg?x-oss-process=image/resize,limit_0,m_fill,w_240,h_254/quality,q_70,' +
  '{"headers":"{\\"Referer\\":\\"https://m.dongmanmanhua.cn/dailySchedule\\"}"}';

test('#405① splitImageUrlTail：拆出主 URL 与 Referer', () => {
  const r = splitImageUrlTail(COVER);
  assert.equal(r.url, 'https://cdn.dongmanmanhua.cn/ce2c.jpg?x-oss-process=image/resize,limit_0,m_fill,w_240,h_254/quality,q_70');
  assert.equal(r.referer, 'https://m.dongmanmanhua.cn/dailySchedule');
});

test('#405① imgSrc：URL 内 `,` 不受影响（只认 `,{` 尾巴），且 Referer 进 `r=`', () => {
  const out = imgSrc(COVER, { sourceId: 'src1', cover: true });
  assert.ok(out.startsWith('/api/proxy?'), out);
  const q = new URLSearchParams(out.slice(out.indexOf('?') + 1));
  assert.equal(q.get('u'), 'https://cdn.dongmanmanhua.cn/ce2c.jpg?x-oss-process=image/resize,limit_0,m_fill,w_240,h_254/quality,q_70');
  assert.equal(q.get('r'), 'https://m.dongmanmanhua.cn/dailySchedule');
  assert.equal(q.get('sid'), 'src1');
  assert.equal(q.get('cover'), '1');
});

test('#405① 对偶：无尾巴 → 原样；显式 referer 优先于尾巴', () => {
  assert.deepEqual(splitImageUrlTail('https://x/y.jpg?a=1,b=2'), { url: 'https://x/y.jpg?a=1,b=2' });
  const out = imgSrc(COVER, { referer: 'https://explicit/' });
  const q = new URLSearchParams(out.slice(out.indexOf('?') + 1));
  assert.equal(q.get('r'), 'https://explicit/');
});

test('#405① 对偶：尾巴不是合法 JSON ⇒ 原样返回（不猜、不改未知形态）', () => {
  const bad = 'https://x/y.jpg,{not-json';
  assert.deepEqual(splitImageUrlTail(bad), { url: bad });
});

test('#405① headers 为对象形态（非字符串）也认', () => {
  const r = splitImageUrlTail('https://x/y.jpg,{"headers":{"referer":"https://r/"}}');
  assert.equal(r.url, 'https://x/y.jpg');
  assert.equal(r.referer, 'https://r/');
});

// ---------------------------------------------------------------------------
// `#441` 内联 `data:image/…`（91视频：src 是 AES 密文的 base64 ⇒ 要经服务端解密）
// ---------------------------------------------------------------------------

const DATA_IMG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';

test('#441 imgSrc：`data:image/…` **带源 id** ⇒ 走 `/api/proxy`（源可声明解密规则）', () => {
  const out = imgSrc(DATA_IMG, { sourceId: 'src9', cover: true });
  assert.ok(out.startsWith('/api/proxy?'), out);
  const q = new URLSearchParams(out.slice(out.indexOf('?') + 1));
  assert.equal(q.get('u'), DATA_IMG);
  assert.equal(q.get('sid'), 'src9');
  assert.equal(q.get('cover'), '1');
});

test('#441 对偶：无源 id 的内联图**原样返回**（主题壁纸 / 本地书插图不吃这一跳）', () => {
  assert.equal(imgSrc(DATA_IMG), DATA_IMG);
  assert.equal(imgSrc('data:image/png;base64,iVBORw0KGgo=', { cover: true }), 'data:image/png;base64,iVBORw0KGgo=');
});

test('#441 对偶：非图片的 `data:`（本地书文本/字体）即使带源 id 也不代理', () => {
  assert.equal(imgSrc('data:text/plain;base64,aGVsbG8=', { sourceId: 'src9' }), 'data:text/plain;base64,aGVsbG8=');
  assert.equal(imgSrc('blob:http://x/1', { sourceId: 'src9' }), 'blob:http://x/1');
});
