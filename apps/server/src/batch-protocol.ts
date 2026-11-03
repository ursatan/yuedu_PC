/**
 * `#746` B1：主进程 ↔ 批处理子进程的 **IPC 协议**（唯一实现，两侧共用）。
 *
 * 为什么要单独一个文件：主进程（`batch-runner.ts`）与子进程（`batch-child.ts`）必须
 * 对「消息长什么样」有**同一份**定义，否则一侧改字段另一侧静默收不到（那是静默失败）。
 *
 * 单写者约定（B1 版）：
 *  · 子进程**只读** `data/yuedu.db` 与 `data/kv.json`（`SourceDb.openReadOnly`）；
 *  · 子进程产生的**任何写**（源变量 / 缓存）都以 `kv-write` 交回主进程执行；
 *  · 体检结果 / 批量校验结果同样只回主进程，由主进程落盘（`doctor-patrol.json` 等）。
 */

/** 本轮搬进子进程的批处理种类（登录/浏览器/验证码**不在其中**，见 B2 待办） */
export type BatchJobKind = 'patrol' | 'validate-all' | 'verify';

/** 主 → 子：一个任务 */
export interface BatchJobMessage {
  t: 'job';
  id: string;
  kind: BatchJobKind;
  payload: unknown;
  /** 单任务超时（ms）——子进程内也按它自设上限，避免主进程先杀 */
  timeoutMs: number;
}

/** 子 → 主：任务结果（`ok=false` 时带 `error`） */
export interface BatchResultMessage {
  t: 'result';
  id: string;
  ok: boolean;
  result?: unknown;
  /** 子进程内耗时（ms），主进程日志直接用它（不含冷启动） */
  ms?: number;
  error?: string;
}

/** 子 → 主：一次存储写回（`value === null` = 删除） */
export interface BatchKvWriteMessage {
  t: 'kv-write';
  key: string;
  value: string | null;
}

/** 子 → 主：日志（主进程原样打 `[batch]` 前缀） */
export interface BatchLogMessage {
  t: 'log';
  msg: string;
}

export type BatchChildMessage = BatchResultMessage | BatchKvWriteMessage | BatchLogMessage;

/** `verify` 任务的入参（与 `/api/sources/verify-batch` 的请求体对齐） */
export interface BatchVerifyPayload {
  ids: string[];
  opts: {
    keyword?: string;
    concurrency?: number;
    markOnError?: boolean;
    checkDiscoveryDeep?: boolean;
  };
}

/** `patrol` 任务回传的行（与 `DoctorPatrolDeps.collect` 的产出同形） */
export interface BatchPatrolRow {
  id: string;
  name?: string;
  kind: string;
  raw: Record<string, unknown>;
  issues: unknown[];
}

/**
 * `verify` 任务的**标记回传**（单写者：子进程只在内存里打标，真正写库在主进程）。
 *
 * 只回「注释 / 分组」两个字段（`markVerifyFailure` / `clearVerifyMark` 只动这两个），
 * 避免整份 raw 回写覆盖主进程期间的用户编辑。
 */
export interface BatchVerifyMark {
  id: string;
  comment?: string;
  group?: string;
}

export interface BatchVerifyResult {
  results: unknown[];
  changed: BatchVerifyMark[];
}
