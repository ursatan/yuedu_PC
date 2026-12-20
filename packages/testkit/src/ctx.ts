/**
 * `EngineContext` 工厂 —— 把散在 78 个测试文件里的手写 `makeCtx` 收敛成一个。
 *
 * 默认值全部是「安全替身」：
 *   · `http.request` 抛错（防止测试意外发真实请求）
 *   · `sandbox.eval` 抛错（同理）
 *   · `trace.tail()` 返回空数组
 *   · `storage` 是内存 Map，`variables` 是内存 Map
 * 需要什么行为，用 `overrides` 覆盖对应字段即可 —— 不再每个测试重写 20 行对象字面量。
 *
 * 仅 `import type` 取 core 的契约：运行期对 `@yuedu/core` 零依赖。
 */
import type { EngineContext } from '@yuedu/core/contract';

export interface CtxOverrides {
  reqId?: string;
  sourceId?: string;
  signal?: AbortSignal;
  deadlineAt?: number;
  jsComputeTimeoutMs?: number;
  http?: Partial<EngineContext['http']>;
  sandbox?: Partial<EngineContext['sandbox']>;
  trace?: { tail?: () => unknown[] } & Record<string, unknown>;
  variables?: Iterable<[string, string]>;
  storage?: Record<string, string>;
  extra?: Record<string, unknown>;
}

/** 内存版 `KeyValueStore`（`get` 未命中给 `null`，与契约一致） */
function memoryStore(init: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(init));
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
 * 造一个可用但「不发真请求」的 EngineContext。
 *
 * @example
 * const ctx = createEngineCtx({ sourceId: 'src-1' });
 * const ctx2 = createEngineCtx({ http: { async request() { return { status: 200, headers: {}, body: '' }; } } });
 */
export function createEngineCtx(overrides: CtxOverrides = {}): EngineContext {
  const storage = memoryStore(overrides.storage);
  const variables = new Map<string, string>(overrides.variables ?? []);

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
    },    sandbox: {
      async eval() {
        throw new Error('testkit: 未注入 sandbox，测试不应执行脚本');
      },
      ...overrides.sandbox,
    },
    trace: {
      tail: () => [],
      ...overrides.trace,
    },
    variables: {
      map: variables,
      get: (k: string) => variables.get(k),
      set: (k: string, v: string) => void variables.set(k, v),
      delete: (k: string) => variables.delete(k),
      entries: () => [...variables.entries()],
    },
    storage,
    ...(overrides.extra ?? {}),
  };

  return ctx as unknown as EngineContext;
}
