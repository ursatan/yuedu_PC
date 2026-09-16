/**
 * 图片二次解密测试（对齐 Legado ImageUtils.decode / ContentRule.imageDecode）
 *  ① AES/CBC/NoPadding（51漫画写法：key/iv 由 charCode 拼出）
 *  ② AES/CBC/PKCS7（漫蛙写法：key=iv，且依赖 cache.get 绑定）
 *  ③ 恒等规则（`result`，七猫写法）原样返回
 *  ④ 未声明规则 → null（调用方回传原图）
 *  ⑤ 规则抛错/返回非法类型 → null（不让解密失败打断阅读）
 *  ⑥ content() 回传 imageDecode 标记（前端据此走服务端代理）
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCipheriv } from 'node:crypto';
import { LegadoEngine } from '../engine';
import { compileBookSource } from '../model/book-source';
import type { EngineContext, HttpResponse } from '@yuedu/core';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '@yuedu/core';

const BASE = 'https://img.test';

function makeCtx(pages: Record<string, string> = {}): EngineContext {
  return {
    reqId: 'img-test',
    sourceId: 'test',
    signal: new AbortController().signal,
    http: {
      async request(url: string): Promise<HttpResponse> {
        const body = pages[url] ?? pages['*'] ?? '<html><body></body></html>';
        return { status: 200, headers: { 'content-type': 'text/html' }, body, url };
      },
    },
    sandbox: { async eval() { return ''; } } as never,
    trace: createTraceSink(),
    variables: createVariableStore(),
    storage: createMemoryKeyValueStore(),
  };
}

/** 与源脚本同构的 key（102_53_... → 'f5d9...'） */
const KEY51 = '102_53_100_57_54_53_100_102_55_53_51_51_54_50_55_48'
  .split('_')
  .map((n) => String.fromCharCode(parseInt(n, 10)))
  .join('');
const IV51 = '57_55_98_54_48_51_57_52_97_98_99_50_102_98_101_49'
  .split('_')
  .map((n) => String.fromCharCode(parseInt(n, 10)))
  .join('');

/** 造一张假图（0xFFD8FF... 的 JPEG 头 + 若干字节，长度对齐 16 的倍数供 NoPadding 用） */
const PLAIN = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(60, 7),
]);

function aesEncrypt(plain: Buffer, key: string, iv: string, algo = 'aes-128-cbc', pad = true): Buffer {
  const c = createCipheriv(algo, Buffer.from(key, 'utf-8'), Buffer.from(iv, 'utf-8'));
  c.setAutoPadding(pad);
  return Buffer.concat([c.update(plain), c.final()]);
}

function makeRule(imageDecode: string, over: Record<string, unknown> = {}) {
  const out = compileBookSource({
    bookSourceUrl: BASE,
    bookSourceName: '图片解密源',
    bookSourceType: 2,
    searchUrl: `${BASE}/s?q={{key}}`,
    ruleSearch: { bookList: '.item', name: 'a@text', bookUrl: 'a@href' },
    ruleBookInfo: { name: 'h1@text', tocUrl: '{{baseUrl}}' },
    ruleToc: { chapterList: '#list li', chapterName: 'a@text', chapterUrl: 'a@href' },
    ruleContent: { content: 'div.pages@html', imageDecode },
    ...over,
  });
  assert.ok(out.ok && out.rule, 'compile 失败');
  return out.rule!;
}

