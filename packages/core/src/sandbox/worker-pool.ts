/**
 * Worker 池沙箱（M4）
 *
 * 实现 core 契约的 JsSandboxPool：
 *  - 每个求值在独立 worker_threads 里跑，与宿主进程隔离；
 *  - 硬超时：超时直接 terminate 该 worker 并重新补位（Legado 的 JsSourceEngine
 *    没有硬中断，这是我们超出原版的安全增强，对齐 docs R7 风险项）；
 *  - worker 代码以 `eval: true` 字符串注入 —— 避免依赖 TS loader 对 worker
 *    文件的支持（tsx 下 `new Worker('./x.ts')` 不可靠）；
 *  - `java` 等绑定在 worker 内部自建（postMessage 无法传函数），宿主只传
 *    结构化数据绑定（result / baseUrl / key / page / $ ...）。
 *
 * 结果约定与 core/selector/js.ts 保持一致（对齐 Legado evalJS）：
 *  - 多行/语句脚本：返回 `result` 变量的值；
 *  - 单表达式：直接返回表达式值。
 *
 * ⚠️ 绑定必须是结构可克隆的（string/number/boolean/plain object/array）。
 *    DOM 节点、函数等无法跨越 postMessage —— 该场景应走进程内 jsEval。
 */

import { Worker } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';
import { EngineError } from '../contract/error';
import type { JsSandboxPool } from '../contract/engine';
import { recordBlock } from '../diag/block-stats';
import { javaMemberDiagLog } from '../selector/java-member-diag'; // `C-5` worker 侧观测（与 L1 同一个去重/限流单例）
import { redact } from './redact'; // R26 §3：日志脱敏（宿主直接调；worker 侧注入同一份函数源码）
// R68（B13 第 0 步）：worker 源码本体搬到 `./worker-src`（4,069 行模板串，**仍是字符串**；真 TS 化待 D-13）
import { WORKER_SRC } from './worker-src';
// `#771` 冻结探针（默认关；`YUEDU_FREEZE_PROBE=1` 开）
import { probeEnter, probeLeave } from '../diag/freeze-probe';

interface PooledWorker {
  worker: Worker;
  busy: boolean;
  /** 同步 RPC 回填缓冲（worker Atomics.wait 用） */
  sab: SharedArrayBuffer;
  /** 已完成的 eval 次数（达到阈值即回收换新，防止脚本全局累积泄漏） */
  evals: number;
}

/** R26 §1③：崩溃槽作业的**固定错误码**（不进 `EngineErrorCode` 公共枚举；消费方仍按 `__yueduWorkerInfra` 判定通道故障） */
export const WORKER_CRASH_CODE = 'WORKER_CRASH';
/** 单块 SAB 的容量。刻意保持 4MB：它是**每块**（每 worker 一块）的常驻内存，池 4 个 = 16MB。 */
const SAB_SIZE = 4 * 1024 * 1024;
/** 头部 i32 个数（byte 0..31）；数据从 byte 32 起。与 `WORKER_SRC` 里的 `SAB_HEAD_I32` 必须一致。 */
const SAB_HEAD_I32 = 8;
const SAB_DATA_OFF = 32;
/**
 * `#537` ② **原始字节回包**标记字段名：宿主 RPC 返回值带这个字段（`Uint8Array`）时，
 * 分发器走 `sabReplyRaw`（SAB status=3）而不是 JSON —— 免 base64 编解码 + JSON 字符串膨胀。
 * 超过单片容量时 `sabReplyRaw` 自动退回 base64 JSON（分片通道已有）⇒ 两条路都通。
 */
export const RAW_REPLY_FIELD = '__yueduRawReply';
/**
 * 单次 RPC 回传的**硬上限**（超过就直接报错，不再分片）。
 *
 * 为什么要有：分片解决了 4MB 天花板，但**没有**解决「一个脚本要求宿主回传 1GB」这种情况 ——
 * 那会把宿主内存和 SAB 往返都拖死。256MB 远高于任何合法用法（最大的是媒体 body / HTML 列表）。
 * 可用 `YUEDU_WORKER_SAB_MAX_MB` 调整。
 */
const SAB_MAX_TOTAL = (() => {
  const mb = Number(process.env['YUEDU_WORKER_SAB_MAX_MB'] ?? 0);
  return (Number.isFinite(mb) && mb > 0 ? mb : 256) * 1024 * 1024;
})();

