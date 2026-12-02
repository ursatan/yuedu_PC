/**
 * drpy lazy 脚本执行器用例（`#891` C3）。
 *
 * 真实规则（`007影视.js`）的 lazy 会改写 `input`、调用 `request()`、`unescape/base64Decode`，
 * 并在需要外部解析时返回 `{jx:1,url,header}`。这里把这些形态都锁住。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isLazyScript, normalizeLazyOutput, runLazy } from './lazy';

test('isLazyScript：只认 js: 前缀', () => {
  assert.equal(isLazyScript('js:var a=1;'), true);
  assert.equal(isLazyScript('  js: input="x"'), true);
  assert.equal(isLazyScript('var a=1;'), false);
  assert.equal(isLazyScript(''), false);
});

test('runLazy：改写 input 作为输出（真实规则的主流写法）', () => {
  const r = runLazy('js: input = "https://cdn/x.m3u8";', 'https://site/v/1.html', {
    request: () => '',
  });
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.output, 'https://cdn/x.m3u8');
});

test('runLazy：request() 注入可用，正则提取 + base64Decode', () => {
  const r = runLazy(
    `js: var m = request(input).match(/PLAY=(.*)/); input = base64Decode(m[1]);`,
    'https://site/v/1.html',
    { request: () => `PLAY=${Buffer.from('https://cdn/y.mp4', 'utf8').toString('base64')}` },
  );
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.output, 'https://cdn/y.mp4');
});

test('runLazy：result 优先于 input（部分规则用 result 输出）', () => {
  const r = runLazy('js: result = "R"; input = "I";', 'x', { request: () => '' });
  assert.equal(r.ok, true);
  assert.equal(r.output, 'R');
});

test('runLazy：没产出结果 / 脚本报错 / 死循环都如实失败', () => {
  // 脚本没写 result 也没改 input 时，原样回传 input（lazy 里这是合法的 pass-through）
  assert.equal(runLazy('js: var a=1;', 'x', { request: () => '' }).output, 'x');
  // 输入本身为空且脚本没产出，才算失败
  assert.equal(runLazy('js: var a=1;', '', { request: () => '' }).ok, false);
  const bad = runLazy('js: throw new Error("boom");', 'x', { request: () => '' });
  assert.equal(bad.ok, false);
  assert.match(bad.reason ?? '', /boom/);

  const t0 = Date.now();
  const hang = runLazy('js: while(true){}', 'x', { request: () => '', timeoutMs: 300 });
  assert.equal(hang.ok, false);
  assert.ok(Date.now() - t0 < 2000, '超时必须生效');
});

test('normalizeLazyOutput：字符串直链 / 带 header 的对象 / jx>0 标解析', () => {
  assert.deepEqual(normalizeLazyOutput(' https://cdn/a.m3u8 '), { url: 'https://cdn/a.m3u8' });

  const o = normalizeLazyOutput({
    jx: 0,
    url: 'https://cdn/b.mp4',
    header: JSON.stringify({ Referer: 'https://site/', 'User-Agent': 'UA' }),
  });
  assert.equal(o?.url, 'https://cdn/b.mp4');
  assert.equal(o?.headers?.['Referer'], 'https://site/');
  assert.equal(o?.parse, false);

  const p = normalizeLazyOutput({ jx: 1, url: 'https://jx/?url=x', parse: 1 });
  assert.equal(p?.parse, true, '需要外部解析的必须标出来，由引擎拒绝（不内置 parse）');
  assert.equal(normalizeLazyOutput({}), undefined);
});
