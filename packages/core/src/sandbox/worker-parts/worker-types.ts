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
import type { KeyObject } from 'node:crypto';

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

/**
 * cookie 桩的方法面（R76）：与 L1 `makeCookieStub` **逐项一致** —— 10 个方法。
 * 未知成员由 Proxy 兜底成 `() => ''`（兼容旧源），所以「少一个方法」在这里不会报错，
 * 只能靠 `worker-stub-contract`（后续 D8）与语料回归发现。
 */
export type CookieStub = {
  get: (k: unknown) => string;
  set: (k: unknown, v: unknown) => void;
  remove: (k: unknown) => void;
  header: () => string;
  getCookie: (url: unknown) => string;
  setCookie: (url: unknown, ck: unknown) => void;
  replaceCookie: (url: unknown, ck: unknown) => void;
  removeCookie: () => void;
  getKey: (url: unknown, key: unknown) => string;
  /** `#410`：回宿主写**源级 CookieStore**（判据唯一实现在宿主 `selector/web-cookie.ts`） */
  setWebCookie: (url: unknown, cookie: unknown) => string;
};

/** `createWorkerCookieStub` 的注入面：同样只有 `rpc`（cookie 桩无状态、全部读写都回宿主） */
export type CookieStubDeps = { rpc: RpcFn };

/**
 * cache 桩的方法面（R77）：Legado `CacheManager` 的 13 个入口，与 L1 `makeCacheStub` 同源。
 * 两层语义：`put`/`get` 走**持久**（源级磁盘缓存），`putMemory`/`getMemory` 走**进程内**；
 * `getInt` / `getLong` / `getDouble` / `getFloat` 是数值化变体（未命中 → `null`，不是 0/NaN）。
 */
export type CacheStub = {
  put: (k: unknown, v: unknown, saveTime?: unknown) => unknown;
  putMemory: (k: unknown, v: unknown) => unknown;
  get: (k: unknown, onlyDisk?: unknown) => unknown;
  getMemory: (k: unknown) => unknown;
  getFromMemory: (k: unknown) => unknown;
  delete: (k: unknown) => boolean;
  deleteMemory: (k: unknown) => boolean;
  putFile: (k: unknown, v: unknown, saveTime?: unknown) => unknown;
  getFile: (k: unknown) => unknown;
  getInt: (k: unknown) => number | null;
  getLong: (k: unknown) => number | null;
  getDouble: (k: unknown) => number | null;
  getFloat: (k: unknown) => number | null;
};

/**
 * `createWorkerCacheStub` 的注入面。
 * `cacheNum` 也走注入（而不是从模板借名字）：它已在 R70 迁进 `legacy-helpers.ts`，
 * 但装配行在模板里 —— 显式传进来，读装配行就知道这个桩依赖哪两样东西。
 */
export type CacheStubDeps = {
  rpc: RpcFn;
  cacheNum: (v: unknown, truncate?: boolean) => number | null;
};

/**
 * `createWorkerSymCrypto` 的返回面（R78）——Legado `SymmetricCrypto` 的 8 个方法。
 * 与 `legacy-helpers.ts` 里的同名内部类型逐条一致（那边不 export，这里只是注入声明）。
 */
export type SymCryptoFace = {
  encrypt: (data: unknown) => number[];
  decrypt: (data: unknown) => number[];
  encryptStr: (data: unknown) => string;
  decryptStr: (data: unknown) => string;
  encryptBase64: (data: unknown) => string;
  decryptBase64: (data: unknown) => string;
  encryptHex: (data: unknown) => string;
  decryptHex: (data: unknown) => string;
};

/**
 * `java` 桩用到的 node:crypto 面（R78）。
 *
 * 为什么不直接写 `typeof import('node:crypto')`：上游写法的 `privateDecrypt(priv, buf, { padding })`
 * 是三参形态（@types/node 只给两参，padding 要并进 key 对象），直接引用官方类型会把一个
 * **运行时完全正确**的调用变成编译错误。这里按「实际被调用的五个参数位」描述，让类型说实话。
 */
export type WorkerCryptoFace = {
  createHash: (algorithm: string) => { update: (data: unknown, encoding?: string) => { digest: (encoding?: string) => string } };
  createHmac: (algorithm: string, key: Buffer) => { update: (data: unknown, encoding?: string) => { digest: (encoding?: string) => string } };
  createSign: (algorithm: string) => { update: (data: Buffer) => unknown; sign: (key: Buffer | KeyObject) => Buffer };
  verify: (algorithm: string, data: Buffer, key: Buffer | KeyObject, signature: Buffer) => boolean;
  createPrivateKey: (opts: unknown) => KeyObject;
  createPublicKey: (opts: unknown) => KeyObject;
  privateDecrypt: (key: KeyObject, buf: Buffer, opts?: { padding?: number }) => Uint8Array;
  publicDecrypt: (key: KeyObject, buf: Buffer, opts?: { padding?: number }) => Uint8Array;
  privateEncrypt: (key: KeyObject, buf: Buffer, opts?: { padding?: number }) => Uint8Array;
  publicEncrypt: (key: KeyObject, buf: Buffer, opts?: { padding?: number }) => Uint8Array;
};

