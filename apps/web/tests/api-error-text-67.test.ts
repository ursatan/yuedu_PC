/**
 * **R67（B6 架构收敛）子项①**：前端不再各自 `String(e.error)` 拼错误文本。
 *
 * ## 修的是什么（不是洁癖）
 * 服务端 `SRV-05` 的统一错误体是 `{ error: { code, message, detail? } }` —— **对象**。
 * 而 `api.ts` 里 60 多处手写 `String(j.error ?? r.status)`：
 *  · 遇到对象形错误体 ⇒ 界面上真的显示 `[object Object]`；
 *  · 优先级还分三套（`error` 优先 / `message` 优先 / `detail` 优先），同一份响应在不同
 *    调用点给出不同文案；
 *  · 取不到字段就退化成裸状态码 `"502"`，换个调用点又要重想一遍。
 *
 * 现在统一走 `apiErrorText(body, fallback, prefer)`（唯一实现
 * `packages/core/src/contract/human-error.ts`，与 `humanizeErrorText` 同一份契约出口）。
 *
 * ## 判据
 *  ① 三档优先级与 `??` 链一致（`error` → `message` → `detail` 可换序）；
 *  ② 对象形错误体取出 `message`（绝不出现 `[object Object]`）；
 *  ③ 全取不到 ⇒ `String(fallback)`（与改前逐字节一致，R53 的 `describeRunError(null, 502) = '502'` 不破）；
 *  ④ **源码面**：`api.ts` / `user-data.ts` 不再出现 `String(j.error ?? …)` 这类手写拼接。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { apiErrorText } from '@yuedu/core/contract';
import { describeRunError } from '../src/api';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (...p: string[]): string => fs.readFileSync(path.join(HERE, ...p), 'utf8');

test('R67 ① 优先级：三档按 prefer 换序，其余两档兜底', () => {
  const body = { error: 'NETWORK@request', message: '站点太慢', detail: 'TLS 证书链' };
  assert.equal(apiErrorText(body, 502), 'NETWORK@request', '默认 error 优先（与原 42 处 ?? 链一致）');
  assert.equal(apiErrorText(body, 502, 'message'), '站点太慢');
  assert.equal(apiErrorText(body, 502, 'detail'), 'TLS 证书链');
  // 首选缺失 ⇒ 落到下一档（改前这里是裸状态码，现在能拿到有意义的文案）
  assert.equal(apiErrorText({ detail: '仅 detail' }, 502), '仅 detail');
  assert.equal(apiErrorText({ message: '仅 message' }, 502), '仅 message');
});

test('R67 ② 对象形错误体（SRV-05 envelope）不再变 [object Object]', () => {
  const envelope = { error: { code: 'BAD_REQUEST', message: '请求不被接受：缺 url' }, requestId: '7' };
  const s = apiErrorText(envelope, 400);
  assert.equal(s, '请求不被接受：缺 url', `对象形错误体要取 message（实际：${s}）`);
  assert.ok(!s.includes('[object Object]'), '这是本轮要消灭的串');
  // 只有 code 没有 message 的畸形体也要给出稳定串
  assert.equal(apiErrorText({ error: { code: 'INTERNAL_ERROR' } }, 500), 'INTERNAL_ERROR');
});

test('R67 ③ 取不到 ⇒ String(fallback)，与改前逐字节一致', () => {
  assert.equal(apiErrorText(null, 502), '502');
  assert.equal(apiErrorText(undefined, 404), '404');
  assert.equal(apiErrorText({}, 500), '500');
  assert.equal(apiErrorText({ error: '' }, 503), '503', '空串按「取不到」处理，落到兜底状态码');
  assert.equal(apiErrorText({ error: 'X' }, 'HTTP 502'), 'X');
  assert.equal(apiErrorText({}, 'HTTP 502'), 'HTTP 502', 'fallback 可以是文案而不是状态码');
  // R53 的口径不能被这轮改掉
  assert.equal(describeRunError(null, 502), '502');
});

test('R67 ④ 源码面：API 层不再手写错误体拼接', () => {
  const API = read('../src/api.ts');
  const USER_DATA = read('../src/user-data.ts');
  const RAW = /String\(\s*\(?(?:j|o|obj|res|body)\??\.(?:error|detail|message)/;
  for (const [name, src] of [['api.ts', API], ['user-data.ts', USER_DATA]] as const) {
    const hit = src.split('\n').map((l, i) => ({ l, i: i + 1 })).filter((x) => RAW.test(x.l));
    assert.equal(hit.length, 0, `${name} 仍有手写拼接：${hit.map((h) => `L${h.i}`).join(',')}`);
  }
  const n = (API.match(/apiErrorText\(/g) ?? []).length;
  assert.ok(n >= 60, `api.ts 的错误体取文本必须收敛到 apiErrorText（实际 ${n} 处）`);
  // 唯一实现只能在契约层
  const CORE = read('../../../packages/core/src/contract/human-error.ts');
  assert.match(CORE, /export function apiErrorText/, '唯一实现仍在 contract/human-error.ts');
  const CONTRACT_INDEX = read('../../../packages/core/src/contract/index.ts');
  assert.match(CONTRACT_INDEX, /export \* from '\.\/human-error'/, '契约层出口必须继续导出它');
});
