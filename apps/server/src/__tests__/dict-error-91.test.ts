/**
 * R91 `P1-3`：`/api/dict/query` 错误形状收口（ADR-0005 的最后一处 `200 + {error}`）。
 *
 * 四组断言：
 *  ① 缺参 ⇒ **400** + `{ error: { code: 'BAD_BODY', message } }`；
 *  ② 上游取词失败 ⇒ **502** + `{ error: { code, message } }`（原来是 `200`）；
 *  ③ 成功 ⇒ **200** + `{ text }`，且**没有** `error` 字段（成功语义不许掺错误键）；
 *  ④ 静态锁：`apps/server/src` 的非测试源码里**不许再出现** `code(200).send({ error`。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import Fastify from 'fastify';

import { registerDictRoute } from '../routes/dict';

const BODY = { word: '词', urlRule: 'https://dict.test/?q={{key}}' };

function appWith(dictLookup: (input: unknown) => Promise<unknown>) {
  const app = Fastify({ logger: false });
  registerDictRoute(app, { hub: { dictLookup } as never });
  return app;
}

test('#R91 ① 缺参 ⇒ 400 + 对象形错误体', async () => {
  const app = appWith(async () => ({ text: 'x' }));
  try {
    const r = await app.inject({ method: 'POST', url: '/api/dict/query', payload: { word: '' } });
    assert.equal(r.statusCode, 400);
    const j = JSON.parse(r.body) as { error?: { code?: string; message?: string } };
    assert.equal(j.error?.code, 'BAD_BODY');
    assert.equal(typeof j.error?.message, 'string');
  } finally {
    await app.close();
  }
});

test('#R91 ② 上游失败 ⇒ 502（不再是 200）+ 对象形错误体', async () => {
  const app = appWith(async () => {
    throw Object.assign(new Error('取词超时'), { code: 'NET_TIMEOUT', detail: { url: 'https://dict.test/' } });
  });
  try {
    const r = await app.inject({ method: 'POST', url: '/api/dict/query', payload: BODY });
    assert.equal(r.statusCode, 502, '失败必须是 5xx，不许再用 200 伪装成功');
    const j = JSON.parse(r.body) as { error?: { code?: string; message?: string; detail?: unknown } };
    assert.equal(j.error?.code, 'NET_TIMEOUT');
    assert.equal(j.error?.message, '取词超时');
    assert.deepEqual(j.error?.detail, { url: 'https://dict.test/' });
  } finally {
    await app.close();
  }
});

test('#R91 ③ 成功 ⇒ 200 + {text}，且不带 error 键', async () => {
  const app = appWith(async () => ({ text: '释义' }));
  try {
    const r = await app.inject({ method: 'POST', url: '/api/dict/query', payload: BODY });
    assert.equal(r.statusCode, 200);
    const j = JSON.parse(r.body) as { text?: string; error?: unknown };
    assert.equal(j.text, '释义');
    assert.equal('error' in j, false, '成功响应不许掺 error 键（与 4xx/5xx 的判据分开）');
  } finally {
    await app.close();
  }
});

test('#R91 ④ 静态锁：服务端源码里 0 处 `code(200).send({ error`', () => {
  const ROOT = path.resolve(import.meta.dirname, '..');
  const hits: string[] = [];
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === '__tests__' || e.name === 'node_modules') continue;
        walk(p);
      } else if (e.name.endsWith('.ts') && !e.name.endsWith('.test.ts')) {
        const text = fs.readFileSync(p, 'utf8');
        // 只认「真的发响应」的写法；注释里提到它（本文件的说明、评审文档）不算
        for (const line of text.split('\n')) {
          if (/code\(200\)\s*\.\s*send\(\s*\{\s*error/.test(line) && !line.trim().startsWith('*')) {
            hits.push(`${path.relative(ROOT, p).split(path.sep).join('/')}: ${line.trim()}`);
          }
        }
      }
    }
  };
  walk(ROOT);
  assert.deepEqual(hits, [], `不许再用 200 表达失败（ADR-0005 决策 2）：\n${hits.join('\n')}`);
});
