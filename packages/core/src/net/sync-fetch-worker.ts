/**
 * 同步 HTTP 的 **`worker_threads` 实现**（`#160`）—— **不依赖任何子进程**。
 *
 * ## 为什么需要它
 * `java.ajax` 在源脚本里是**同步语义**（`var s = java.ajax(u); JSON.parse(s)`），所以 L1 求值器
 * 需要一个「同步取回网络响应」的手段。原实现是 `execFileSync('curl')`，代价：
 *  1. **环境决定能力**：本机只要起不了子进程（沙箱 / 杀软 / 受限环境），**所有** `java.ajax` 恒返回空串，
 *     而症状伪装成「站点返回空 / RULE_PARSE」（`#159` 让它喊出来了，但没解决）；
 *  2. 每次都 fork 一个进程（Windows 上尤其贵），并**阻塞事件循环**（`recordBlock('curl')` 埋点就是它）。
 *
 * ## 原理（已用 20 行实验验证）
 * 主线程 `Atomics.wait` **阻塞等待**（Node 允许在主线程 wait，浏览器不允许）；
 * worker 内用 `fetch` 异步取回来，把结果写进 **`SharedArrayBuffer`**，最后 `Atomics.notify`。
 * ⚠️ 结果**不能经 `postMessage` 回传** —— 主线程阻塞期间收不到 message（这是整个方案的关键点）。
 * 请求参数走 `postMessage`（投递不需要主线程处理事件循环）。
 *
 * ## 与 `curlSyncFetch` 的语义差异（有意为之，且更好）
 * | 项 | curl | 本实现 |
 * |---|---|---|
 * | 空值头（`{'AUTHORIZATION':''}`） | `-H 'Name:'` 是**删除该头**，必须写 `-H 'Name;'` 绕（缺陷类AI） | `fetch` 原样发出，**不需要绕** |
 * | 重定向 | `-L` 跟随 | `redirect: 'follow'` |
 * | 代理 | curl 读 `http_proxy` | undici **直连**（与引擎侧 `HttpClient` 一致） |
 * | 失败 | 抛错 → 分类留痕 | 返回 `status:0` + 空 body，`err` 只进调试日志 |
 *
 * ## 兜底与开关
 * `YUEDU_SYNC_FETCH`：`worker`（默认，不可用则自动回落）· `curl`（强制旧行为）· `auto`。
 * 本机没有 `SharedArrayBuffer` / `Atomics.wait` / `worker_threads` 时**自动回落 curl** ——
 * 这是「窄改 + 可回退」：新路径是默认，但旧路径一行不删。
 */
import { Worker } from 'node:worker_threads';
import type { SyncHttpRequest, SyncHttpResponse } from '../selector/js';
import { curlSyncFetch } from '../selector/js';
// `#476`：`Atomics.wait` 主线程同步阻塞的埋点（见本文件 wait 处注释）
import { recordBlock } from '../diag/block-stats';
import { withDefaultUserAgent } from './user-agent';

/** SAB 布局：`[0..255]` 元数据 · `[4096..+64K)` 头部 JSON · 其后为响应体 */
const META_BYTES = 256;
const HEAD_OFF = 4096;
const HEAD_CAP = 64 * 1024;
const BODY_OFF = HEAD_OFF + HEAD_CAP;
/** 元数据槽位（Int32Array 下标） */
const M_STATUS = 0;
const M_BODY_LEN = 1;
const M_HEAD_LEN = 2;
/** 完成标志：worker 写完所有数据后置 1 并 notify（这就是「发布点」） */
const M_FLAG = 3;
const M_GEN = 4;

const DEFAULT_MAX_BODY = 8 * 1024 * 1024;

function maxBodyBytes(): number {
  const mb = Number(process.env.YUEDU_NET_MAX_BODY_MB);
  return Number.isFinite(mb) && mb > 0 ? Math.round(mb * 1024 * 1024) : DEFAULT_MAX_BODY;
}

/**
 * worker 源码。⚠️ 用模板串承载 ⇒ **注释里不能出现反引号**（会被外层模板串截断，本仓踩过）。
 */
