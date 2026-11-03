/**
 * `#746` B1：**批处理子进程的宿主侧管理器**。
 *
 * 目标：把「源体检 / 批量校验」这类后台批处理从主进程搬走 —— 它们会跑源 JS、同步 HTTP，
 * 一旦并发起来就会把主线程按死（`stall` + `dom-select` + `sync-http` 全从这条路径来）。
 *
 * 四条护栏（用户本轮明确要求）：
 *  1. **故障隔离**：子进程崩了只是本任务失败 —— 主进程进程照跑，下一次任务**自动重启**子进程；
 *  2. **单次任务超时**：`YUEDU_BATCH_TIMEOUT_MS`（默认 300s）到点 `SIGKILL`，显式拒绝并留日志；
 *  3. **并发在子进程内自控**：主进程侧**串行排队**（批处理本来就是后台，再叠并发只会打凶出口）；
 *     子进程内的 `verifySources` 并发上限由 `YUEDU_BATCH_CONCURRENCY`（默认 2）约束；
 *  4. **单写者（B1）**：子进程只读 `data/yuedu.db` / `data/kv.json`；它要写的键值通过
 *     `kv-write` 消息交回本模块 → 由主进程的存储执行（子进程自己不落盘）。
 *
 * 入口解析（与 `dom-backend.ts` 同一套思路）：
 *  1. `YUEDU_BATCH_CHILD_FILE`（测试/探针显式指定）；
 *  2. 同目录 `batch-child.mjs`（桌面 bundle：`apps/desktop/build-server.mjs` 产出）；
 *  3. 同目录 `batch-child.ts`（开发/测试：`fork` 带 `--import tsx`）。
 *
 * 关闭开关：`YUEDU_BATCH_PROCESS=0` ⇒ 调用方走旧的「同进程批处理」，本模块不启动任何子进程。
 */
import { fork, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  BatchChildMessage,
  BatchJobKind,
  BatchJobMessage,
  BatchVerifyPayload,
} from './batch-protocol';

export interface BatchRunnerOptions {
  /** 显式入口（测试用）；不传按上面的三档解析 */
  entry?: string;
  /** 子进程环境（默认继承当前进程；调用方补 `YUEDU_DATA_DIR` 等） */
  env?: Record<string, string | undefined>;
  /** 单次任务超时（ms），默认 `YUEDU_BATCH_TIMEOUT_MS` / 300s */
  timeoutMs?: number;
  log?: (msg: string) => void;
  /** 子进程写回的键值（`value === null` = 删除） */
  onKvWrite?: (key: string, value: string | null) => void;
}

export interface BatchRunnerStatus {
  enabled: boolean;
  entry: string | null;
  pid: number | null;
  running: boolean;
  /** 已开始的子进程数（含重启） */
  spawns: number;
  /** 已结束的任务数（含失败） */
  jobs: number;
  /** 超时被杀次数 */
  timeouts: number;
  /** 异常退出次数（崩溃/OOM/被杀） */
  exits: number;
  lastMs: number;
  lastError: string | null;
}

