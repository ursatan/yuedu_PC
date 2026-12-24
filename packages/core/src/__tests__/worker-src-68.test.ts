/**
 * **R68（B13 第 0 步）**：`WORKER_SRC` 从 `worker-pool.ts` 搬进 `worker-src.ts` 的边界锁。
 *
 * ## 为什么只做「搬」而不是「TS 化」
 * `new Worker(WORKER_SRC, { eval: true })` 要的是**最终 JS 文本**：core 没有构建步骤（11 个包直接编译
 * 本包源码）、`eval: true` 不做转译、发布形态是 Electron 内嵌 Node（拿不到 `--experimental-strip-types`）。
 * ⇒ 真 TS 化要先决策 D-13（core 是否引入构建步骤），见 `docs/ref/R68-b13-worker-src-review.md`。
 *
 * ## 这 4 条锁什么
 *  ① **可解析**：`new vm.Script(WORKER_SRC)` 不抛 —— 专拦「模板串里多写一个反引号 / 漏一个 `${}`」
 *     这类坑（历史上踩过五次，见文件头「写作雷区」）；
 *  ② **插值落地**：7 份共享源码 + `redact` 函数体 + 两份 shutter 字面量**逐字**出现在字符串里
 *     （不是「大概包了」—— 少一份就等于 worker 缺一个 java 能力）；
 *  ③ **边界**：`worker-pool.ts` 不再持有模板（行数回到 3 位数、无 `String.raw`），且确实从 `./worker-src` 取；
 *  ④ **规模**：运行时文本仍有 200 KB 以上的体量（防止「搬着搬着少了半截」）。
 *     R78 起行数上界放宽到 5,200：模板体缩到 3,205 行，但 `stubs-java.ts` 的 612 行**模板代码**
 *     变成 part 的 810 行**编译文本**（富注释逐行保留），运行时总行数反而略增。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { WORKER_SRC } from '../sandbox/worker-src';
import { URL_PREP_SOURCE } from '../net/url-prep';
import { JSON_MAP_METHODS_SOURCE, JSON_MAP_BINDING_KEYS } from '../selector/json-map';
import { IMAGE_BYTES_SOURCE } from '../selector/image-bytes';
import { JS_ERROR_EXPLAIN_SOURCE } from '../selector/js-error';
import { OK_HEADERS_SOURCE } from '../selector/ok-headers';
import { shutterLiterals } from '../selector/java-shutter';
import { redact } from '../sandbox/redact';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (...p: string[]): string => fs.readFileSync(path.join(HERE, ...p), 'utf8');

test('R68 ① worker 源码可解析（模板串没被反引号/插值截断）', () => {
  assert.doesNotThrow(() => new vm.Script(WORKER_SRC), 'WORKER_SRC 必须是可编译的 JS 文本');
  assert.match(WORKER_SRC.trimEnd(), /parentPort\.on\('message'/, '结尾必须还是那条消息入口（没被截断）');
});

test('R68 ② 九处插值逐字落地：共享源码 + redact 函数体 + shutter 两份字面量', () => {
  const sources: Array<[string, string]> = [
    ['URL 构造', URL_PREP_SOURCE],
    ['JS 错误解释', JS_ERROR_EXPLAIN_SOURCE],
    ['JSON-Map 方法', JSON_MAP_METHODS_SOURCE],
    ['okhttp Headers', OK_HEADERS_SOURCE],
    ['图片字节', IMAGE_BYTES_SOURCE],
  ];
  for (const [name, src] of sources) {
    assert.ok(src.length > 0, `${name} 源码不该是空的`);
    assert.ok(WORKER_SRC.includes(src), `${name} 必须逐字出现在 WORKER_SRC 里（插值不能丢）`);
  }
  // redact：同一份函数源码（`redact.toString()`）
  assert.ok(WORKER_SRC.includes(redact.toString()), '`redact` 函数体必须逐字注入（R26 §3 日志脱敏两端同源）');
  // 两份 shutter 字面量：JSON 数组形态
  assert.ok(WORKER_SRC.includes(JSON.stringify([...shutterLiterals().exact])), 'ClassShutter exact 列表要落地');
  assert.ok(WORKER_SRC.includes(JSON.stringify([...shutterLiterals().prefix])), 'ClassShutter prefix 列表要落地');
  assert.ok(WORKER_SRC.includes(JSON.stringify([...JSON_MAP_BINDING_KEYS])), 'JSON-Map 绑定键名列表要落地');
});

test('R68 ③ 边界：模板只属于 worker-src.ts，宿主文件回到 3 位数', () => {
  const POOL = read('../sandbox/worker-pool.ts');
  const SRC = read('../sandbox/worker-src.ts');
  assert.match(POOL, /from '\.\/worker-src'/, 'worker-pool 必须从 ./worker-src 取字符串');
  assert.ok(!/String\.raw`/.test(POOL), '宿主文件里不该再出现模板串');
  const poolLines = POOL.split('\n').length;
  assert.ok(poolLines < 900, `worker-pool.ts 应回到 3 位数行（实际 ${poolLines}）`);
  assert.ok(/export const WORKER_SRC = String\.raw`/.test(SRC), 'worker-src.ts 必须导出 WORKER_SRC');
  assert.ok(!/createWorkerSandboxPool/.test(SRC), 'worker-src.ts 只放字符串，不放宿主逻辑');
});

test('R68 ④ 规模没缩水：运行时文本仍是 200 KB 以上 / 4 千行量级', () => {
  const bytes = Buffer.byteLength(WORKER_SRC, 'utf8');
  assert.ok(bytes > 200_000, `WORKER_SRC 体积 ${bytes} B，低于 200 KB 说明搬移少了一截`);
  // 运行时 = 模板体（R78 后 3,205 行）+ 5 个 part 的编译产物 + 7 份共享源码插值
  // ⇒ R78 起 4.7k 行上下（上界 5,200 见文件头 ④ 的口径说明）
  const lines = WORKER_SRC.split('\n').length;
  assert.ok(lines > 4_000 && lines < 5_200, `运行时行数 ${lines}，应在 4,000–5,200 之间`);
});
