/**
 * `#317` RSS source 桩的 **bean 属性形态** 回归锁。
 *
 * 上游 Rhino 把 Java bean getter 暴露成同名属性 ⇒ 源脚本 `source.variable` **等价于**
 * `source.getVariable()`，且未设置时是**空串**（`BaseSource.kt:337`
 * `CacheManager.get(...) ?: ""`）。本仓桩此前只有方法 ⇒ `source.variable` 是
 * `undefined` ⇒ `String(source.variable) || "默认"` 的**防空写法**失效
 * （`String(undefined)` = `"undefined"` 是 truthy）。
 * 语料实证：`24凹凸`/`凹凸吧` 搜索分类 `wd={{String(source.variable) || "美女"}}`
 * 被渲染成 `wd=undefined`。
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs0 from 'node:fs';
import os0 from 'node:os';
import path0 from 'node:path';

import { createTraceSink, createVariableStore, type EngineContext } from '@yuedu/core';

import { makeRssEnv } from './env';
import { compileRssSource, type RssSourceRaw } from './model/rss-source';

/**
 * `#732` 测试隔离：镜像默认写到 `<cwd>/data/jslib-mirror`，而「必须发网络」的断言
 * （`#381`/`#708`）依赖「镜像未命中」。若不隔离，第一次跑会把响应回写进仓库目录，
 * 第二次跑就全部命中镜像 ⇒ 断言 `calls === 2` 变成 `0`（假失败）。
 */
if (!process.env['YUEDU_JSLIB_MIRROR_DIR']) {
  const mirrorTmp = fs0.mkdtempSync(path0.join(os0.tmpdir(), 'rss-mirror-suite-732-'));
  process.env['YUEDU_JSLIB_MIRROR_DIR'] = mirrorTmp;
  after(() => fs0.rmSync(mirrorTmp, { recursive: true, force: true }));
}

function makeCtx(): EngineContext {
  return {
    reqId: 't',
    sourceId: 'fake.test',
    signal: new AbortController().signal,
    http: { async request() { return { status: 200, headers: {}, body: '', url: '' }; } },
    sandbox: { async eval<T = unknown>() { return undefined as T; } },
    trace: createTraceSink(),
    variables: createVariableStore(),
    storage: { async get() { return null; }, async set() {}, async delete() {} },
    toastSink: [],
  } as unknown as EngineContext;
}

const rule = compileRssSource({ sourceUrl: 'https://www.24ao.cc', sourceName: '24凹凸' } as RssSourceRaw);
const ctx = makeCtx();
const env = makeRssEnv(ctx, rule, rule.sourceUrl);
const stub = env.sourceData as Record<string, unknown>;

test('bean 属性 `source.variable` 未设置时是空串（不是 undefined），且与方法同值', () => {
  assert.equal(stub['variable'], '');
  assert.equal(stub['variable'], (stub['getVariable'] as () => string)());
});

test('bean 属性保持活性：setVariable 之后再读是新值', () => {
  (stub['setVariable'] as (v: unknown) => void)('美女');
  assert.equal(stub['variable'], '美女');
});

test('脚本级判据：`String(source.variable) || "默认"` 在未设置时取到默认值（防空写法不被 undefined 吃掉）', async () => {
  const out = await env.jsEval('String(source.variable) || "美女"', {
    source: stub,
    baseUrl: rule.sourceUrl,
    page: 1,
    key: '',
    result: '',
  });
  assert.equal(out, '美女');
});

test('对偶：变量有值时取变量本身（防空转 —— 证明不是恒取默认）', async () => {
  (stub['setVariable'] as (v: unknown) => void)('汉服');
  const out = await env.jsEval('String(source.variable) || "美女"', {
    source: stub,
    baseUrl: rule.sourceUrl,
    page: 1,
    key: '',
    result: '',
  });
  assert.equal(out, '汉服');
});

/* ===== `#381`：jsLib 异步预下载（prime）——映射表/单 URL 走 ctx.http，绕开 curl 子进程 ===== */

import { primeJsLib } from './env';
import { resolveJsLibText } from '@yuedu/core';