/**
 * 把 RPC 结果写入 SAB 并唤醒 worker（跨线程 notify）。**大结果自动分片**（#105）。
 *
 * ## 为什么是「同一块 SAB 分片」而不是「动态多 SAB / 加大 SAB」
 *
 * 实测（2026-09-22，枫叶音乐盒正文：`var resp = java.get(clean, headers)` 回传音频/媒体 body）：
 * 超过 4MB 时旧实现直接把结果丢成 `rpc result exceeds SAB` 错误 —— 源**必然**失败。
 *
 * 三条路的取舍：
 *  1. **加大 SAB**（如 64MB）：最简单，但每 worker 常驻 64MB × 池 4 = 256MB，且仍有上限；
 *  2. **动态新建 SAB 通道**：❌ 不可行 —— worker 此刻**正卡在 `Atomics.wait` 里**（阻塞状态
 *     没有事件循环），宿主 `postMessage` 过去的 SAB 它**收不到**；
 *  3. **同一块 SAB 分片**（本实现）：把结果切成 ≤ 容量的片，用 `i32[3]` 做握手位交替推进。
 *     宿主是主线程、**不能** `Atomics.wait`（会阻塞事件循环），所以用 `Atomics.waitAsync`
 *     异步等 worker 消费完一片（Node ≥ 12.16 支持，本机 Node 22 实测可用）。
 *
 * 分片只在**超过容量时**触发；小结果走原来那条单片路径（行为逐字不变，零回归风险）。
 */
/**
 * `#537` ② **原始字节回包**（SAB status=3）：把 `bytes` 原样写进数据区，worker 侧
 * `rpcBinary` 直接取字节 —— 免 base64 编解码与 JSON 字符串化（compress 一类大二进制）。
 *
 * 超过单片容量 ⇒ 自动退回 base64 JSON（复用 `sabReply` 的分片通道），调用方无感。
 * 错误回包仍走 JSON（`sabReply`）—— 协议上 status=3 恒为成功。
 */
async function sabReplyRaw(pw: PooledWorker, callId: number, bytes: Uint8Array): Promise<void> {
  const i32 = new Int32Array(pw.sab, 0, SAB_HEAD_I32);
  const capacity = SAB_SIZE - SAB_DATA_OFF;
  if (bytes.length > capacity) {
    await sabReply(pw, callId, { ok: true, value: { b64: Buffer.from(bytes).toString('base64') } });
    return;
  }
  new Uint8Array(pw.sab, SAB_DATA_OFF).set(bytes);
  Atomics.store(i32, 2, bytes.length);
  Atomics.store(i32, 3, 0);
  Atomics.store(i32, 4, 0);
  Atomics.store(i32, 5, 1);
  Atomics.store(i32, 6, bytes.length);
  Atomics.store(i32, 0, callId);
  Atomics.store(i32, 1, 3);
  Atomics.notify(i32, 1);
}

async function sabReply(
  pw: PooledWorker,
  callId: number,
  payload: { ok: boolean; value?: unknown; error?: string },
): Promise<void> {
  const json = Buffer.from(JSON.stringify(payload), 'utf-8');
  const i32 = new Int32Array(pw.sab, 0, SAB_HEAD_I32);
  const capacity = SAB_SIZE - SAB_DATA_OFF;

  if (json.length <= capacity) {
    // —— 常见路径：单片（与旧协议一致，只多了几个头部槽的写入）——
    new Uint8Array(pw.sab, SAB_DATA_OFF).set(json);
    Atomics.store(i32, 2, json.length);
    Atomics.store(i32, 3, 0);
    Atomics.store(i32, 4, 0);
    Atomics.store(i32, 5, 1);
    Atomics.store(i32, 6, json.length);
    Atomics.store(i32, 0, callId);
    Atomics.store(i32, 1, 1);
    Atomics.notify(i32, 1);
    return;
  }

  if (json.length > SAB_MAX_TOTAL) {
    const msg = `rpc result too large: ${(json.length / 1048576).toFixed(1)}MB > ${(SAB_MAX_TOTAL / 1048576).toFixed(0)}MB（分片上限于 YUEDU_WORKER_SAB_MAX_MB 可调）`;
    const err = Buffer.from(JSON.stringify({ ok: false, error: msg }), 'utf-8');
    new Uint8Array(pw.sab, SAB_DATA_OFF).set(err);
    Atomics.store(i32, 2, err.length);
    Atomics.store(i32, 5, 1);
    Atomics.store(i32, 0, callId);
    Atomics.store(i32, 1, 1);
    Atomics.notify(i32, 1);
    return;
  }

  // —— 大结果：分片（status=2 告诉 worker 进分片读取循环）——
  const total = Math.ceil(json.length / capacity);
  for (let i = 0; i < total; i++) {
    const chunk = json.subarray(i * capacity, Math.min((i + 1) * capacity, json.length));
    new Uint8Array(pw.sab, SAB_DATA_OFF, chunk.length).set(chunk);
    Atomics.store(i32, 2, chunk.length);
    Atomics.store(i32, 3, 0); // 握手位清零，等 worker 消费
    Atomics.store(i32, 4, i);
    Atomics.store(i32, 5, total);
    Atomics.store(i32, 6, json.length);
    Atomics.store(i32, 0, callId);
    Atomics.store(i32, 1, 2);
    Atomics.notify(i32, 1);
    if (i + 1 < total) {
      // 等 worker 读完本片（它会置 i32[3]=1 + notify）。已经置好时 waitAsync 返回 async:false。
      const w = Atomics.waitAsync(i32, 3, 0);
      if (w.async) await w.value;
    }
  }
}

