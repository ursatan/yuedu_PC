/**
 * `#460` **卡死取证看门狗** —— 回答「服务端到底是被同步阻塞卡死，还是异步慢」。
 *
 * ## 为什么必须是一个**独立线程**来测
 * 用户 2026-10-15 报：苹果MCS 切分类时服务「卡离线、长时间不恢复、只能重启，**cmd 窗口无任何信息**」。
 * 这类症状有两种完全不同的成因，而它们在前端看**一模一样**：
 *  · **同步阻塞**：主线程被 `Atomics.wait`（`java.ajax` 的 worker 同步取回）/ `execFileSync(curl)` /
 *    `spawnSync` 按住 ⇒ 连 `/api/sources` 都不答，且**日志一行都不会多**（输出也得等循环空下来）；
 *  · **异步饿死**：请求都在等在飞（护栏槽位、慢站、熔断冷却），循环空转 ⇒ 服务还在答，只是慢。
 * ⇒ 判据只有一个：**主线程心跳还在不在**。而心跳只能由**别的线程**来量
 *   （主线程自己的定时器在阻塞期间根本不会跑）。
 *
 * ## 机制（与 `net/sync-fetch-worker.ts` 同一套：共享内存，不经 postMessage）
 *  · 主线程：每 250ms 把 `Date.now()` 写进 `BigInt64Array` 心跳位，并把「在飞动作快照」
 *    写进同一块 SAB 的文本区（主线程阻塞后写完就不再更新 ⇒ 快照正好是**卡死前那一刻**的现场）；
 *  · 看门狗 worker：每 250ms 读心跳。连续 `staleMs` 没动 ⇒ 判定「主线程停摆」，
 *    立刻 `console.error`（**会出现在 cmd 窗口里**，用户不用翻文件）+ 追写报告文件；
 *    恢复时再打一行总时长。
 *  · 同时主线程自己还有一条「慢动作」检测（`slowMs`）：**它会打印说明循环还活着**
 *    —— 与看门狗那行合起来就是定性结论。
 *
 * ⚠️ 这是**取证设施**，不改任何业务行为：开销 = 每 250ms 一次 `Atomics.store` + 一次
 *    小 JSON 序列化；worker 常驻但 `unref()`（不拖住进程退出）。
 * 关闭：`YUEDU_STALL_WATCH=0`。
 */
import { Worker } from 'node:worker_threads';
import { blockCounters } from '@yuedu/core';

const HB_OFF = 0;
const LEN_OFF = 8; // Int32
const SNAP_OFF = 16;
const SNAP_CAP = 12 * 1024;
/**
 * `#499` P0-2 **block 摘要区**：主线程每 250ms 把 `blockCounters()`（各类阻塞调用的
 * n/totalMs/maxMs）写进这块共享内存 ⇒ 看门狗判定 stall 时一并写进报告。
 *
 * 为什么必须走 SAB：block 计数器在**主线程**，而主线程停摆时**任何 JS 都不会跑**——
 * 只有独立线程的看门狗能读到「卡死前最后一次更新」的摘要，这正是我们要的现场。
 * （`#497` 实证归因的缺口：风暴时段 block 计数器随重启丢失，归因只能靠推断。）
 */
const BLK_LEN_OFF = SNAP_OFF + SNAP_CAP; // Int32
const BLK_OFF = BLK_LEN_OFF + 4;
const BLK_CAP = 4 * 1024;

/**
 * 看门狗线程源码。⚠️ 模板串承载 ⇒ 注释里不能出现反引号；且它是**独立线程**，
 * 主线程停摆时它照跑（这正是整件事成立的前提）。
 */
const WATCHER_SRC = `
const { parentPort, workerData } = require('node:worker_threads');
const { appendFileSync } = require('node:fs');
const sab = workerData.sab;
const hb = new BigInt64Array(sab, ${HB_OFF}, 1);
const len = new Int32Array(sab, ${LEN_OFF}, 1);
const snap = new Uint8Array(sab, ${SNAP_OFF}, ${SNAP_CAP});
const blen = new Int32Array(sab, ${BLK_LEN_OFF}, 1);
const blk = new Uint8Array(sab, ${BLK_OFF}, ${BLK_CAP});
const staleMs = workerData.staleMs;
const file = workerData.reportFile || '';
const TICK = 250;
let last = Number(Atomics.load(hb, 0));
let stalledSince = 0;
parentPort.postMessage({ ready: true });
setInterval(() => {
  const now = Date.now();
  const v = Number(Atomics.load(hb, 0));
  if (v !== last) { last = v; if (stalledSince) { emit('recover', now - stalledSince, ''); stalledSince = 0; } return; }
  const silent = now - last;
  if (!stalledSince && silent >= staleMs) { stalledSince = now; emit('stall', silent, snapshot()); }
}, TICK);
function blocks() {
  try {
    const n = Atomics.load(blen, 0);
    if (!(n > 0)) return '';
    return Buffer.from(blk.subarray(0, Math.min(n, blk.length))).toString('utf8');
  } catch (e) { return ''; }
}
function snapshot() {
  try {
    const n = Atomics.load(len, 0);
    if (!(n > 0)) return '';
    return Buffer.from(snap.subarray(0, Math.min(n, snap.length))).toString('utf8');
  } catch (e) { return ''; }
}
function emit(kind, ms, snap) {
  const b = blocks();
  const line = '[' + new Date().toISOString() + '] [stall] ' + kind + ' ms=' + Math.round(ms) +
    (snap ? ' inflight=' + snap : '') + (b ? ' blocks=' + b : '');
  try { process.stderr.write(line + String.fromCharCode(10)); } catch (e) {}
  if (file) { try { appendFileSync(file, line + String.fromCharCode(10)); } catch (e) {} }
}
`;