test('#381 prime：映射表形态的两个 URL 都经 ctx.http 预下载进缓存（resolveJsLibText 随后命中）', async () => {
  const fetched: string[] = [];
  const jsA = 'function A() { return "a"; }';
  const jsB = 'function B() { return "b"; }';
  const ctx2 = makeCtx();
  (ctx2 as unknown as { http: { request: unknown } }).http = {
    request: async (u: string) => {
      fetched.push(u);
      return { status: 200, headers: {}, body: u.includes('a.js') ? jsA : jsB, url: u };
    },
  };
  const raw = {
    sourceUrl: 'https://t.test',
    sourceName: '映射表源',
    jsLib: JSON.stringify({ 源A: 'https://t.test/a.js', 通用: 'https://t.test/b.js' }),
  };
  const rule2 = compileRssSource(raw as RssSourceRaw);
  await primeJsLib(ctx2, rule2);
  assert.deepEqual(
    fetched.sort(),
    ['https://t.test/a.js', 'https://t.test/b.js'],
    '映射表的所有 value 都必须被预下载（含中文路径会 encodeURI）',
  );
  // prime 之后同步 resolveJsLibText 必须能拿到两库源码（引擎的 resolveJsLib 同一缓存语义）
  const out = resolveJsLibText(String(raw.jsLib), (u) => (fetched.includes(u) ? (u.includes('a.js') ? jsA : jsB) : null));
  assert.ok(out?.includes('function A') && out?.includes('function B'), 'prime 后同步面必须命中缓存');
});

test('#381 prime：中文路径 URL 会 encodeURI（curl/undici 都要求合法 URL）', async () => {
  const fetched: string[] = [];
  const ctx2 = makeCtx();
  (ctx2 as unknown as { http: { request: unknown } }).http = {
    request: async (u: string) => {
      fetched.push(u);
      return { status: 200, headers: {}, body: 'x', url: u };
    },
  };
  const raw = { sourceUrl: 'https://t.test', sourceName: '中文路径源', jsLib: '{"剧迷":"https://t.test/dy/js/剧迷/jsLib.js"}' };
  const rule2 = compileRssSource(raw as RssSourceRaw);
  await primeJsLib(ctx2, rule2);
  assert.equal(fetched.length, 1);
  assert.equal(fetched[0], 'https://t.test/dy/js/%E5%89%A7%E8%BF%B7/jsLib.js', '非 ASCII 路径必须被编码');
});

test('#381 prime：HTTP 非 2xx 不进缓存且留痕（warnOnce），resolve 面回落无 jsLib', async () => {
  const ctx2 = makeCtx();
  (ctx2 as unknown as { http: { request: unknown } }).http = {
    request: async () => ({ status: 404, headers: {}, body: 'nope', url: 'x' }),
  };
  const raw = { sourceUrl: 'https://t.test', sourceName: '404 源', jsLib: '{"k":"https://t.test/miss.js"}' };
  const rule2 = compileRssSource(raw as RssSourceRaw);
  await primeJsLib(ctx2, rule2); // 不得抛
  const out = resolveJsLibText(String(raw.jsLib), () => null);
  assert.equal(out, undefined, '未命中缓存 ⇒ 无 jsLib（引擎按无 jsLib 处理并留痕）');
});

/* ══ `#708`：外链脚本取数的重试 / 持久缓存 / 并发去重 / 失败负缓存 ══
 *
 * 为什么这四条必须钉死：Movieffm（qyyuapi 系）的外链主机**慢且抖**（实测 jsLib 4~9s、
 * common.js 25~40s、偶发整段挂死）。旧实现 `ctx.http` 默认 12s + 不重试 ⇒ 首次必死；
 * 一次用户操作里 home/category 并发 prime 同一 URL ⇒ 叠出 6 次超时 ⇒ 同域名熔断 40s
 * ⇒ 后续 sortUrl/loginUrl 全被误伤（用户日志 `[net-guard] 域名熔断 … 还需 33s`）。
 * 下面四条分别锁「重试」「跨进程持久」「并发去重」「失败负缓存」——任何一条回退，都会
 * 让这个站点重新回到「浏览器能下载、引擎全超时」的形态。
 */
import { createHash } from 'node:crypto';

import { SCRIPT_FETCH_POLICY } from '@yuedu/core';

test('#708 prime：首次超时第 2 次成功（重试生效，不再「一次判死」）', async () => {
  const url = 'https://t708.test/retry.js';
  const body = 'function RetryOk() { return "ok"; }';
  let calls = 0;
  const ctx2 = makeCtx();
  (ctx2 as unknown as { http: { request: unknown } }).http = {
    request: async (u: string) => {
      calls++;
      if (calls === 1) throw new Error(`请求超时（>${SCRIPT_FETCH_POLICY.perAttemptMs}ms）`);
      return { status: 200, headers: {}, body, url: u };
    },
  };
  const raw = { sourceUrl: 'https://t708.test', sourceName: '重试源', jsLib: JSON.stringify({ k: url }) };
  const rule2 = compileRssSource(raw as RssSourceRaw);
  await primeJsLib(ctx2, rule2);
  assert.equal(calls, 2, '第一次超时后必须再试一次（旧实现：单次 12s 即判死）');
  // 第二次 prime 必须命中内存缓存（不再发网络）
  await primeJsLib(ctx2, rule2);
  assert.equal(calls, 2, '成功结果必须留在进程内缓存，重复 prime 不再请求');
});