const WORKER_SRC = `
const { parentPort } = require('node:worker_threads');
const { Buffer } = require('node:buffer');
const META_BYTES = ${META_BYTES};
const HEAD_OFF = ${HEAD_OFF};
const HEAD_CAP = ${HEAD_CAP};
const BODY_OFF = ${BODY_OFF};
const M_STATUS = ${M_STATUS}, M_BODY_LEN = ${M_BODY_LEN}, M_HEAD_LEN = ${M_HEAD_LEN}, M_FLAG = ${M_FLAG}, M_GEN = ${M_GEN};

parentPort.on('message', async (m) => {
  const { sab, gen, method, url, headers, body, timeoutMs, noRedirect, binary } = m;
  const meta = new Int32Array(sab, 0, META_BYTES / 4);
  const head = new Uint8Array(sab, HEAD_OFF, HEAD_CAP);
  const bodyU8 = new Uint8Array(sab, BODY_OFF);
  // #614：binary 时要原始字节（字体/图片），不能 r.text() 解码（非法字节变 U+FFFD，不可逆）
  let status = 0, out = '', raw = null, hdrs = {}, setCookie = [], err = '';
  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), Math.max(1000, timeoutMs));
    // #387c：noRedirect（java.get/post/head）→ manual。Node/undici 下 manual 保留真实 3xx + Location
    const init = { method, redirect: noRedirect ? 'manual' : 'follow', signal: ac.signal, headers };
    if (body !== undefined && body !== null && body !== '') init.body = body;
    const r = await fetch(url, init);
    clearTimeout(timer);
    status = r.status;
    if (binary) raw = new Uint8Array(await r.arrayBuffer());
    else out = await r.text();
    hdrs = {};
    for (const [k, v] of r.headers) hdrs[k] = v;
    setCookie = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [];
  } catch (e) {
    err = String((e && (e.name + ': ' + e.message)) || e);
  }
  const bb = binary ? Buffer.from(raw || new Uint8Array(0)) : Buffer.from(out || '', 'utf8');
  const bl = Math.min(bb.length, bodyU8.length);
  bodyU8.set(bb.subarray(0, bl));
  const hb = Buffer.from(JSON.stringify({ headers: hdrs, setCookie, err, truncated: bb.length > bl }), 'utf8');
  const hl = Math.min(hb.length, head.length);
  head.set(hb.subarray(0, hl));
  Atomics.store(meta, M_STATUS, status);
  Atomics.store(meta, M_BODY_LEN, bl);
  Atomics.store(meta, M_HEAD_LEN, hl);
  Atomics.store(meta, M_GEN, gen);
  Atomics.store(meta, M_FLAG, 1);
  Atomics.notify(meta, M_FLAG);
});
`;

interface Slot {
  worker: Worker;
  sab: SharedArrayBuffer;
  meta: Int32Array;
  body: Uint8Array;
  head: Uint8Array;
}

let slot: Slot | null = null;
let gen = 0;
let disabled = false;
let warnedDisabled = false;

/** 能不能用 worker 版（本机能力探测；`disabled` 记录「试过但失败了」） */
export function canUseWorkerSyncFetch(): boolean {
  if (disabled) return false;
  try {
    return (
      typeof SharedArrayBuffer === 'function' &&
      typeof Atomics === 'object' &&
      typeof Atomics.wait === 'function' &&
      typeof Worker === 'function'
    );
  } catch {
    return false;
  }
}

function makeSlot(): Slot {
  const sab = new SharedArrayBuffer(BODY_OFF + maxBodyBytes());
  const worker = new Worker(WORKER_SRC, { eval: true });
  // ★ 别拖住进程退出（服务端 Ctrl+C / 测试结束时要能正常退）
  worker.unref();
  worker.on('error', (e) => {
    console.warn('[syncfetch:worker] worker 异常，后续回落 curl：', String(e?.message ?? e));
    cleanup();
    disabled = true;
  });
  worker.on('exit', () => { slot = null; });
  return {
    worker,
    sab,
    meta: new Int32Array(sab, 0, META_BYTES / 4),
    body: new Uint8Array(sab, BODY_OFF),
    head: new Uint8Array(sab, HEAD_OFF, HEAD_CAP),
  };
}

function cleanup(): void {
  const s = slot;
  slot = null;
  try { void s?.worker.terminate(); } catch { /* ignore */ }
}

/** 供测试/收尾调用：停掉常驻 worker */
export function disposeSyncFetchWorker(): void {
  cleanup();
}

/**
 * 同步取回一次 HTTP 响应（`SyncHttpRequest` → `SyncHttpResponse`，与 `curlSyncFetch` 同形状）。
 *
 * ⚠️ 超时后**整个 worker 与 SAB 一起作废重建**：超时意味着 worker 可能还在写，
 * 复用它会让**下一次请求读到上一次的结果**（静默串数据，比慢一点糟得多）。
 */