interface Tracked {
  label: string;
  startedAt: number;
  warned: boolean;
}

const inflight = new Map<string, Tracked>();
let seq = 0;
let hbArr: BigInt64Array | null = null;
let lenArr: Int32Array | null = null;
let snapArr: Uint8Array | null = null;
let blkLenArr: Int32Array | null = null;
let blkArr: Uint8Array | null = null;
let worker: Worker | null = null;
let ticker: NodeJS.Timeout | null = null;
let slowTicker: NodeJS.Timeout | null = null;

/** 在飞动作快照（≤ 若干条，按开始时间升序；供看门狗把「卡死前现场」写进报告） */
export function inflightSnapshot(): string {
  const items = [...inflight.values()]
    .sort((a, b) => a.startedAt - b.startedAt)
    .slice(0, 8)
    .map((t) => `${t.label}@${Math.round((Date.now() - t.startedAt) / 1000)}s`);
  return items.join(', ');
}

function writeSnapshot(): void {
  if (!snapArr || !lenArr) return;
  const txt = Buffer.from(inflightSnapshot(), 'utf8');
  const n = Math.min(txt.length, snapArr.length);
  snapArr.set(txt.subarray(0, n));
  Atomics.store(lenArr, 0, n);
}

/**
 * `#499` 把 block 计数器摘要写进 SAB（心跳 ticker 每 250ms 调一次）。
 * 摘要只取「分类 + n + totalMs + maxMs」，控制在 4KB 内；失败静默（取证设施不拖累业务）。
 */
function writeBlocks(): void {
  if (!blkArr || !blkLenArr) return;
  try {
    const rows = blockCounters().slice(0, 24).map((r) => ({
      k: r.kind,
      n: r.n,
      t: r.totalMs,
      m: r.maxMs,
    }));
    const txt = Buffer.from(JSON.stringify(rows), 'utf8');
    const n = Math.min(txt.length, blkArr.length);
    blkArr.set(txt.subarray(0, n));
    Atomics.store(blkLenArr, 0, n);
  } catch {
    /* 取证设施：任何失败都不许影响业务 */
  }
}

/**
 * 记录一次「在飞动作」；返回**结束函数**（必须调用，否则快照里会留下假现场）。
 * `label` 建议形如 `src:<sourceId> category`。
 */
export function trackStart(label: string): () => void {
  const id = `t${++seq}`;
  inflight.set(id, { label, startedAt: Date.now(), warned: false });
  writeSnapshot();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    inflight.delete(id);
    writeSnapshot();
  };
}

/** 启动看门狗（幂等）。`reportFile` 为空则只打 cmd 窗口。 */
export function startStallWatch(opts: { reportFile?: string; staleMs?: number; slowMs?: number } = {}): void {
  if (process.env['YUEDU_STALL_WATCH'] === '0') return;
  if (!worker) {
    const sab = new SharedArrayBuffer(BLK_OFF + BLK_CAP);
    hbArr = new BigInt64Array(sab, HB_OFF, 1);
    lenArr = new Int32Array(sab, LEN_OFF, 1);
    snapArr = new Uint8Array(sab, SNAP_OFF, SNAP_CAP);
    blkLenArr = new Int32Array(sab, BLK_LEN_OFF, 1);
    blkArr = new Uint8Array(sab, BLK_OFF, BLK_CAP);
    Atomics.store(hbArr, 0, BigInt(Date.now()));
    writeSnapshot();
    try {
      worker = new Worker(WATCHER_SRC, {
        eval: true,
        workerData: { sab, staleMs: Math.max(1000, opts.staleMs ?? 5_000), reportFile: opts.reportFile ?? '' },
      });
      worker.unref();
      worker.on('error', (e) => {
        console.warn('[stall-watch] 看门狗线程异常（取证失效，不影响服务）：', String((e as Error)?.message ?? e));
        worker = null;
      });
      worker.on('exit', () => { worker = null; });
    } catch (e) {
      console.warn('[stall-watch] 起不了看门狗线程：', String((e as Error)?.message ?? e));
      worker = null;
    }
  }
  if (!ticker && hbArr) {
    // 心跳：主线程每 250ms 打一次（阻塞期间自然停 ⇒ 看门狗据此判定停摆）
    ticker = setInterval(() => {
      if (hbArr) Atomics.store(hbArr, 0, BigInt(Date.now()));
      // `#499` 顺手把 block 摘要刷进去（与心跳同频，零额外定时器）
      writeBlocks();
    }, 250);
    ticker.unref?.();
  }
  if (!slowTicker) {
    const slowMs = Math.max(1000, opts.slowMs ?? 8_000);
    // 主线程自己的「慢动作」检测：**这条能打出来就说明循环还活着**（异步慢，不是卡死）
    slowTicker = setInterval(() => {
      const now = Date.now();
      for (const t of inflight.values()) {
        if (t.warned || now - t.startedAt < slowMs) continue;
        t.warned = true;
        console.warn(`[stall] slow（循环仍活）${t.label} 已 ${Math.round((now - t.startedAt) / 1000)}s`);
      }
    }, 2000);
    slowTicker.unref?.();
  }
}

/** 收尾（测试用；服务端不需要）：停线程与定时器 */
export async function disposeStallWatch(): Promise<void> {
  if (ticker) clearInterval(ticker);
  ticker = null;
  if (slowTicker) clearInterval(slowTicker);
  slowTicker = null;
  const w = worker;
  worker = null;
  hbArr = null;
  lenArr = null;
  snapArr = null;
  inflight.clear();
  if (w) await w.terminate().catch(() => undefined);
}