test('#708 prime：持久层命中（jslib:<md5>）⇒ 完全不走网络', async () => {
  const url = 'https://t708.test/store.js';
  const body = 'function FromStore() { return 1; }';
  const key = 'jslib:' + createHash('md5').update(url, 'utf-8').digest('hex');
  let calls = 0;
  const ctx2 = makeCtx();
  (ctx2 as unknown as { storage: unknown }).storage = {
    async get(k: string) {
      return k === key ? body : null;
    },
    async set() {},
    async delete() {},
  };
  (ctx2 as unknown as { http: { request: unknown } }).http = {
    request: async () => {
      calls++;
      throw new Error('持久层已命中，不应发网络');
    },
  };
  const raw = { sourceUrl: 'https://t708.test', sourceName: '持久源', jsLib: JSON.stringify({ k: url }) };
  const rule2 = compileRssSource(raw as RssSourceRaw);
  await primeJsLib(ctx2, rule2);
  await primeJsLib(ctx2, rule2);
  assert.equal(calls, 0, '磁盘缓存（与 engine-legado 共用的 jslib:<md5>）命中时必须零网络');
});

test('#708 prime：并发 prime 同一 URL ⇒ 只发一次网络（在飞去重）', async () => {
  const url = 'https://t708.test/dedup.js';
  let calls = 0;
  const ctx2 = makeCtx();
  (ctx2 as unknown as { http: { request: unknown } }).http = {
    request: async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 50));
      return { status: 200, headers: {}, body: 'function D() { return 1; }', url };
    },
  };
  const raw = { sourceUrl: 'https://t708.test', sourceName: '并发源', jsLib: JSON.stringify({ k: url }) };
  const rule2 = compileRssSource(raw as RssSourceRaw);
  // home/category 并发入口的真实形态：两个 prime 同时打同一 URL
  await Promise.all([primeJsLib(ctx2, rule2), primeJsLib(ctx2, rule2)]);
  assert.equal(calls, 1, '同一 URL 的并发 prime 必须共享一次网络请求（否则叠出 6 次超时 ⇒ 熔断误伤）');
});

test('#708 prime：失败后 5 分钟内不再重试（负缓存挡住「一次行动反复打死站」）', async () => {
  const url = 'https://t708.test/dead.js';
  let calls = 0;
  const ctx2 = makeCtx();
  (ctx2 as unknown as { http: { request: unknown } }).http = {
    request: async () => {
      calls++;
      // 404 + 空体 = 确定性失败：fetchScriptTextRetry 只尝试 1 次
      return { status: 404, headers: {}, body: '', url };
    },
  };
  const raw = { sourceUrl: 'https://t708.test', sourceName: '死站源', jsLib: JSON.stringify({ k: url }) };
  const rule2 = compileRssSource(raw as RssSourceRaw);
  await primeJsLib(ctx2, rule2);
  assert.equal(calls, 1, '404 是确定性失败，不做无谓重试');
  await primeJsLib(ctx2, rule2);
  assert.equal(calls, 1, '失败负缓存（5 分钟）内不得再打同一个死站');
});