export function workerSyncFetch(req: SyncHttpRequest): SyncHttpResponse {
  if (!slot) slot = makeSlot();
  const s = slot;
  gen += 1;
  const myGen = gen;
  Atomics.store(s.meta, M_FLAG, 0);
  Atomics.store(s.meta, M_HEAD_LEN, 0);
  Atomics.store(s.meta, M_BODY_LEN, 0);
  Atomics.store(s.meta, M_STATUS, 0);
  s.worker.postMessage({
    sab: s.sab,
    gen: myGen,
    method: req.method,
    url: req.url,
    headers: withDefaultUserAgent(req.headers as unknown as Record<string, string> | undefined),
    // `#644`：只有 POST 带体（上游 GET/HEAD 分支不取 body，见 net/index.ts 同条注释）
    ...(req.method === 'POST' && req.body !== undefined ? { body: req.body } : {}),
    timeoutMs: req.timeoutMs,
    // `#387c`：不跟随重定向（java.get/post/head 的 followRedirects(false)）—— worker 内换成 redirect:'manual'
    ...(req.noRedirect ? { noRedirect: true } : {}),
    // `#614` 要原始字节（字体/图片）：SAB 里本来就是字节，只是**别解码**
    ...(req.binary ? { binary: true } : {}),
  });
  // 等 worker 发布结果（+5s 余量：worker 内自己有 timeoutMs 的 abort，正常不会先到）
  // `#476` 埋点：这条 `Atomics.wait` 是**主线程同步阻塞**、时长 = 该 HTTP 请求的时长
  // （最长 `timeoutMs + 5s`，即十几秒）——此前**没有埋点**，是「有 stall、没 blocks」的盲区。
  // 记 kind `sync-http`（与 curl 路径的 `curl` 区分：那条是子进程、这条是主线程 wait）。
  const waitT0 = Date.now();
  const wait = Atomics.wait(s.meta, M_FLAG, 0, Math.max(1000, req.timeoutMs) + 5000);
  recordBlock('sync-http', Date.now() - waitT0, `${req.method} ${req.url.slice(0, 90)}`);
  if (wait === 'timed-out' || Atomics.load(s.meta, M_FLAG) !== 1) {
    cleanup(); // 作废，避免读到上一次的数据
    if (process.env.YUEDU_DEBUG_SYNCFETCH) {
      console.error('[syncfetch:worker] 超时', req.method, req.url, 'wait=', wait);
    }
    return { status: 0, headers: {}, setCookie: [], body: '' };
  }
  const status = Atomics.load(s.meta, M_STATUS);
  const bodyLen = Atomics.load(s.meta, M_BODY_LEN);
  const headLen = Atomics.load(s.meta, M_HEAD_LEN);
  let parsed: { headers?: Record<string, string>; setCookie?: string[]; err?: string; truncated?: boolean } = {};
  try {
    parsed = JSON.parse(Buffer.from(s.head.subarray(0, headLen)).toString('utf8')) as typeof parsed;
  } catch {
    parsed = {};
  }
  const body = req.binary ? '' : Buffer.from(s.body.subarray(0, bodyLen)).toString('utf8');
  // `#614`：二进制请求把 SAB 里的原始字节原样带回（**不经过任何解码**）
  const bytes = req.binary ? new Uint8Array(s.body.subarray(0, bodyLen)) : undefined;
  if (parsed.err && process.env.YUEDU_DEBUG_SYNCFETCH) {
    console.error('[syncfetch:worker] 请求失败', req.method, req.url, parsed.err);
  }
  if (parsed.truncated) {
    // 截断必须留痕：否则表现成「正文少了后半段」而看不出原因（对齐 net-guard 的 net-truncated）
    console.warn(`[syncfetch:worker] 响应超过上限已截断（${maxBodyBytes()} 字节）：${req.url.slice(0, 120)}`);
  }
  return {
    status: parsed.err ? 0 : status,
    headers: parsed.headers ?? {},
    setCookie: parsed.setCookie ?? [],
    body,
    ...(bytes ? { bytes } : {}),
    // ★ `#152`：worker 侧的截断标记原本到这里就被丢掉（只剩 console.warn）—— 透传给 syncHttp 登记
    ...(parsed.truncated ? { truncated: true } : {}),
  };
}

/**
 * **缺省同步传输**：优先 worker，不可用则回落 curl（`#160`）。
 *
 * 回落条件：`YUEDU_SYNC_FETCH=curl`、或本机缺 `SharedArrayBuffer`/`Atomics.wait`/`worker_threads`、
 * 或 worker 曾抛错（`disabled`）。回落时**留痕一次**（静默回落等于把「环境决定能力」藏起来，铁律 4）。
 */
export function defaultSyncFetch(req: SyncHttpRequest): SyncHttpResponse {
  const mode = (process.env.YUEDU_SYNC_FETCH ?? 'worker').toLowerCase();
  if (mode === 'curl') return curlSyncFetch(req);
  if (!canUseWorkerSyncFetch()) {
    if (!warnedDisabled && mode !== 'auto') {
      warnedDisabled = true;
      console.warn('[syncfetch] 本机不支持 worker_threads/SharedArrayBuffer ⇒ 回落 curl（java.ajax 将依赖子进程）');
    }
    return curlSyncFetch(req);
  }
  if (mode === 'auto') {
    // auto：worker 抛错就整轮回落，不再反复尝试
    try {
      return workerSyncFetch(req);
    } catch (e) {
      disabled = true;
      console.warn('[syncfetch] worker 同步 HTTP 失败 ⇒ 本轮回落 curl：', String((e as Error)?.message ?? e));
      return curlSyncFetch(req);
    }
  }
  return workerSyncFetch(req);
}