export interface WorkerSandboxOptions {
  /** 池大小，默认 4 */
  size?: number;
  /** 默认硬超时毫秒，默认 10_000 */
  defaultTimeoutMs?: number;
  /**
   * `#753` B2：单 worker 的 V8 老生代上限（MB，0/未传 = 不设）。
   * 到顶时 worker 会被 V8 强制终止，`refill()` 自动补位 —— 用于把**批处理子进程**的
   * worker 池关进笼子，防止某个源 JS 泄漏把整机内存吃穿（主进程池同样传 256，见 `apps/server/src/app.ts`；R26 §5）。
   */
  memoryLimitMb?: number;
}

export function createWorkerSandboxPool(opts: WorkerSandboxOptions = {}): JsSandboxPool {
  const size = Math.max(1, opts.size ?? 4);
  const defaultTimeoutMs = opts.defaultTimeoutMs ?? 10_000;
  const memoryLimitMb = Math.max(0, opts.memoryLimitMb ?? 0);
  const pool: PooledWorker[] = [];

  function spawn(): PooledWorker {
    const t0 = Date.now();
    const worker = new Worker(WORKER_SRC, {
      eval: true,
      ...(memoryLimitMb ? { resourceLimits: { maxOldGenerationSizeMb: memoryLimitMb } } : {}),
    });
    // 埋点：new Worker 会同步编译 WORKER_SRC（~35KB），属调用线程的同步开销
    recordBlock('worker-spawn', Date.now() - t0, `pool size=${pool.length + 1}`);
    worker.unref(); // 不阻止进程退出（测试/CLI 场景）
    const pw: PooledWorker = { worker, busy: false, sab: new SharedArrayBuffer(SAB_SIZE), evals: 0 };
    worker.postMessage({ kind: 'init', sab: pw.sab });
    return pw;
  }

  /** R26 §1③：补位失败计数（失败必须可观测，不许空转） */
  let refillFailures = 0;
  /**
   * R122b：池已被 `dispose()` 释放。
   * 两道作用：① `refill()` 不再 spawn（否则退出路径会被自己又拉起来）；② `eval()` 直接拒绝。
   */
  let disposed = false;
  function refill(): void {
    if (disposed) return;
    // 超时/错误后补位，保持池容量；创建失败必须可观测（不许空转）
    while (pool.length < size) {
      try { pool.push(spawn()); } catch (e) { refillFailures += 1; console.warn(`[sandbox-js] worker 补位失败（pool=${pool.length}/${size}，累计 ${refillFailures} 次）：${String((e as Error)?.message ?? e)}`); return; }
    }
  }

  /**
   * worker 回收阈值：脚本在 worker 顶层 eval 里声明的 var/function 会永久留在
   * 该 worker 的全局作用域（每次调用又是独立 bindings，无法清理），常驻池跑久了
   * 全局累积导致 OOM。每次 eval 计数，达到阈值即终止换新——泄漏有界。
   *
   * `#629` **默认值按 vm 模式分档**（旧值一律 100）：
   *  · **vm 模式（默认）**：`#624` 的 `realm.reset()` 每次求值已把 context 全局复位，
   *    「靠回收兜底泄漏」的必要性很低；而**每回收一次，该 worker 上的 jsLib 作用域、
   *    natives 快照、V8 JIT 预热全部作废**，换新 worker 还要重编译 35KB WORKER_SRC。
   *    实测（七猫 1612 章，真网络）：100 → **3.23ms/章**、1000 → 更优，`lib` 段从
   *    0.4~0.7ms/次降到 ~0.05ms/次 ⇒ 整体提速约 32%。
   *    内存对照（4000 次 eval）：100 ⇒ ΔRSS 134MB，1000 ⇒ ΔRSS 152MB（heapUsed 均稳定在 ~70MB）
   *    ⇒ 放宽是安全的。
   *  · **非 vm 模式（`YUEDU_JS_VM=0` 回退档）**：没有 realm，泄漏只能靠回收 ⇒ 保持 100。
   * 环境变量 `YUEDU_WORKER_RECYCLE` 可显式覆盖（归因/兜底用）。
   */
  const RECYCLE_AFTER_EVALS = (() => {
    const explicit = Number(process.env['YUEDU_WORKER_RECYCLE'] ?? NaN);
    if (Number.isFinite(explicit) && explicit > 0) return explicit;
    return process.env['YUEDU_JS_VM'] === '0' ? 100 : 1000;
  })();

  function release(pw: PooledWorker, count = 1): void {
    pw.evals += count;
    if (pw.evals >= RECYCLE_AFTER_EVALS) {
      terminate(pw); // 从池中移除并杀掉；refill() 在下次取用时补位
      refill();
      flush(); // 池里可能还有排队作业，别等下次 eval 才发
      return;
    }
    pw.busy = false;
    // `#480-b`：worker 空出来了 ⇒ 立刻把排队作业发下去（原先靠 waiters 逐个唤醒）
    flush();
  }

  function terminate(pw: PooledWorker): void {
    const i = pool.indexOf(pw);
    if (i >= 0) pool.splice(i, 1);
    void pw.worker.terminate();
  }

  /**
   * `#480-b` **批量合流队列**：`eval()` 不再「来一个发一条」，而是先入队、
   * 在本轮 `setImmediate` 里把**排队中的作业合成一条消息**发给同一个 worker。
   *
   * 实测依据（1310 章 × 2 次 JS，`bench-ipc`）：单次 eval 固定开销 ~0.65ms，
   * 池 4→16 只从 1.80s 降到 1.65s ⇒ 卡的是**消息条数**，不是并行度。
   *
   * ★ 对调用方**完全透明**（`eval()` 签名与语义不变）：
   *   · 批内作业仍**顺序执行**（worker 单线程），语义与逐条发送一致；
   *   · 纯计算预算按批计时（RPC 等待照旧扣除）；批内 timeoutMs 相同才合批；
   *   · 单作业时就是「一条消息一个作业」，只多一次 ~1ms 的合流等待。
   */
  interface QueuedJob {
    code: string;
    bindings: Record<string, unknown>;
    hoistFns: string[];
    hoistVars: string[];
    /** `#611` step3 / `#624`：jsLib 与作用域/隔离模式（见 JsSandboxPool.eval 注释） */
    lib?: string;
    libFns?: string[];
    libVars?: string[];
    chain?: boolean;
    /** `#636` 第二层：lib 名字镜像到 realm 全局（白名单链路：eval opts → QueuedJob → postMessage） */
    libGlobalNames?: boolean;
    vm?: boolean;
    timeoutMs: number;
    deadline: number; // R26 §2①：Date.now()+timeoutMs（0 = 不计时，保持原语义）
    sourceLabel?: string; // R26 §4：C-5 源身份（与 L1 的 sourceId() 同一串，原样下发）
    rpc?: (method: string, args: unknown) => Promise<unknown>;
    resolve: (v: unknown) => void;
    reject: (e: unknown) => void;
  }
  const queue: QueuedJob[] = [];
  let flushArmed = false;
  let queueTimer: ReturnType<typeof setTimeout> | undefined;
  /** 单批上限（够大以摊薄往返，够小以免一个慢作业拖住整批太久） */
  const BATCH_MAX = Math.max(1, Number(process.env['YUEDU_SANDBOX_BATCH'] ?? 32) || 32);

  function armFlush(): void {
    if (flushArmed) return;
    flushArmed = true;
    // `setImmediate`：本轮 I/O 回调结束后立刻发，排队窗口 ≈ 0~1ms（不给单次求值添可感延迟）
    setImmediate(() => {
      flushArmed = false;
      flush();
    });
  }

  /** R26 §2①：队列级 deadline 的宿主定时器 —— 池全忙/全崩时没人触发 `flush`，排队作业仍要按时 settle。 */
  function armQueueDeadline(): void {
    if (queueTimer) clearTimeout(queueTimer);
    queueTimer = undefined;
    let next = 0;
    for (const j of queue) if (j.deadline > 0 && (!next || j.deadline < next)) next = j.deadline;
    if (!next) return;
    queueTimer = setTimeout(() => { queueTimer = undefined; flush(); }, Math.max(0, next - Date.now()));
    queueTimer.unref?.();
  }

  function flush(): void {
    refill();
    // R26 §2②：排队中已过期 ⇒ 直接以 JS_TIMEOUT 结束（不派发、不占 worker；与派发后的错误同码同形）
    for (let i = queue.length - 1; i >= 0; i -= 1) {
      const j = queue[i]!;
      if (j.deadline > 0 && j.deadline <= Date.now()) { queue.splice(i, 1); j.reject(new EngineError('JS_TIMEOUT', 'parse', { engine: 'sandbox', sourceId: '-', rule: redact(j.code.slice(0, 60)), input: { timeoutMs: j.timeoutMs, note: '排队超时（未派发，宿主 RPC 等待不计）' }, trace: [], retryable: false })); }
    }
    armQueueDeadline();
    if (queue.length === 0) return;
    /**
     * `#628` **把批次均分给空闲 worker**（原实现让第一个 worker 吃掉整批 ⇒ 池退化成单线程）。
     *
     * 真实缺陷（2026-10-25 实测，真 worker 池）：`size=4` 下发 4 个各耗 100ms 的纯计算脚本，
     * 总耗时 **400ms** —— 完全串行。原因就是旧实现「第一个空闲 worker 取队首最多 BATCH_MAX(32) 个」：
     * 目录求值的 in-flight 只有 `YUEDU_TOC_CONC`(4) ⇒ 那 4 个全进了 worker[0] 的批，
     * worker[1..3] 空转 ⇒ 七猫 1612 章实测 9.8ms/章（≈ 单 worker 串行）。
     *
     * `#480-b` 的 bench 没暴露它：那次是「1310 章 + 无界 `Promise.all`」⇒ 队列很深，
     * 32 个一批自然会摊到 4 个 worker。可一旦调用方**有界并发**（正是 `#480-a` 的要求），
     * 合批就把并行度吃掉了 —— 两个优化互相抵消。
     *
     * 修法：批大小 = `min(BATCH_MAX, ceil(候选数 / 空闲 worker 数))`：
     *   · 浅队列（4 个 / 4 worker）⇒ 每 worker 1 个 ⇒ 真并行；
     *   · 深队列（128 个 / 4 worker）⇒ 每 worker 32 个 ⇒ 仍保留合批摊薄往返。
     * 语义不变：批内顺序执行、同批仍要求 timeoutMs 一致（预算语义必须一致）。
     */
    const idle = pool.filter((pw) => !pw.busy);
    if (idle.length === 0) return;
    const timeoutMs = queue[0]!.timeoutMs;
    // 只挑与队首**同超时**的作业（其余留在队列原位，等对应批次）
    const candidates: QueuedJob[] = [];
    for (let i = 0; i < queue.length; ) {
      if (queue[i]!.timeoutMs !== timeoutMs) {
        i += 1;
        continue;
      }
      candidates.push(queue.splice(i, 1)[0]!);
    }
    if (candidates.length === 0) return;
    const per = Math.max(1, Math.min(BATCH_MAX, Math.ceil(candidates.length / idle.length)));
    let k = 0;
    for (const pw of idle) {
      if (k >= candidates.length) break;
      const chunk = candidates.slice(k, k + per);
      k += chunk.length;
      runChunk(pw, chunk, timeoutMs);
    }
    if (k < candidates.length) {
      // 派不完的放回队首（保持原顺序）：worker 一释放就会再 flush，不会饿死
      queue.unshift(...candidates.slice(k));
    }
  }

  function runChunk(pw: PooledWorker, jobs: QueuedJob[], timeoutMs: number): void {
    pw.busy = true;
    const id = randomUUID();
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** 批预算 = 各作业截止时刻的**最大值**（同批 timeoutMs 相同，差值只有入队先后） */
    let deadline = Date.now() + timeoutMs;
    let pausedAt = 0;
    /**
     * `#779` D：一次求值的耗时画像（只用于诊断，不参与任何判定）。
     *   · `hostMs`：宿主 RPC 处理时长（`beginHostWork`→`endHostWork`，已从预算扣除）
     *   · `rpcLagMs`：worker 发出 RPC → 宿主收到消息的间隔（宿主事件循环排队）
     *   · `rpcCalls`：批内 RPC 次数
     * 三者 + `computeMs = wall - hostMs` 足以区分「纯计算到顶」与「宿主 RPC 排队」：
     * 超时日志里 `rpcLag` 占比大 ⇒ 宿主挤占；`compute≈budget` 且 `rpcLag` 小 ⇒ 真计算。
     */
    const dispatchedAt = Date.now();
    let hostMs = 0;
    let rpcLagMs = 0;
    let rpcCalls = 0;
    /** `#537` ② A/B 计量：位图 RPC 条数与合并前的 op 数（只在 YUEDU_BITMAP_DIAG=1 时输出） */
    let bitmapRpcMsgs = 0;
    let bitmapOps = 0;
    const noteEval = (
      outcome: 'ok' | 'timeout' | 'fail',
    ): { evalMs: number; hostMs: number; rpcLagMs: number; rpc: number } => {
      const wallMs = Date.now() - dispatchedAt;
      const computeMs = Math.max(0, wallMs - hostMs);
      const snippet = redact((jobs[0]?.code ?? '').replace(/\s+/g, ' ').slice(0, 90));
      const detail = `jobs=${jobs.length} ${outcome} rpc=${rpcCalls} rpcLag=${Math.round(rpcLagMs)} code=${snippet}`;
      // 只记「慢求值/失败」：普通求值不写采样环，避免把 400 条容量挤掉（日志行为不变）
      if (outcome !== 'ok' || computeMs >= 100) recordBlock('sandbox-eval', computeMs, detail);
      if (hostMs >= 100) recordBlock('sandbox-host', hostMs, detail);
      if (rpcLagMs >= 100) recordBlock('sandbox-rpc-lag', rpcLagMs, detail);
      if (process.env['YUEDU_BITMAP_DIAG'] === '1') {
        console.log(
          `[bitmap-diag] evalMs=${computeMs} rpc=${rpcCalls} bitmapRpc=${bitmapRpcMsgs} bitmapOps=${bitmapOps} jobs=${jobs.length} ${outcome}`,
        );
      }
      if (outcome === 'timeout') {
        console.warn(
          `[sandbox-js] JS_TIMEOUT compute=${Math.round(computeMs)}ms host=${Math.round(hostMs)}ms` +
            ` rpcLag=${Math.round(rpcLagMs)}ms rpc=${rpcCalls} budget=${timeoutMs}ms jobs=${jobs.length} code=${snippet}`,
        );
      }
      return {
        evalMs: Math.round(computeMs),
        hostMs: Math.round(hostMs),
        rpcLagMs: Math.round(rpcLagMs),
        rpc: rpcCalls,
      };
    };

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      worker.off('message', onMessage);
      worker.off('error', onError);
      worker.off('exit', onExit);
    };
    /**
     * `#759` 标「基础设施故障」（worker 崩溃 / 绑定不可克隆）—— 让调用方（图片解密）
     * 能区分「脚本自身抛错」与「这条通道坏了」：后者回落宿主同步实现，前者不重跑。
     * 超时（`JS_TIMEOUT`）单独按 `code` 判，不在这里标（它可能是脚本死循环）。
     */
    const markInfra = (err: unknown): unknown => {
      try {
        (err as Record<string, unknown>)['__yueduWorkerInfra'] = true;
      } catch {
        /* 冻结错误对象时忽略：调用方仍可读 message */
      }
      return err;
    };
    const failAll = (err: unknown): boolean => {
      if (settled) return false;
      settled = true;
      cleanup();
      noteEval('fail');
      const tagged = markInfra(err);
      for (const j of jobs) j.reject(tagged);
      return true;
    };
    const onBudgetExhausted = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const evalStats = noteEval('timeout');
      terminate(pw);
      for (const j of jobs) {
        j.reject(
          new EngineError('JS_TIMEOUT', 'parse', {
            engine: 'sandbox',
            sourceId: '-',
            rule: redact(j.code.slice(0, 60)),
            input: {
              timeoutMs,
              note: '纯计算超时（宿主 RPC 等待时间已扣除）',
              // `#779` D：把画像一并带出（`[sandbox-js]` 行与 /api/diag 之外的结构化副本）
              ...evalStats,
            },
            trace: [],
            retryable: false,
          }),
        );
      }
    };
    const armTimer = () => {
      if (timer) clearTimeout(timer);
      if (pausedAt) return; // 宿主工作中：暂停计时（与单发同语义）
      timer = setTimeout(onBudgetExhausted, Math.max(0, deadline - Date.now()));
    };
    const beginHostWork = () => {
      if (settled || pausedAt) return;
      pausedAt = Date.now();
      if (timer) clearTimeout(timer);
    };
    const endHostWork = () => {
      if (settled || !pausedAt) return;
      const d = Date.now() - pausedAt; // 宿主耗时「还」给预算
      deadline += d;
      hostMs += d;
      pausedAt = 0;
      armTimer();
    };
    const onMessage = (m: { id?: string; kind?: string; callId?: number; job?: number; method?: string; args?: unknown; noReply?: boolean; at?: number; ok?: boolean; value?: unknown; batch?: boolean; values?: unknown; error?: string }) => {
      // worker 的 RPC 请求：按 `job` 路由回发起它的那个作业（批内顺序执行 ⇒ 一一对应）
      if (m.kind === 'rpc') {
        const callId = Number(m.callId);
        // `C-5`：worker 的未实现 java.* 成员只报一次（去重/限流/日志格式与 L1 同一份实现）。
        if (String(m.method) === 'javaMemberDiag') {
          const a = (m.args ?? {}) as { source?: unknown; member?: unknown };
          if (typeof a.member === 'string' && a.member) javaMemberDiagLog.note(String(a.source ?? ''), a.member);
          return;
        }
        const owner = jobs[Number(m.job ?? 0) || 0] ?? jobs[0];
        const handler = owner?.rpc;
        if (!handler) {
          if (!m.noReply) void sabReply(pw, callId, { ok: false, error: 'no rpc handler on host' });
          return;
        }
        rpcCalls += 1;
        if (String(m.method) === 'bitmap') {
          bitmapRpcMsgs += 1;
          const ba = m.args as { op?: string; ops?: unknown[] } | undefined;
          bitmapOps += ba && ba.op === 'batch' && Array.isArray(ba.ops) ? ba.ops.length : 1;
        }
        // `#779` D：worker 的 `at` 是发出 postMessage 的时刻；差值 = 宿主事件循环排队（budget 仍在跑）
        if (!m.noReply) {
          const sentAt = Number(m.at);
          if (Number.isFinite(sentAt) && sentAt > 0) rpcLagMs += Math.max(0, Date.now() - sentAt);
        }
        beginHostWork();
        void Promise.resolve()
          .then(() => handler(String(m.method), m.args))
          .then((v) => {
            endHostWork();
            if (!m.noReply) {
              // `#537` ②：宿主标记了原始字节 ⇒ 走 status=3 直传（免 base64/JSON 化）
              const raw = v && typeof v === 'object' ? (v as Record<string, unknown>)[RAW_REPLY_FIELD] : undefined;
              if (raw instanceof Uint8Array) void sabReplyRaw(pw, callId, raw);
              else void sabReply(pw, callId, { ok: true, value: v ?? null });
            }
          })
          .catch((err: unknown) => {
            endHostWork();
            if (!m.noReply) void sabReply(pw, callId, { ok: false, error: String(err instanceof Error ? err.message : err) });
          });
        return;
      }
      if (m.id !== id || settled) return;
      settled = true;
      cleanup();
      noteEval('ok');
      if (m.ok && m.batch && Array.isArray(m.values)) {
        // 批量回包：逐作业兑现（每项形如 {ok:true,value} / {ok:false,error}）
        const vals = m.values as Array<{ ok?: boolean; value?: unknown; error?: string }>;
        for (let i = 0; i < jobs.length; i += 1) {
          const r = vals[i];
          if (r && r.ok) jobs[i]!.resolve(r.value as unknown);
          else {
            jobs[i]!.reject(new Error(r?.error ?? 'sandbox eval failed'));
          }
        }
      } else if (m.ok) {
        for (const j of jobs) j.resolve(m.value as unknown);
      } else {
        for (const j of jobs) j.reject(new Error(m.error ?? 'sandbox eval failed'));
      }
      release(pw, jobs.length);
    };
    /**
     * R26 §1①：崩溃 ⇒ 摘死槽 → 补位 → 推进队列。改前只 `failAll`：死槽 `busy=true` 占位、`refill()` 认不出缺口。
     * `failAll` 保留（作业照样以 `WORKER_CRASH_CODE` 明确失败）；超时路径已 settle 的直接返回（补位交给下一次 flush）。
     */
    const onCrash = (err: unknown) => {
      if (!failAll(Object.assign(err instanceof Error ? err : new Error(String(err)), { code: WORKER_CRASH_CODE }))) return;
      terminate(pw);
      refill();
      flush();
    };
    const onError = (e: Error) => onCrash(e);
    const onExit = () => onCrash(new Error('sandbox worker 意外退出'));
    const worker = pw.worker;

    worker.on('message', onMessage);
    worker.on('error', onError);
    worker.on('exit', onExit);
    armTimer();
    try {
      // `#771`：`postMessage` 的**结构化克隆在宿主线程同步执行**（大 result/bindings 可达几十 ms）
      probeEnter('sandbox:post');
      try {
        worker.postMessage({
          id,
          jobs: jobs.map((j) => ({
            code: j.code,
            bindings: j.bindings,
            hoistFns: j.hoistFns,
            hoistVars: j.hoistVars,
            ...(j.lib !== undefined ? { lib: j.lib } : {}),
            ...(j.libFns ? { libFns: j.libFns } : {}),
            ...(j.libVars ? { libVars: j.libVars } : {}),
            ...(j.chain ? { chain: true } : {}),
            // `#636`：同上白名单 —— 这条不发，worker 永远收不到（本轮实测踩过）
            ...(j.libGlobalNames ? { libGlobalNames: true } : {}),
            ...(j.vm ? { vm: true } : {}),
            ...(j.sourceLabel ? { sourceLabel: j.sourceLabel } : {}),
          })),
        });
      } finally {
        probeLeave();
      }
    } catch (e) {
      // 绑定里混进了不可克隆的值（函数/Proxy/DOM）——报出**键名**，便于定位是谁
      const bad: string[] = [];
      for (const j of jobs) {
        for (const [k, v] of Object.entries(j.bindings ?? {})) {
          try {
            structuredClone(v);
          } catch {
            bad.push(k);
          }
        }
      }
      cleanup();
      noteEval('fail');
      for (const j of jobs) {
        j.reject(
          markInfra(
            new Error(`worker 绑定不可克隆（键：${bad.join(',') || '未知'}）：${e instanceof Error ? e.message : String(e)}`),
          ),
        );
      }
      terminate(pw);
    }
  }

  const poolApi = {
    async eval<T = unknown>(evalOpts: {
      code: string;
      bindings?: Record<string, unknown>;
      timeoutMs?: number;
      /** 宿主 RPC：worker 内 java.ajax/webView/getString 回调（宿主异步执行，不阻塞） */
      rpc?: (method: string, args: unknown) => Promise<unknown>;
      /** 顶层声明提升名单（宿主 scanDecls 扫出）——见 JsSandboxPool.eval 注释 */
      hoistFns?: string[];
      hoistVars?: string[];
      /** `#611` step3 / `#624`：jsLib 分开下发（chain 模式进独立作用域） */
      lib?: string;
      libFns?: string[];
      libVars?: string[];
      chain?: boolean;
      /**
       * `#636` 第二层：lib 名字镜像到 realm 全局（只对「jsLib 是远程 URL 表」的源开）。
       * ⚠️ 这里是**白名单转发**：不加进类型与下面的 queue.push，字段会被静默丢掉
       * （本轮就栽在这 —— 宿主发了、worker 收不到，`libGlobalFlag=undefined`）。
       */
      libGlobalNames?: boolean;
      vm?: boolean;
      /** R26 §4：C-5 的源身份（透传给 worker，与 L1 逐字一致；缺失时 worker 回退 `__yueduSourceFields`） */
      sourceLabel?: string;
    }): Promise<T> {
      // R122b：池已释放 ⇒ 明确失败（不许悄悄 spawn 回来，也不许永远排队）
      if (disposed) return Promise.reject(new Error('sandbox 池已释放（dispose），不再接受求值'));
      const timeoutMs = evalOpts.timeoutMs ?? defaultTimeoutMs;
      return new Promise<T>((resolve, reject) => {
        queue.push({
          code: evalOpts.code,
          bindings: evalOpts.bindings ?? {},
          hoistFns: evalOpts.hoistFns ?? [],
          hoistVars: evalOpts.hoistVars ?? [],
          timeoutMs,
          deadline: timeoutMs > 0 ? Date.now() + timeoutMs : 0,
          ...(evalOpts.lib !== undefined ? { lib: evalOpts.lib } : {}),
          ...(evalOpts.libFns ? { libFns: evalOpts.libFns } : {}),
          ...(evalOpts.libVars ? { libVars: evalOpts.libVars } : {}),
          ...(evalOpts.chain ? { chain: true } : {}),
          ...(evalOpts.libGlobalNames ? { libGlobalNames: true } : {}),
          ...(evalOpts.vm ? { vm: true } : {}),
          ...(evalOpts.sourceLabel ? { sourceLabel: evalOpts.sourceLabel } : {}),
          ...(evalOpts.rpc ? { rpc: evalOpts.rpc } : {}),
          resolve: resolve as (v: unknown) => void,
          reject,
        });
        armFlush();
      });
    },
    /**
     * R122b **释放池**：终止全部 worker + 拒绝排队作业（见 `JsSandboxPool.dispose` 的注释：
     * `worker.unref()` 挡不住「交换过消息后留下的 ref MessagePort」⇒ 宿主退出前必须显式收）。
     *
     * 只做两件事，**不动**正在跑的批次：`terminate()` 会让 worker 的 `exit` 事件把在飞作业
     * 以明确错误结掉（见 `#759` 的 `failAll`），不需要在这里重复 rejection。
     */
    dispose(): void {
      if (disposed) return;
      disposed = true;
      const all = pool.splice(0);
      for (const pw of all) void pw.worker.terminate().catch(() => undefined);
      // 还没派发的作业：立刻以明确错误收场（否则调用方会等到自己的超时，退不出也不报错）
      for (const j of queue.splice(0)) j.reject(new Error('sandbox 池已释放（dispose），未派发的作业不再执行'));
    },
  };
  // 品牌标记：createHybridJsEvaluator 据此区分「真 worker 池」与测试桩
  Object.defineProperty(poolApi, '__yueduWorkerPool', { value: true });
  Object.defineProperty(poolApi, '__yueduPoolState', { value: () => ({ size, alive: pool.length, refillFailures }) });
  return poolApi as JsSandboxPool & { __yueduWorkerPool: true };
}