/* ══ `#732` 外链脚本本地镜像：命中不回源 / 未命中回源并回写 / 损坏回退网络 ══
 *
 * 实测（2026-11-02，同机 20 次 https.request）：qyyuapi.com 只有 6 次成功，其余 14 次
 * TCP/TLS 阶段挂死（无状态码）；Node 全局 fetch（undici）0/4 成功。`#708` 的重试/预算
 * 治不了「十次里八次连不上」⇒ 镜像必须排在持久层/网络之前，网络成功后回写。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { readJsMirror, writeJsMirror, __resetJsMirrorWarningsForTest } from '@yuedu/core';

function withMirrorDir<T>(fn: (dir: string) => T | Promise<T>): Promise<T> {
  const prevDir = process.env['YUEDU_JSLIB_MIRROR_DIR'];
  const prevOn = process.env['YUEDU_JSLIB_MIRROR'];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rss-mirror-731-'));
  process.env['YUEDU_JSLIB_MIRROR_DIR'] = dir;
  delete process.env['YUEDU_JSLIB_MIRROR'];
  __resetJsMirrorWarningsForTest();
  const restore = () => {
    if (prevDir === undefined) delete process.env['YUEDU_JSLIB_MIRROR_DIR'];
    else process.env['YUEDU_JSLIB_MIRROR_DIR'] = prevDir;
    if (prevOn === undefined) delete process.env['YUEDU_JSLIB_MIRROR'];
    else process.env['YUEDU_JSLIB_MIRROR'] = prevOn;
    fs.rmSync(dir, { recursive: true, force: true });
  };
  try {
    const out = fn(dir);
    if (out instanceof Promise) return out.finally(restore);
    restore();
    return Promise.resolve(out);
  } catch (e) {
    restore();
    throw e;
  }
}

const MIRROR_PREFIX = 'function FromMirror() { return "mirror"; }\n';

test('#732 prime：镜像命中 ⇒ 零网络，且内容直接可用（qyyuapi 抖到连不上也能跑）', async () => {
  await withMirrorDir(async () => {
    const url = 'https://t731.test/mirror-hit.js';
    writeJsMirror(url, MIRROR_PREFIX, 'manual');
    let calls = 0;
    const ctx2 = makeCtx();
    (ctx2 as unknown as { http: { request: unknown } }).http = {
      request: async () => {
        calls++;
        throw new Error('镜像已命中，不应发网络');
      },
    };
    const raw = { sourceUrl: 'https://t731.test', sourceName: '镜像源', jsLib: JSON.stringify({ k: url }) };
    const rule2 = compileRssSource(raw as RssSourceRaw);
    await primeJsLib(ctx2, rule2);
    assert.equal(calls, 0, '镜像命中必须零网络');
    const out = resolveJsLibText(String(raw.jsLib), (u) => readJsMirror(u)?.text ?? null);
    assert.equal(out, MIRROR_PREFIX, '镜像内容必须能被 jsLib 归一取到');
    assert.equal(readJsMirror(url)?.text, MIRROR_PREFIX);
  });
});

test('#732 prime：未命中 ⇒ 回源，成功后回写镜像（下次离线命中）', async () => {
  await withMirrorDir(async (dir) => {
    const url = 'https://t731.test/network-writeback.js';
    const body = 'function FromNetwork() { return 1; }\n';
    let calls = 0;
    const ctx2 = makeCtx();
    (ctx2 as unknown as { http: { request: unknown } }).http = {
      request: async (u: string) => {
        calls++;
        return { status: 200, headers: {}, body, url: u };
      },
    };
    const raw = { sourceUrl: 'https://t731.test', sourceName: '回写源', jsLib: JSON.stringify({ k: url }) };
    const rule2 = compileRssSource(raw as RssSourceRaw);
    assert.equal(readJsMirror(url), null, '前置：镜像必须未命中');
    await primeJsLib(ctx2, rule2);
    assert.equal(calls, 1);
    assert.equal(readJsMirror(url)?.text, body, '网络成功必须回写镜像');
    const abs = path.join(dir, 't731.test', 'network-writeback.js');
    assert.ok(fs.existsSync(abs), '镜像文件必须落在 <host>/<path…>');
    assert.ok(fs.existsSync(`${abs}.meta.json`), '旁挂 meta 必须落盘（URL/时间/字节数/sha256）');
  });
});

test('#732 prime：镜像损坏（与 meta 不一致）⇒ 回退网络并重写镜像', async () => {
  await withMirrorDir(async (dir) => {
    const url = 'https://t731.test/corrupt.js';
    const good = 'function Good() { return 1; }\n';
    const body = 'function Fresh() { return 2; }\n';
    writeJsMirror(url, good, 'manual');
    const abs = path.join(dir, 't731.test', 'corrupt.js');
    fs.writeFileSync(abs, `${good}// tampered\n`, 'utf-8');
    assert.equal(readJsMirror(url), null, '前置：损坏镜像必须按未命中');
    let calls = 0;
    const ctx2 = makeCtx();
    (ctx2 as unknown as { http: { request: unknown } }).http = {
      request: async (u: string) => {
        calls++;
        return { status: 200, headers: {}, body, url: u };
      },
    };
    const raw = { sourceUrl: 'https://t731.test', sourceName: '损坏源', jsLib: JSON.stringify({ k: url }) };
    const rule2 = compileRssSource(raw as RssSourceRaw);
    await primeJsLib(ctx2, rule2);
    assert.equal(calls, 1, '损坏镜像必须回源');
    assert.equal(readJsMirror(url)?.text, body, '回源成功后必须用新内容修复镜像');
  });
});