/**
 * `java.getSource()` / `java.getTag()` 读的那份源对象视图（R78）。
 * 模板里 `full` 在 `runEval` 后段才初始化，所以注入的是**惰性读取** `getFull`，
 * 与迁移前 `() => full.source` 的求值时机逐字相同。
 */
export type JavaSourceView = {
  source?: {
    getBookSourceName?: () => unknown;
    bookSourceName?: unknown;
  } | null;
};

/**
 * `java` 桩的方法面（R78）。
 *
 * 这里是**过渡期**的宽松索引类型：`java` 的成员集合是 Legado `JsExtensions` 的超集，
 * 源脚本还会 `java.任意名()`（Proxy 兜底 `() => ''`）。逐条固化留给 D8 契约锁
 *（`worker-stub-contract`），本轮只要求「迁移前后 `Object.keys(java)` 逐字相同」。
 */
export type JavaStub = Record<PropertyKey, unknown>;

/**
 * `createWorkerJavaStub` 的注入面（R78）——11 个顶层依赖 + 5 个每次求值的局部状态。
 *
 * 两条不变量写在类型上：
 * · `ruleState` / `localVars` / `bindings` / `getFull` 由装配行**逐次注入**（每次求值一份）；
 * · `hostProxy` 必填 —— part 里禁止裸 `new Proxy`（`util` 那一层也不例外）。
 */
export type JavaStubDeps = {
  rpc: RpcFn;
  rpcNoWait: RpcFn;
  httpRpcSpec: (
    raw: unknown,
    fallback?: { method?: string; headers?: unknown; body?: unknown; noRedirect?: boolean },
  ) => unknown;
  strResponse: (body?: unknown, headers?: unknown, code?: unknown, req?: unknown, cost?: unknown) => unknown;
  symCrypto: (transformation: unknown, key: unknown, iv?: unknown) => SymCryptoFace;
  symIv: (iv: unknown) => unknown;
  b64Bytes: (v: unknown) => Uint8Array;
  digestAlgoName: (algorithm: unknown) => string;
  toKeyBytes: (v: unknown) => Buffer;
  signCharset: (cs: unknown) => string;
  readSignKey: (v: unknown, priv: boolean) => unknown;
  wrapPkcs1Private: (der: Buffer) => Buffer;
  wrapPkcs1Public: (der: Buffer) => Buffer;
  timeFmt: (t: number, fmt: string) => string;
  redact: (s: string) => string;
  /** `__JSOUP_NS` 的列表构造入口（worker 侧重建「带 jsoup 方法的活列表」） */
  jsoup: { list: (list: unknown, el?: unknown, html?: string) => unknown };
  /** 与宿主 `attachJsonMapMethods` 同一份注入源码 */
  attachJsonMap: (v: unknown) => unknown;
  /** #657 纯 `$.a.b` 取值在 worker 内算 */
  jsonPathGetLocal: (val: unknown, rule: string) => unknown;
  crypto: WorkerCryptoFace;
  /** 模块加载期捕获的原生 `Proxy`（防源脚本污染求值全局） */
  hostProxy: typeof Proxy;
  ruleState: { content: string };
  localVars: Map<string, string>;
  bindings: Record<string, unknown>;
  getFull: () => JavaSourceView;
  diagSrc: string;
  diagSeen: Record<string, number>;
  javaProbe: Record<string, number>;
};

/* ============================ R79（S3）：`runEval` 主干 ============================ */

/** 工厂的通用形态：收 deps、返回一个面（S3 用它把 4 个桩工厂当依赖传进来） */
export type StubFactory<D, R> = (deps: D) => R;

/** 对称加密工厂（`__yueduSymCrypto`，R70 已迁进 `legacy-helpers.ts`） */
export type SymCryptoFactory = (transformation: unknown, key: unknown, iv?: unknown) => SymCryptoFace;

/** `httpRpcSpec`（模板顶层：AnalyzeUrl 语义 → 统一 http 出口） */
export type HttpRpcSpecFn = (
  raw: unknown,
  fallback?: { method?: string; headers?: unknown; body?: unknown; noRedirect?: boolean },
) => unknown;

/** `strResponse`（模板顶层：构造 `StrResponse` 同形状对象） */
export type StrResponseFn = (body?: unknown, headers?: unknown, code?: unknown, req?: unknown, cost?: unknown) => unknown;

