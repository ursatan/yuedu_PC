/**
 * R72（D-13 第二档 S1.1）：worker 侧工厂的**注入契约**——只放类型。
 *
 * ## 为什么不进 `PARTS`、不进产物
 * `scripts/build-worker-src.mjs` 只编译脚本风格的片段（顶层函数、无 `import`/`export`）。
 * 本文件恰恰需要 `export type` 才能被 `import type` 引用；而 `import type` 在
 * `ts.transpileModule` 下**整行消失**（R71 探针实证）⇒ 它只参与类型检查，零运行时痕迹。
 *
 * ## 为什么把 deps 写成「必填字段」而不是万能 context
 * 每个工厂只列**它真正用到的键**（R71 设计 §3）：改模板里任一依赖名，`pnpm -r typecheck`
 * 立刻红；反过来，给一个 `{ rpc, ruleState, … }` 大对象就等于放弃这道锁。
 *
 * ## 与宿主 L1 的关系
 * `selector/js.ts` 的 `makeThisScope` / `makeCookieStub` / `makeCacheStub` / `makeJavaStub`
 * 是同一批桩的**宿主版**（依赖 Store 而非 `rpc`）。两边语义必须逐条一致，见 `docs/ref/R71-d13-second-tier-design.md` §6（D8 契约锁）。
 */

/** 模板顶部的同步 RPC（`worker-src.ts` 的 `rpc`，SAB + `Atomics.wait`；调用点 119 处 / 50 种方法） */
export type RpcFn = (method: string, args?: unknown) => unknown;

/**
 * `this` 作用域面（Legado `AnalyzeRule` 的 this.put/get/M + HeaderMap）。
 * 与 L1 `makeThisScope` **逐项一致**：6 个方法，多一个少一个都算漂移。
 */
export type ThisScope = {
  /** 源变量读取（跨脚本、按源持久：回宿主） */
  M: (k: unknown) => unknown;
  get: (k: unknown) => unknown;
  /** 单参 = 保存整份源变量；双参 = put(k, v)（两形态见 L1 注释） */
  put: (k: unknown, v?: unknown) => unknown;
  setHeaders: () => undefined;
  encode: (s: unknown) => string;
  /** `Legado BaseSource.getHeaderMap()`：jsLib 常写 `this.getHeaderMap()` 取签名字段 */
  getHeaderMap: () => Record<string, unknown>;
};

/** `createWorkerThisScope` 的注入面：只有一个 `rpc`（这正说明 it 是无状态常量） */
export type ThisScopeDeps = { rpc: RpcFn };