test('图片解密①: AES/CBC/NoPadding（51漫画写法）解出原始字节', async () => {
  const encrypted = aesEncrypt(PLAIN, KEY51, IV51, 'aes-128-cbc', false);
  const js = `function decryptImage(src) {
  const key = "102_53_100_57_54_53_100_102_55_53_51_51_54_50_55_48".split("_").map(n => String.fromCharCode(parseInt(n))).join("");
  const iv  = "57_55_98_54_48_51_57_52_97_98_99_50_102_98_101_49".split("_").map(n => String.fromCharCode(parseInt(n))).join("");
  const cipher = java.createSymmetricCrypto("AES/CBC/NoPadding", key, iv);
  return cipher.decrypt(src);
}
decryptImage(result);`;
  const rule = makeRule(js);
  const out = await new LegadoEngine().decodeImage(
    rule as never,
    { url: `${BASE}/i/1.jpg`, bytes: new Uint8Array(encrypted) },
    makeCtx(),
  );
  assert.ok(out, '应返回解密结果');
  assert.deepEqual(Buffer.from(out), PLAIN, '解密后与原始字节一致（NoPadding 不去尾）');
});

test('图片解密②: AES/CBC/PKCS7（漫蛙写法，key=iv，用 cache.get）', async () => {
  const key = 'my2ecret782ecret';
  const encrypted = aesEncrypt(PLAIN, key, key, 'aes-128-cbc', true);
  const js = `key = cache.get("manwa_aes_key") || "my2ecret782ecret";
java.createSymmetricCrypto("aes/cbc/pkcs7padding", key, key).decrypt(result)`;
  const rule = makeRule(js);
  const out = await new LegadoEngine().decodeImage(
    rule as never,
    { url: `${BASE}/i/2.jpg`, bytes: new Uint8Array(encrypted) },
    makeCtx(),
  );
  assert.ok(out, '应返回解密结果');
  assert.deepEqual(Buffer.from(out), PLAIN, 'PKCS7 去填充后与原始字节一致');
});

test('图片解密③: 恒等规则（result）原样返回', async () => {
  const rule = makeRule('result');
  const out = await new LegadoEngine().decodeImage(
    rule as never,
    { url: `${BASE}/i/3.jpg`, bytes: new Uint8Array(PLAIN) },
    makeCtx(),
  );
  assert.ok(out);
  assert.deepEqual(Buffer.from(out), PLAIN);
});

test('图片解密④: 未声明规则 → null（调用方回传原图）', async () => {
  const rule = makeRule('');
  const out = await new LegadoEngine().decodeImage(
    rule as never,
    { url: `${BASE}/i/4.jpg`, bytes: new Uint8Array(PLAIN) },
    makeCtx(),
  );
  assert.equal(out, null);
});

test('图片解密⑤: 规则抛错/返回非法值 → null（不打断阅读）', async () => {
  const boom = await new LegadoEngine().decodeImage(
    makeRule('throw new Error("boom")') as never,
    { url: `${BASE}/i/5.jpg`, bytes: new Uint8Array(PLAIN) },
    makeCtx(),
  );
  assert.equal(boom, null);
  const notBytes = await new LegadoEngine().decodeImage(
    makeRule(`"我不是字节"`) as never,
    { url: `${BASE}/i/6.jpg`, bytes: new Uint8Array(PLAIN) },
    makeCtx(),
  );
  assert.equal(notBytes, null);
});

test('图片解密⑥: content() 回传 imageDecode / detail() 回传 coverDecode 标记', async () => {
  const rule = makeRule('result', {
    coverDecodeJs: 'result',
  });
  const ctx = makeCtx({
    '*': '<html><body><h1>漫画</h1><ul id="list"><li><a href="/c/1.html">第1话</a></li></ul></body></html>',
    [`${BASE}/c/1.html`]: '<html><body><div class="pages"><img src="/i/1.jpg"></div></body></html>',
  });
  const engine = new LegadoEngine();
  const d = await engine.detail(rule as never, { action: 'detail', id: JSON.stringify({ bookUrl: `${BASE}/book/1/` }) }, ctx);
  assert.equal(d.coverDecode, true, '封面解密标记');
  const c = await engine.content(rule as never, { action: 'content', id: JSON.stringify(d.chapters![0]!.payload) }, ctx);
  assert.equal(c.imageDecode, true, '正文图片解密标记');
  assert.deepEqual(c.paragraphs, [`${BASE}/i/1.jpg`]);
});