/** vm realm 的门面（`__yueduVmRealm()` 的返回；非 vm 模式为 `null`） */
export type VmRealmFace = {
  global: Record<PropertyKey, unknown>;
  reset: () => void;
  compile: (src: string) => unknown;
  adopt?: (keys: string[]) => void;
};

/** 编译一次的 runner（`__yueduRunner(realm)`；vm 模式经 `runInContext`） */
export type SandboxRunnerFn = (this: unknown, scope: unknown, code: string, pre: string, post: string) => unknown;

/** 求值耗时观测态（`__yueduWTOn()` 返回；关闭时为 `null`） */
export type WtState = Record<string, unknown>;

/** 一条求值作业（`worker-pool` 下发的消息；字段名与宿主侧一一对应，改这里要同步 host） */
export type WorkerEvalMsg = {
  id?: number | string;
  code: string;
  bindings?: Record<string, unknown>;
  hoistFns?: unknown[];
  hoistVars?: unknown[];
  lib?: string;
  libFns?: unknown[];
  libVars?: unknown[];
  libGlobalNames?: boolean;
  vm?: boolean;
  chain?: boolean;
  sourceLabel?: string;
};

/** `runEval` 的返回形状（与 `handle` 的发包字段一一对应） */
export type RunEvalResult = { ok: boolean; value?: unknown; error?: string };

/**
 * `createWorkerRunEval` 的注入面（R79）—— 48 个模板顶层常量，**全部按引用传入**。
 *
 * 设计纪律：这些名字在模板里都是「模块级常量函数/对象」，注入不复制状态；
 * 每次求值一份的 `localVars` / `ruleState` / `bindings` **不在这里** —— 它们在 `runEval` 内部新建。
 */
export type RunEvalDeps = {
  rpc: RpcFn;
  rpcNoWait: RpcFn;
  httpRpcSpec: HttpRpcSpecFn;
  strResponse: StrResponseFn;
  timeFmt: (ms: number, pattern: string) => string;
  cacheNum: (v: unknown, truncate?: boolean) => number | null;
  symIv: (iv: unknown) => unknown;
  b64Bytes: (s: unknown) => Uint8Array;
  digestAlgoName: (algorithm: unknown) => string;
  toKeyBytes: (v: unknown) => Buffer;
  signCharset: (cs: unknown) => string;
  readSignKey: (v: unknown, priv: boolean) => unknown;
  wrapPkcs1Private: (der: Buffer) => Buffer;
  wrapPkcs1Public: (der: Buffer) => Buffer;
  nodeCrypto: WorkerCryptoFace;
  __yueduHostProxy: typeof Proxy;
  __yueduRedact: (s: string) => string;
  __yueduSymCrypto: SymCryptoFactory;
  __JSOUP_NS: Record<string, unknown>;
  __ORG_NS: unknown;
  __COM_NS: unknown;
  __NET_NS: unknown;
  __JAVAX_NS: unknown;
  __PACKAGES_NS: unknown;
  __yueduJavaImporterCtor: unknown;
  __yueduImportPackage: (...a: unknown[]) => unknown;
  __yueduAttachJsonMap: (v: unknown) => unknown;
  __yueduJsonPathGetLocal: (val: unknown, rule: string) => unknown;
  __yueduPrepareBindings: (b: unknown) => Record<string, unknown>;
  __yueduDocument: (nid: unknown, desc: unknown) => Record<string, unknown>;
  __yueduWebGlobals: () => Record<string, unknown>;
  __yueduNatives: (names: unknown, target?: unknown) => Record<string, unknown>;
  __yueduVmRealm: () => VmRealmFace | null;
  __yueduLibScopeFor: (
    lib: unknown,
    names: unknown,
    natives: unknown,
    realm: VmRealmFace | null,
    globalNames?: unknown,
  ) => Record<string, unknown>;
  __yueduEnvFlag: (name: string, offValue: string) => boolean;
  __yueduIdentsOf: (s: string) => Record<string, boolean>;
  __yueduHoist: (names: unknown, natives: unknown, post?: boolean) => string;
  __yueduRunner: (realm: VmRealmFace | null) => SandboxRunnerFn | null;
  __yueduSendable: (v: unknown) => unknown;
  __yueduExplainJsError: (msg: string, code: string, stack: string) => string;
  __yueduErrMsg: (e: unknown) => string;
  __yueduWTOn: () => WtState | null;
  __yueduWTMark: (w: WtState | null, name: string) => void;
  __yueduWTDone: (w: WtState | null) => void;
  thisScope: ThisScope;
  createWorkerCookieStub: StubFactory<CookieStubDeps, CookieStub>;
  createWorkerCacheStub: StubFactory<CacheStubDeps, CacheStub>;
  createWorkerJavaStub: StubFactory<JavaStubDeps, JavaStub>;
};

