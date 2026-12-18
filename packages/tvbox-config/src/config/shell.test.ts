/**
 * 配置外壳解开的用例。
 *
 * 重点覆盖两类：
 *  ① 真实语料里**大量存在**的 JSONC（`//` 注释、尾逗号）——`data/TVBox` 里 41% 的配置靠它才解析得出来；
 *  ② `hex-dollar` 与 `;pk;` 两种加密形态的**往返自洽**（语料里没有样本，只能自加密再解，见 shell.ts 注释）。
 */

import { createCipheriv } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { unwrapConfigShell, unwrapPkShell } from './shell';

/**
 * 按上游布局造一份 `hex-dollar` 外壳。
 *
 * 布局（这一点很容易造错）：`hex("$#"+key+"#$") + hex(密文) + hex(iv13)`
 * —— `2423` 不是额外前缀，它就是 `$#` 的十六进制；`2324` 是 `#$` 的十六进制。
 * key 必须小写：上游把整串 `toLowerCase()` 之后再切 key。
 */
function makeDollarShell(json: string, key: string, iv13: string): string {
  const iv = (iv13 + '0'.repeat(3)).slice(0, 16);
  const c = createCipheriv('aes-128-cbc', Buffer.from(key, 'latin1'), Buffer.from(iv, 'latin1'));
  const dataHex = Buffer.concat([c.update(json, 'utf8'), c.final()]).toString('hex');
  const head = Buffer.from(`$#${key}#$`, 'latin1').toString('hex');
  const trailer = Buffer.from(iv13, 'latin1').toString('hex');
  return `${head}${dataHex}${trailer}`;
}

test('明文 JSON 直接过', () => {
  const r = unwrapConfigShell('{"sites":[{"key":"a","api":"https://x/api.php/provide/vod/","type":1}]}');
  assert.equal(r.ok, true);
  assert.equal(r.kind, 'plain');
  assert.equal((r.json as { sites: unknown[] }).sites.length, 1);
});

test('JSONC：// 注释 + 尾逗号 + BOM 都要能吃下（真实语料主力形态）', () => {
  const text = '\uFEFF//公众号【云星日记】\n//使用方法: 上传到内部储存目录\n{"urls":[{"url":"clan://localhost/TVBox/lib/a.json","name":"A"},],}';
  const r = unwrapConfigShell(text);
  assert.equal(r.ok, true, r.reason);
  const urls = (r.json as { urls: Array<{ name: string }> }).urls;
  assert.equal(urls.length, 1);
  assert.equal(urls[0]?.name, 'A');
});

test('base64-star：8 位标记后的 base64', () => {
  const json = '{"sites":[]}';
  const b64 = Buffer.from(json, 'utf8').toString('base64');
  const r = unwrapConfigShell(`ab12CD34**${b64}`);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.kind, 'base64-star');
  assert.deepEqual(r.json, { sites: [] });
});

test('裸 hex：解出 JSON 文本才算数', () => {
  const hex = Buffer.from('{"sites":[]}', 'utf8').toString('hex');
  const r = unwrapConfigShell(hex);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.kind, 'hex');
  assert.deepEqual(r.json, { sites: [] });
});

test('hex-dollar：自造密文往返（语料无样本，只能证明算法自洽）', () => {
  const json = '{"sites":[{"key":"k","api":"csp_Demo","type":3}]}';
  const key = 'qw12er34as56zx78'; // 16 位小写
  const iv13 = 'iv0123456789a';
  const raw = makeDollarShell(json, key, iv13);

  const r = unwrapConfigShell(raw);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.kind, 'hex-dollar');
  assert.deepEqual(r.json, JSON.parse(json));
});

test('hex-dollar：key 长度不足要右补 0（上游 rightPadding 语义）', () => {
  const json = '{"sites":[]}';
  // 10 位 key → 右补 6 个 0 到 16；加密侧也要按同样规则补，否则解不开
  const keyRaw = 'abcdefghij';
  const keyPadded = keyRaw + '000000';
  const iv13 = 'zzzzzzzzzzzzz';
  const raw = makeDollarShell(json, keyPadded, iv13);

  // 伪造的「短 key」外壳：key 段写成 10 位，但密文用补齐后的 key 加
  const forged = raw.replace(
    Buffer.from(`$#${keyPadded}#$`, 'latin1').toString('hex'),
    Buffer.from(`$#${keyRaw}#$`, 'latin1').toString('hex'),
  );
  const r = unwrapConfigShell(forged);
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(r.json, { sites: [] });
});

test('未知外壳：显式失败，不猜', () => {
  const r = unwrapConfigShell('这不是配置，只是一段中文说明');
  assert.equal(r.ok, false);
  assert.match(r.reason ?? '', /无法识别配置外壳/);
});

test('空内容：明确报空，不当成明文空对象', () => {
  const r = unwrapConfigShell('   \n  ');
  assert.equal(r.ok, false);
  assert.match(r.reason ?? '', /为空/);
});

test(';pk;：抓 hex → AES-128-ECB（key 右补 0）', async () => {
  const json = '{"sites":[]}';
  const key = 'pkkey';
  const keyPadded = (key + '0'.repeat(11)).slice(0, 16);
  const c = createCipheriv('aes-128-ecb', Buffer.from(keyPadded, 'latin1'), null);
  const hex = Buffer.concat([c.update(json, 'utf8'), c.final()]).toString('hex');

  const r = await unwrapPkShell(`https://cfg.example/a.txt;pk;${key}`, async (url) => {
    assert.equal(url, 'https://cfg.example/a.txt');
    return hex;
  });
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.kind, 'pk');
  assert.equal(r.targetUrl, 'https://cfg.example/a.txt');
  assert.deepEqual(r.json, { sites: [] });
});

test(';pk;：返回 HTML 错误页要点名，而不是含糊说解密失败', async () => {
  const r = await unwrapPkShell('https://cfg.example/a.txt;pk;k', async () => '<html>404</html>');
  assert.equal(r.ok, false);
  assert.match(r.reason ?? '', /不是十六进制/);
});
