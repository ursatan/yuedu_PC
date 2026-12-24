/**
 * `EngineContext` 工厂 —— 把散在 70+ 个测试文件里的手写 `makeCtx` 收敛成一个。
 *
 * 默认值全部是「安全替身」：
 *   · `http.request` 抛错（防止测试意外发真实请求）
 *   · `sandbox.eval` 抛错（同理）
 *   · `trace` / `variables` / `storage` 是**契约完整**的内存实现（见 R44 §1：
 *     引擎内部会调 `trace.begin()/push()/tail()`、`variables.has()/dump()/load()`，
 *     只给 `tail(){}` 的空壳会让真实引擎路径直接 TypeError —— 那不是「替身」，是坏件）
 * 需要什么行为，用 `overrides` 覆盖对应字段即可 —— 不再每个测试重写 20 行对象字面量。
 *
 * 仅 `import type` 取 core 的契约：运行期对 `@yuedu/core` 零依赖。
 */
import type { EngineContext } from '@yuedu/core/contract';
import type { TraceEntry, TraceSink, TraceTimer } from '@yuedu/core';
import type { PipelineStage } from '@yuedu/core/contract';

export interface CtxOverrides {
  reqId?: string;
  sourceId?: string;
  signal?: AbortSignal;
  deadlineAt?: number;
  jsComputeTimeoutMs?: number;
  http?: Partial<EngineContext['http']>;
  sandbox?: Partial<EngineContext['sandbox']>;
  trace?: Partial<EngineContext['trace']>;
  /** 变量初值（`[k,v][]` 或普通对象）；运行时由内存 `VariableStore` 承载 */
  variables?: Iterable<[string, unknown]> | Record<string, unknown>;
  /** `storage` 初值；运行时由内存 `KeyValueStore` 承载 */
  storage?: Record<string, string> | Iterable<[string, string]>;
  /** 直接给一个现成的 `VariableStore`（需要跨 ctx 共享同一份变量时用） */
  variablesStore?: EngineContext['variables'];
  /** 直接给一个现成的 `KeyValueStore`（需要跨 ctx 共享同一份存储时用） */
  storageStore?: EngineContext['storage'];
  /** 源级 Cookie（不传 = `undefined`，与 hub 未挂 cookie 时的分支一致） */
  cookies?: EngineContext['cookies'];
  loginInfo?: Map<string, string>;
  webRenderer?: EngineContext['webRenderer'];
  extra?: Record<string, unknown>;
}

/** 与 `core/trace` 一致的上限：500 条、单值 2000 字符截断 */
const MAX_ENTRIES = 500;
const MAX_VALUE_LEN = 2000;

function truncate(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  return v.length > MAX_VALUE_LEN ? `${v.slice(0, MAX_VALUE_LEN)}…(截断 ${v.length} 字符)` : v;
}

/** 内存版 `TraceSink`：语义对齐 `core/trace`（含 `begin()` 计时与 `tail()` 截尾） */
export function memoryTraceSink(onEntry?: (e: TraceEntry) => void): TraceSink {
  const entries: TraceEntry[] = [];
  const listeners = new Set<(e: TraceEntry) => void>();

  function push(entry: Omit<TraceEntry, 'at'>): void {
    const full: TraceEntry = {
      ...entry,
      input: truncate(entry.input),
      output: truncate(entry.output),
      at: Date.now(),
    };
    entries.push(full);
    if (entries.length > MAX_ENTRIES) entries.shift();
    onEntry?.(full);
    for (const fn of listeners) fn(full);
  }

  return {
    push,

    begin(stage: PipelineStage, rule?: string, input?: unknown): TraceTimer {
      const t0 = performance.now();
      return {
        end(output?: unknown, err?: unknown) {
          push({
            stage,
            rule,
            input,
            output,
            ms: Math.round(performance.now() - t0),
            error: err ? String(err instanceof Error ? err.message : err) : undefined,
          });
        },
      };
    },

    tail(n: number) {
      return n <= 0 ? [] : entries.slice(-n);
    },

    all() {
      return [...entries];
    },

    subscribe(fn: (e: TraceEntry) => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}

/** 内存版 `VariableStore`（`get` 未命中给 `undefined`，与契约一致） */
function memoryVariables(init: CtxOverrides['variables'] = {}) {
  const map = new Map<string, unknown>(
    Symbol.iterator in Object(init) && typeof (init as Iterable<[string, unknown]>)[Symbol.iterator] === 'function'
      ? (init as Iterable<[string, unknown]>)
      : Object.entries(init as Record<string, unknown>),
  );
  return {
    map,
    get: (k: string) => map.get(k),
    set: (k: string, v: unknown) => void map.set(k, v),
    has: (k: string) => map.has(k),
    delete: (k: string) => void map.delete(k),
    dump: () => Object.fromEntries(map),
    load: (vars: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(vars)) map.set(k, v);
    },
  };
}

/** 内存版 `KeyValueStore`（`get` 未命中给 `null`，与契约一致） */
function memoryStore(init: CtxOverrides['storage'] = {}) {
  const map = new Map<string, string>(
    init && typeof (init as Iterable<[string, string]>)[Symbol.iterator] === 'function'
      ? (init as Iterable<[string, string]>)
      : Object.entries(init as Record<string, string>),
  );
  return {
    map,
    async get(key: string) {
      return map.get(key) ?? null;
    },
    async set(key: string, value: string) {
      map.set(key, value);
    },
    async delete(key: string) {
      return map.delete(key);
    },
    async keys() {
      return [...map.keys()];
    },
  };
}

/**
 * 造一个可用但「不发真请求 / 不跑脚本」的 EngineContext。
 *
 * @example
 * const ctx = createEngineCtx({ sourceId: 'src-1' });
 * const ctx2 = createEngineCtx({ http: { async request() { return { status: 200, headers: {}, body: '' }; } } });
 */
export function createEngineCtx(overrides: CtxOverrides = {}): EngineContext {
  const ctx = {
    reqId: overrides.reqId ?? 'test',
    sourceId: overrides.sourceId ?? 'src-1',
    signal: overrides.signal ?? new AbortController().signal,
    deadlineAt: overrides.deadlineAt,
    jsComputeTimeoutMs: overrides.jsComputeTimeoutMs,
    http: {
      async request() {
        throw new Error('testkit: 未注入 http，测试不应发真实请求');
      },
      ...overrides.http,
    },
    sandbox: {
      async eval() {
        throw new Error('testkit: 未注入 sandbox，测试不应执行脚本');
      },
      ...overrides.sandbox,
    },
    trace: {
      ...memoryTraceSink(),
      ...(overrides.trace ?? {}),
    },
    variables: overrides.variablesStore ?? memoryVariables(overrides.variables),
    storage: overrides.storageStore ?? memoryStore(overrides.storage),
    ...(overrides.cookies ? { cookies: overrides.cookies } : {}),
    ...(overrides.loginInfo ? { loginInfo: overrides.loginInfo } : {}),
    ...(overrides.webRenderer ? { webRenderer: overrides.webRenderer } : {}),
    ...(overrides.extra ?? {}),
  };

  return ctx as unknown as EngineContext;
}
