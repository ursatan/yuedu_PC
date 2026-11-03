/**
 * `#743` A 轮：DOM 后端（常驻 worker）的宿主侧客户端。
 *
 * 设计要点（与 `#333` 的对齐）：
 *  · 全部 dom op 打到 worker 内**同一个** `client` 的 `JsoupDom` 上 —— 不拆表，否则 nid 失效；
 *  · 宿主只做转发 + 超时 + 计数，主线程不再跑 jsdom；
 *  · worker 起不来 ⇒ `createDomClient()` 返回 null，调用方回落宿主 `JsoupDom`（行为完全不变）；
 *  · worker 运行期崩溃 ⇒ 节点表已不可信，后续调用**显式报错**（不静默返回空）。
 *
 * 入口解析三档（按顺序）：
 *  1. `YUEDU_DOM_WORKER_FILE`（探针/测试显式指定）；
 *  2. 同目录 `dom-worker-entry.ts`（开发/测试：tsx 可直接加载 .ts 的 Worker）；
 *  3. 同目录 `dom-worker.mjs`（桌面 bundle：build-server 额外产出的自包含 ESM worker）。
 * 都找不到 ⇒ 视为不可用（回落宿主）。
 */
import { Worker } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface DomClient {
  readonly id: number;
  call(args: unknown): Promise<unknown>;
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

const stats = { workers: 0, calls: 0, errors: 0, lastMs: 0 };

let worker: Worker | null = null;
let disabled = false;
let broken = false;
let seq = 1;
let clientSeq = 1;
const pending = new Map<number, Pending>();
/**
 * **主动释放**的 worker 集合：`terminate()` 也会触发 `exit(code!=0)`，若不区分，
 * 一次正常释放就会被当成崩溃（`broken=true`）——后续调用全 reject。
 * 实测症状：`node:test` 里自动收尾先释放一次，用例随后再调 DOM 就报
 * 「DOM worker 退出（code=1）」。
 */
const stopping = new WeakSet<Worker>();

/** `import.meta.url` 在桌面 bundle 里会被 esbuild 替换成裸路径（非 file URL），两形态都兜住。 */
function selfDir(): string {
  const u = import.meta.url;
  if (u.startsWith('file:')) return path.dirname(fileURLToPath(u));
  return path.dirname(u);
}

function resolveEntry(): string | null {
  const forced = process.env['YUEDU_DOM_WORKER_FILE'];
  if (forced && fs.existsSync(forced)) return forced;
  const dir = selfDir();
  for (const name of ['dom-worker-entry.ts', 'dom-worker.mjs', 'dom-worker.cjs']) {
    const p = path.join(dir, name);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function failAll(err: Error): void {
  for (const [, p] of pending) {
    clearTimeout(p.timer);
    p.reject(err);
  }
  pending.clear();
}

function ensureWorker(): Worker | null {
  if (disabled || broken) return null;
  if (worker) return worker;
  const entry = resolveEntry();
  if (!entry) {
    disabled = true;
    return null;
  }
  try {
    const w = new Worker(entry);
    w.unref();
    w.on('message', (m: { id: number; ok: boolean; result?: unknown; error?: string; ms?: number }) => {
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      clearTimeout(p.timer);
      stats.lastMs = m.ms ?? 0;
      if (m.ok) p.resolve(m.result);
      else {
        stats.errors += 1;
        p.reject(new Error(`DOM worker: ${m.error ?? 'unknown'}`));
      }
    });
    w.on('error', (e) => {
      if (stopping.has(w)) return; // 主动释放引发的 error/exit 不算崩溃
      broken = true;
      if (worker === w) worker = null;
      failAll(new Error(`DOM worker 崩溃：${String(e?.message ?? e)}`));
    });
    w.on('exit', (code) => {
      if (stopping.has(w)) return;
      if (worker === w) worker = null;
      if (code !== 0) {
        broken = true;
        failAll(new Error(`DOM worker 退出（code=${code}）`));
      }
    });
    worker = w;
    stats.workers += 1;
    return w;
  } catch {
    disabled = true;
    return null;
  }
}

function post(client: number, args: unknown): Promise<unknown> {
  const w = ensureWorker();
  if (!w) {
    return Promise.reject(new Error(broken ? 'DOM worker 已崩溃，活节点表不可恢复' : 'DOM worker 不可用'));
  }
  const id = seq++;
  const timeoutMs = Math.max(1000, Number(process.env['YUEDU_DOM_TIMEOUT_MS'] ?? 30_000) || 30_000);
  stats.calls += 1;
  return new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      stats.errors += 1;
      reject(new Error(`DOM worker 超时（${timeoutMs}ms）`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    w.postMessage({ id, client, args });
  });
}

/** 新建一个 client（= 一个求值器的 DOM 会话）；worker 不可用时返回 null。 */
export function createDomClient(): DomClient | null {
  if (process.env['YUEDU_DOM_WORKER'] === '0') return null;
  if (!ensureWorker()) return null;
  const id = clientSeq++;
  return { id, call: (args: unknown) => post(id, args) };
}

/** 诊断/测试用：worker 是否被启用、调用计数。 */
export function domBackendStatus(): { enabled: boolean; broken: boolean; entry: string | null } & typeof stats {
  return { enabled: !!worker, broken, entry: resolveEntry(), ...stats };
}

/** 释放常驻 worker（测试收尾 / 进程退出）。生产是常驻的，不会主动调用。 */
export async function disposeDomBackend(): Promise<void> {
  const w = worker;
  worker = null;
  failAll(new Error('DOM worker 已释放'));
  if (w) {
    stopping.add(w);
    await w.terminate().catch(() => undefined);
  }
}

/**
 * `node:test` 的收尾兼容：`worker.unref()` 在「父线程与 worker 交换过消息」后仍会留下
 * 一个 ref 的 MessagePort ⇒ 测试子进程不退出（`tsx --test` 实测挂死）。
 *
 * ⚠️ **不能**用「空闲 N ms 就 `terminate`」：全量并行跑时用例之间的间隔会超过 N，
 * 中途拆 worker 会把该 client 的活节点表（`nid`）带走 ⇒ `#646` 的
 * `remove`/`outerHtml` 用例直接失败（实测）。`#333` 的身份语义要求拆表只发生在
 * 「这个求值器彻底不用了」的时刻。
 *
 * 正确做法：在测试上下文里挂 `node:test` 的 `after` —— **本文件所有用例跑完**才释放。
 * 生产（长驻服务）不触发；非测试文件上下文（独立脚本）退回 `beforeExit` 兜底。
 */
let testHookArmed = false;
function armTestCleanup(): void {
  if (testHookArmed || !process.env['NODE_TEST_CONTEXT']) return;
  testHookArmed = true;
  void import('node:test').then((t) => {
    try {
      t.after(async () => { await disposeDomBackend(); });
    } catch {
      /* 不在测试文件上下文 ⇒ 交给 beforeExit */
    }
  }).catch(() => undefined);
}

// 一次性脚本：事件循环空了就收掉 worker（生产是长驻服务，不会走到这里）。
process.once('beforeExit', () => { void disposeDomBackend(); });
armTestCleanup();