interface Pending {
  id: string;
  /** 发起该任务的子进程 —— 旧进程的 `exit` 不得拒绝新进程上的任务 */
  child: ChildProcess;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

export function batchProcessEnabled(): boolean {
  return process.env['YUEDU_BATCH_PROCESS'] !== '0';
}

function selfDir(): string {
  const u = import.meta.url;
  if (u.startsWith('file:')) return path.dirname(fileURLToPath(u));
  return path.dirname(u);
}

function resolveEntry(forced?: string): string | null {
  if (forced && fs.existsSync(forced)) return forced;
  const env = process.env['YUEDU_BATCH_CHILD_FILE'];
  if (env && fs.existsSync(env)) return env;
  const dir = selfDir();
  for (const name of ['batch-child.mjs', 'batch-child.cjs', 'batch-child.ts']) {
    const p = path.join(dir, name);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export function createBatchRunner(opts: BatchRunnerOptions = {}) {
  const log = opts.log ?? ((m: string) => console.error(m));
  const timeoutMs = Math.max(
    5_000,
    (opts.timeoutMs ?? Number(process.env['YUEDU_BATCH_TIMEOUT_MS'] ?? '')) || 300_000,
  );
  const entry = resolveEntry(opts.entry);
  const stats = { spawns: 0, jobs: 0, timeouts: 0, exits: 0, lastMs: 0, lastError: null as string | null };

  let child: ChildProcess | null = null;
  /** 主动停止（`stop()`）期间不把退出算成崩溃 */
  let stopping = false;
  let pending: Pending | null = null;
  let seq = 1;
  /** 主进程侧串行队列（批处理是后台任务，不叠并发） */
  let chain: Promise<unknown> = Promise.resolve();

  function killChild(reason: string): void {
    const c = child;
    child = null;
    if (!c) return;
    try {
      c.kill('SIGKILL');
    } catch {
      /* 已退出 */
    }
    log(`[batch] 已终止子进程（${reason}）pid=${c.pid ?? '-'}`);
  }

  function failPending(err: Error): void {
    const p = pending;
    pending = null;
    if (!p) return;
    clearTimeout(p.timer);
    p.reject(err);
  }

  function ensureChild(): ChildProcess {
    if (child) return child;
    if (!entry) throw new Error('批处理子进程入口未找到（batch-child.mjs / batch-child.ts）');
    const isTs = entry.endsWith('.ts');
    const c = fork(entry, [], {
      cwd: path.dirname(entry),
      env: { ...process.env, ...(opts.env ?? {}) },
      // `batch-child.ts` 在开发/测试下由 tsx 装载；bundle 形态不需要
      ...(isTs ? { execArgv: ['--import', 'tsx'] } : {}),
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    c.stdout?.setEncoding('utf8');
    c.stderr?.setEncoding('utf8');
    c.stdout?.on('data', (s: string) => {
      for (const line of String(s).split('\n')) if (line.trim()) log(`[batch] ${line.trim()}`);
    });
    c.stderr?.on('data', (s: string) => {
      for (const line of String(s).split('\n')) if (line.trim()) log(`[batch] ${line.trim()}`);
    });
    c.on('message', (m: BatchChildMessage) => {
      if (!m || typeof m !== 'object') return;
      if (m.t === 'result') {
        const p = pending;
        if (!p || p.id !== m.id) return;
        pending = null;
        clearTimeout(p.timer);
        stats.lastMs = m.ms ?? 0;
        stats.jobs += 1;
        if (m.ok) p.resolve(m.result);
        else p.reject(new Error(m.error ?? 'batch job failed'));
        return;
      }
      if (m.t === 'kv-write') {
        // 单写者：子进程只发起，真正落盘由主进程做
        try {
          opts.onKvWrite?.(m.key, m.value);
        } catch (e) {
          log(`[batch] 写回失败 ${m.key}：${e instanceof Error ? e.message : String(e)}`);
        }
        return;
      }
      if (m.t === 'log') log(`[batch] ${m.msg}`);
    });
    c.on('error', (e) => {
      if (stopping) return;
      stats.exits += 1;
      stats.lastError = String(e?.message ?? e);
      if (child === c) child = null;
      log(`[batch] 子进程错误：${stats.lastError}（下次任务时重启）`);
      if (pending?.child === c) failPending(new Error(`批处理子进程错误：${stats.lastError}`));
    });
    c.on('exit', (code, signal) => {
      if (child === c) child = null;
      if (stopping) return;
      stats.exits += 1;
      const detail = `code=${code ?? '-'} signal=${signal ?? '-'}`;
      stats.lastError = `子进程退出（${detail}）`;
      log(`[batch] 子进程异常退出（${detail}），下次任务时重启`);
      if (pending?.child === c) failPending(new Error(`批处理子进程退出（${detail}）`));
    });
    child = c;
    stats.spawns += 1;
    log(`[batch] 子进程已启动 pid=${c.pid ?? '-'} entry=${path.basename(entry)}`);
    return c;
  }

  async function runOnce(kind: BatchJobKind, payload: unknown, jobTimeout = timeoutMs): Promise<unknown> {
    const c = ensureChild();
    const id = `b${seq++}`;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        stats.timeouts += 1;
        stats.jobs += 1;
        stats.lastError = `任务超时（${jobTimeout}ms）`;
        failPending(new Error(`批处理任务超时（${jobTimeout}ms）`));
        log(`[batch] 任务超时 ${jobTimeout}ms · kind=${kind} · 终止子进程并将在下次任务时重启`);
        killChild('任务超时');
      }, jobTimeout);
      pending = { id, child: c, resolve, reject, timer };
      const msg: BatchJobMessage = { t: 'job', id, kind, payload, timeoutMs: jobTimeout };
      try {
        c.send(msg);
      } catch (e) {
        failPending(new Error(`派发失败：${e instanceof Error ? e.message : String(e)}`));
        killChild('派发失败');
      }
    });
  }

  return {
    get entry(): string | null {
      return entry;
    },
    /** 串行执行一个批处理任务（主进程侧排队）；子进程不可用时抛错，调用方决定是否回落 */
    run(kind: BatchJobKind, payload?: unknown, jobTimeout?: number): Promise<unknown> {
      const next = chain.then(() => runOnce(kind, payload, jobTimeout));
      // 队列本身不因单个任务失败而中断
      chain = next.catch(() => undefined);
      return next;
    },
    /** `verify` 的薄封装（让 index.ts 的调用点只关心「跑哪些源」） */
    verify(payload: BatchVerifyPayload, jobTimeout?: number): Promise<unknown> {
      return this.run('verify', payload, jobTimeout);
    },
    status(): BatchRunnerStatus {
      return {
        enabled: batchProcessEnabled(),
        entry,
        pid: child?.pid ?? null,
        running: pending !== null,
        ...stats,
      };
    },
    /** 优雅停止（服务关停/测试收尾）：拒绝在飞任务并杀掉子进程 */
    async stop(): Promise<void> {
      stopping = true;
      failPending(new Error('批处理子进程已停止'));
      const c = child;
      child = null;
      if (!c) return;
      await new Promise<void>((resolve) => {
        const done = (): void => resolve();
        c.once('exit', done);
        try {
          c.kill('SIGKILL');
        } catch {
          done();
        }
        // 兜底：2s 内没退出也不阻塞关停
        setTimeout(done, 2000).unref?.();
      });
      stopping = false;
      log('[batch] 子进程已停止');
    },
  };
}

export type BatchRunner = ReturnType<typeof createBatchRunner>;
