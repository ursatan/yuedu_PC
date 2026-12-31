/**
 * R79（D-13 第二档 S3）：`runEval` 主干（模板里**最后一块**面）。
 *
 * ## 为什么这里原本记成 1,091 行、实际只有 432 行
 * R71 设计里的 1,091 行是「`runEval` 起止之间」的全部内容 —— 其中 657 行是当时还嵌在
 * 函数体里的 `java` / `cookie` / `cache` 三个桩。S1/S2（R72/R76/R77/R78）把这三个桩
 * 搬成工厂之后，S3 真正要搬的就只剩**主干**：realm 生命周期、`with(g)` 作用域、复位。
 *
 * ## 搬的时候守什么
 * ① **函数体逐字保留**：本文件的主体是从模板里机械搬出来的（含全部注释），只加了类型注解
 *    与依赖别名；`require('node:crypto')` 换成注入的 `nodeCrypto`（同一对象）。
 * ② **依赖一律按引用注入**：模板顶层的函数/命名空间/工厂都是常量对象，注入不复制状态；
 *    每次求值一份的 `localVars` / `ruleState` / `bindings` 仍**在本函数内新建**（不变量①）。
 * ③ **时序不变**：装配（四个桩）→ natives 快照 → realm 建/取 → 注入绑定 → runner →
 *    try/catch → finally 复位。任何一步提前/延后都会改变 reset 语义（见 `#624` 的复位链）。
 *
 * ## 判据
 * `vm-isolate-624`（vm 开/关两态 + 跨求值复位）、`chain-scope-worker-611` / `chain-scope-611`
 * （chain 开/关）、`worker-pool`（vm×chain 组合）、`sandbox` / `sandbox-redact` /
 * `sandbox-c5-*` 全绿是这条搬迁的前提；任何一条红都先回滚本文件。
 */
import type {
  CacheStub,
  CacheStubDeps,
  CookieStub,
  CookieStubDeps,
  HttpRpcSpecFn,
  JavaStub,
  JavaStubDeps,
  JavaSourceView,
  RpcFn,
  RunEvalDeps,
  RunEvalResult,
  SandboxRunnerFn,
  StrResponseFn,
  StubFactory,
  SymCryptoFactory,
  ThisScope,
  VmRealmFace,
  WorkerCryptoFace,
  WorkerEvalMsg,
  WtState,
} from './worker-types';

/** 由模板提供（函数声明提升 ⇒ 装配行写在哪里都能调用） */
function createWorkerRunEval(deps: RunEvalDeps): (msg: WorkerEvalMsg, retried?: boolean) => Promise<RunEvalResult> {
  // —— 注入面（全部是按引用传入的模板常量，工厂内不做任何拷贝/缓存）——
  const rpc = deps.rpc as RpcFn;
  const rpcNoWait = deps.rpcNoWait as RpcFn;
  const httpRpcSpec = deps.httpRpcSpec as HttpRpcSpecFn;
  const strResponse = deps.strResponse as StrResponseFn;
  const timeFmt = deps.timeFmt as (ms: number, pattern: string) => string;
  const cacheNum = deps.cacheNum as (v: unknown, truncate?: boolean) => number | null;
  const symIv = deps.symIv as (iv: unknown) => unknown;
  const b64Bytes = deps.b64Bytes as (s: unknown) => Uint8Array;
  const digestAlgoName = deps.digestAlgoName as (algorithm: unknown) => string;
  const toKeyBytes = deps.toKeyBytes as (v: unknown) => Buffer;
  const signCharset = deps.signCharset as (cs: unknown) => string;
  const readSignKey = deps.readSignKey as (v: unknown, priv: boolean) => unknown;
  const wrapPkcs1Private = deps.wrapPkcs1Private as (der: Buffer) => Buffer;
  const wrapPkcs1Public = deps.wrapPkcs1Public as (der: Buffer) => Buffer;
  const nodeCrypto = deps.nodeCrypto as WorkerCryptoFace;
  const __yueduHostProxy = deps.__yueduHostProxy as typeof Proxy;
  const __yueduRedact = deps.__yueduRedact as (s: string) => string;
  const __yueduSymCrypto = deps.__yueduSymCrypto as SymCryptoFactory;
  const __JSOUP_NS = deps.__JSOUP_NS as JavaStubDeps['jsoup'];
  const __ORG_NS = deps.__ORG_NS as unknown;
  const __COM_NS = deps.__COM_NS as unknown;
  const __NET_NS = deps.__NET_NS as unknown;
  const __JAVAX_NS = deps.__JAVAX_NS as unknown;
  const __PACKAGES_NS = deps.__PACKAGES_NS as unknown;
  const __yueduJavaImporterCtor = deps.__yueduJavaImporterCtor as unknown;
  const __yueduImportPackage = deps.__yueduImportPackage as (...a: unknown[]) => unknown;
  const __yueduAttachJsonMap = deps.__yueduAttachJsonMap as (v: unknown) => unknown;
  const __yueduJsonPathGetLocal = deps.__yueduJsonPathGetLocal as (val: unknown, rule: string) => unknown;
  const __yueduPrepareBindings = deps.__yueduPrepareBindings as (b: unknown) => Record<string, unknown>;
  const __yueduDocument = deps.__yueduDocument as (nid: unknown, desc: unknown) => Record<string, unknown>;
  const __yueduWebGlobals = deps.__yueduWebGlobals as () => Record<string, unknown>;
  const __yueduNatives = deps.__yueduNatives as (names: unknown, target?: unknown) => Record<string, unknown>;
  const __yueduVmRealm = deps.__yueduVmRealm as () => VmRealmFace | null;
  const __yueduLibScopeFor = deps.__yueduLibScopeFor as (lib: unknown, names: unknown, natives: unknown, realm: VmRealmFace | null, globalNames?: unknown) => Record<string, unknown>;
  const __yueduEnvFlag = deps.__yueduEnvFlag as (name: string, offValue: string) => boolean;
  const __yueduIdentsOf = deps.__yueduIdentsOf as (s: string) => Record<string, boolean>;
  const __yueduHoist = deps.__yueduHoist as (names: unknown, natives: unknown, post?: boolean) => string;
  const __yueduRunner = deps.__yueduRunner as (realm: VmRealmFace | null) => SandboxRunnerFn | null;
  const __yueduSendable = deps.__yueduSendable as (v: unknown) => unknown;
  const __yueduExplainJsError = deps.__yueduExplainJsError as (msg: string, code: string, stack: string) => string;
  const __yueduErrMsg = deps.__yueduErrMsg as (e: unknown) => string;
  const __yueduWTOn = deps.__yueduWTOn as () => WtState | null;
  const __yueduWTMark = deps.__yueduWTMark as (w: WtState | null, name: string) => void;
  const __yueduWTDone = deps.__yueduWTDone as (w: WtState | null) => void;
  const thisScope = deps.thisScope as ThisScope;
  const createWorkerCookieStub = deps.createWorkerCookieStub as StubFactory<CookieStubDeps, CookieStub>;
  const createWorkerCacheStub = deps.createWorkerCacheStub as StubFactory<CacheStubDeps, CacheStub>;
  const createWorkerJavaStub = deps.createWorkerJavaStub as StubFactory<JavaStubDeps, JavaStub>;

  async function runEval(msg: WorkerEvalMsg, retried?: boolean): Promise<RunEvalResult> {
  const { code, bindings = {}, hoistFns = [], hoistVars = [] } = msg;
  var __wt = __yueduWTOn() ? { t0: performance.now(), last: performance.now(), seg: {} } : null;
  /**
   * #624 / #611 step3：**求值 realm 与作用域模式**（宿主按开关下发，见 JsSandboxPool.eval）。
   *  · realm：vm context（process/require/Buffer 对脚本不可见）/ worker 全局（旧行为）；
   *  · chain：jsLib 进独立作用域（上游 ScriptBindings.chainTo）/ 拼进 code（旧行为）。
   * 两种开关独立 ⇒ 四种组合，出问题可按开关二分归因。
   */
  var realm = msg.vm === true ? __yueduVmRealm() : null;
  var realmGlobal: Record<PropertyKey, unknown> = realm ? realm.global : (globalThis as unknown as Record<PropertyKey, unknown>);
  var useChain = msg.chain === true && typeof msg.lib === 'string' && msg.lib.length > 0;
  // 规则桥预置内容（见 core selector/types.ts 的 RULE_CONTENT_KEY 注释）：
  // 上游 java.getElements() 无 mContent 读 AnalyzeRule 实例当前 content；
  // 宿主把当前 content 挂在 __yueduRuleContent 里随 bindings 送来 —— 在这里弹出，
  // 既是 ruleState.content 的初始值，也避免它泄漏成脚本可见的全局。
  var __ruleContentPreset = typeof bindings.__yueduRuleContent === 'string' ? bindings.__yueduRuleContent : '';
  // 内置名清单由宿主下发（与宿主 BUILTIN_GLOBAL_NAMES 单一来源，防两处漂移）；
  // 快照取自**求值 realm** 的全局（vm 模式下内置是 context 自己那份，与脚本同世界）。
  var natives = __yueduNatives(bindings.__yueduNativeNames, realmGlobal);
  __yueduWTMark(__wt, 'natives');
  if (bindings.__yueduNativeNames !== undefined) delete bindings.__yueduNativeNames;
  if (bindings.__yueduRuleContent !== undefined) delete bindings.__yueduRuleContent;
  // 每次调用独立的变量内存（put 后同脚本内 get 可见）
  // ⚠️ cache / cookie **不在这里**：两者都必须跨调用及跨请求存活（详见下面两个代理的注释），
  //    一律经 RPC 回宿主（cookie 曾经是本地 Map ⇒ setCookie 静默 no-op，见类CA）。
  const localVars = new Map<string, string>();
  /**
   * 'java.setContent(html)' 的**本次求值内状态**（规则桥缺省内容）。
   *
   * 与 L1 的 'AnalyzeRule.mContent' 同语义：只在这一次 eval 内有效、不跨请求。
   * 源里的典型写法是
   *   'java.setContent(cache.get('x')); java.getElements('$.data[*]')'
   * —— 第二步不带 mContent，必须能读到第一步设的内容（否则目录恒 0 章，见 #108）。
   */
  const ruleState = { content: __ruleContentPreset };
  // C-5 worker 观测：源身份优先取宿主下发的 sourceLabel（R26 §4：与 L1 的 sourceId 逐字一致），
  // 缺失时回退字段快照；去重/限流仍回宿主同一个单例。
  var __yueduF = (bindings && bindings.__yueduSourceFields) as Record<string, unknown> | undefined;
  var __yueduDiagSrc = msg.sourceLabel ? String(msg.sourceLabel) : (__yueduF ? String(__yueduF.bookSourceName || '(无名)') + '(' + String(__yueduF.bookSourceUrl || __yueduF.key || '') + ')' : '');
  var __yueduDiagSeen = Object.create(null);
  var __YUEDU_JAVA_PROBE = { then: 1, toJSON: 1, inspect: 1, constructor: 1, prototype: 1, valueOf: 1, toString: 1, length: 1, name: 1, call: 1, apply: 1, bind: 1, nodeType: 1, hasOwnProperty: 1, asymmetricMatch: 1, $$typeof: 1 };
  // ⚠️ 用模块加载期捕获的 __yueduHostProxy 而不是裸 Proxy：java 桩是宿主基础设施，
  // 不能因为上一条求值污染了求值全局的 Proxy（var Proxy = "1,2,3"）就构造失败
  // （失败 = 整个 worker 报废，测试 780 在 YUEDU_JS_VM=0 下当场抓获）。
  // R78（D-13 第二档 S2）：java 桩已迁进 sandbox/worker-parts/stubs-java.ts（真 TS，612 行）。
  // 11 个顶层依赖 + 5 个每次求值局部全部显式注入；ruleState/localVars/bindings 逐次一份，
  // getFull 惰性读后面才初始化的 full（与迁移前 () => full.source 的求值时机一致）。
  // util 那一层也用 hostProxy —— part 里禁止裸 new Proxy（源脚本 var Proxy = "1,2,3" 会污染全局）。
  const java = createWorkerJavaStub({
    rpc, rpcNoWait, httpRpcSpec, strResponse,
    symCrypto: __yueduSymCrypto, symIv, b64Bytes, digestAlgoName, toKeyBytes, signCharset, readSignKey,
    wrapPkcs1Private, wrapPkcs1Public, timeFmt, redact: __yueduRedact,
    jsoup: __JSOUP_NS, attachJsonMap: __yueduAttachJsonMap, jsonPathGetLocal: __yueduJsonPathGetLocal,
    crypto: nodeCrypto,
    hostProxy: __yueduHostProxy,
    ruleState, localVars, bindings, getFull: () => full as JavaSourceView,
    diagSrc: __yueduDiagSrc, diagSeen: __yueduDiagSeen, javaProbe: __YUEDU_JAVA_PROBE,
  });
  // R76（D-13 第二档 S1.2）：cookie 桩已迁进 sandbox/worker-parts/stubs-cookie.ts（真 TS），
  // 依赖只有 rpc（全部读写都回宿主源级 CookieStore）；下面这行装配就是它唯一的调用点。
  const cookie = createWorkerCookieStub({ rpc });
  // R77（D-13 第二档 S1.3）：cache 桩已迁进 sandbox/worker-parts/stubs-cache.ts（真 TS），
  // 依赖 rpc + cacheNum（后者 R70 已迁进 legacy-helpers.ts）；下面这行装配是它唯一的调用点。
  const cache = createWorkerCacheStub({ rpc, cacheNum });
  /**
   * org.jsoup 桥（worker 侧，**唯一实现在此**；L1 同款见 selector/js.ts 的 makeOrgStub）。
   *
   * ★ 必须**同时**挂到裸全局 org 与 Packages.org —— 源脚本两种写法都有
   *   （org.jsoup.Jsoup.parse 与 Packages.org.jsoup.Jsoup.parse）。此前 Packages 只挂了
   *   java/android ⇒ 后者落 nest() 空桩 ⇒ doc 的 select/selectFirst 全缺
   *   （爱丽丝书屋 doc.selectFirst is not a function ⇒ 目录 0 章）。
   *
   * ⚠️ 本段位于 String.raw 模板内：注释里禁反引号与美元花括号（已踩四次）。
   */
  /** #523 window 的取值目标（= 本 worker 的全局对象，见下方 full.window 注释） */
  const full: Record<string, unknown> = {
    // this.M / this.get / this.put / this.setHeaders / this.encode / this.getHeaderMap
    // ——与 L1 的 makeThisScope 逐项一致（此前后者定义了却没接上，导致 worker 里 this.* 全缺）
    ...thisScope,
    // 本次作业的原生全局快照（shim 里读 globalThis.__yueduNativeGlobals 回落用）
    __yueduNativeGlobals: natives,
    java,
    cookie,
    cache,
    source: undefined,
    book: undefined,
    result: undefined,
    baseUrl: undefined,
    chapter: undefined,
    title: undefined,
    src: undefined,
    nextChapterUrl: undefined,
    rssArticle: undefined,
    fromBookInfo: false,
    page: undefined,
    key: undefined,
    org: __ORG_NS,
    com: __COM_NS,
    net: __NET_NS,
    javax: __JAVAX_NS,
    Packages: __PACKAGES_NS,
    // #526 硬桥：JavaImporter / 全局 importPackage 在 worker 内可用（见上方 ctor 注释）
    JavaImporter: __yueduJavaImporterCtor,
    importPackage: __yueduImportPackage,
    importClass: __yueduImportPackage,
    ...__yueduPrepareBindings(bindings),
  };
  /**
   * ★ source 兜底（与宿主 L1 selector/js.ts 同一条，两边别漂移）：
   * __yueduPrepareBindings 只有在宿主下发 __yueduSourceFields 时才重建 source；
   * 没下发（或调用方显式传 source 为 undefined，后展开后胜）⇒ 脚本里
   * source.getLoginInfoMap() 直接 TypeError（全量基线 2026-10-24：65 个源挂在
   * Cannot read properties of undefined (reading getLoginInfoMap)）。
   * ⇒ 无源时挂一个「方法齐全、无登录态」的桩：可以读不到登录信息，但不能没有 source。
   * ⚠️ 本段位于模板字符串内：注释里禁反引号与美元花括号（已踩四次）。
   */
  if (full.source == null) {
    full.source = Object.assign({
      getKey: function () { return ''; },
      get: function () { return ''; },
      put: function (_k: unknown, v: unknown) { return v; },
      set: function () { return undefined; },
      getVariable: function () { return ''; },
      setVariable: function () { return undefined; },
      getLoginInfoMap: function () { return __yueduAttachJsonMap({}); },
      getHeaderMap: function () { return {}; },
      getComment: function () { return ''; },
      putLoginHeader: function () { return undefined; },
    });
  }
  /**
   * #523 window = **求值 realm 的全局对象本身**（与宿主 L1 同语义：浏览器里 window 就是
   * globalThis，window.Array / window.java / window.document 都取得到）。此前 worker 里没有
   * window ⇒ 引用它的脚本在本应走 worker 的路径上直接 ReferenceError（宿主那份守卫只管
   * document，window 无人管）。赋值也一致：window.x = 1 落在 realm 全局（求值结束复位）。
   * #624：vm 模式下 realm 全局是 **context 全局**（不是 worker 全局）—— 否则脚本通过
   * window 就摸到了 worker 世界，隔离出现后门。
   */
  full.window = realmGlobal;
  /**
   * #624 vm 模式：注入「无害 Web/Node 面」（URL/fetch/计时器…）。
   * Buffer / process / require / module / global **不注入** —— 那是本任务要关死的面
   * （worker 线程里 require 是 Node 注入的，书源脚本实测能 require('os') ⇒ RCE）。
   * 判据与逐项理由见 __yueduWebGlobals 的注释。
   */
  if (realm) Object.assign(full, __yueduWebGlobals());
  // ★ Rhino 全局作用域仿真：绑定挂 realm 全局再 eval（this=全局含全部绑定；jsLib
  //   函数/隐式全局一致）。vm 模式靠「删掉 context 全局全部自有键」复位（contextified
  //   对象的 ownKeys 只含注入键，内置不在其列）；非 vm 模式沿用快照/恢复。
  const g = realmGlobal;
  const before = new Set(Reflect.ownKeys(g));
  const saved = new Map<string, unknown>();
  for (const k of Object.keys(full)) { saved.set(k, g[k]); g[k] = full[k]; }
  /**
   * #523 document 的**惰性** getter（对齐 L1：只有脚本真读 document 才解析内容）。
   *
   * 内容取 __ruleContentPreset —— 宿主随 __yueduRuleContent 下发的 String(this.content)，
   * 与 L1 AnalyzeRule.documentOf(running) 解析的**是同一份字符串**（那边解析的就是 running），
   * 且**零额外 parse**（脚本不读 document 就不 parse，与挂账 #92 的「惰性」不变量一致）。
   * ⚠️ 取不到内容（元素 / JSON 内容的脚本、或内容为空）⇒ **不定义** document：
   *    宁可 ReferenceError（显式失败）也不给假文档（假文档会把 nonce 算错 = 静默错值）。
   *    路由守卫（js.ts）已按「内容须是字符串」把这类脚本留 L1。
   * ⚠️ 本注释位于模板串内：禁反引号与美元花括号。
   */
  if (__ruleContentPreset) {
    var __docCache: Record<string, unknown> | null = null;
    Object.defineProperty(g, 'document', {
      configurable: true,
      enumerable: false,
      get: function () {
        if (__docCache) return __docCache;
        var __rootNid = rpc('dom', { op: 'parse', html: __ruleContentPreset });
        var __rootDesc = rpc('dom', { op: 'desc', nid: __rootNid }) || null;
        __docCache = __yueduDocument(__rootNid, __rootDesc);
        return __docCache;
      },
    });
  }
  // 求值源码（catch 里靠它给出「出错行 + 片段」，所以提到 try 外）
  let prepared = '';
  try {
    /**
     * #611 step3 **jsLib 独立作用域**（对齐 L1 libScopeFactory + 上游 ScriptBindings.chainTo）。
     *
     *  · libScope = factory.call(realmGlobal) —— lib 顶层照常跑（含 this.java 赋值），
     *    声明收进它自己的作用域对象（**不再污染 realm 全局**）；
     *  · 求值层 scope = Object.create(libScope) + 绑定 ⇒ 写落本层、读走原型链；
     *  · libScope 的每个函数**重绑**到求值层 —— 上游 Rhino 顶层函数的 this 就是作用域对象，
     *    V8 裸调用的 this 恒是全局（chain 下拿不到本层）⇒ 不重绑就会复现 #601。
     */
    var scopeObj = null as unknown as Record<string, unknown>;
    var libScope = null as unknown as Record<string, unknown>;
    if (useChain) {
      __yueduWTMark(__wt, 'pre');
      /**
       * ⚠️ collect 名单必须是 **libFns ∪ libVars**（与 L1 的 names 构造逐字对齐）：
       * 源库大量把基址/开关写成 var HJ_B='https://…'（黄金屋实测），只收函数声明
       * 会让规则里的 HJ_B 报 is not defined（#563 锁当场抓获）。
       */
      var libNames = (msg.libFns || []).concat(Array.isArray(msg.libVars) ? msg.libVars : []);
      /**
       * #628 **jsLib 作用域按 (libText, realm) 复用**（对齐上游 SharedJsScope.scopeMap）。
       *
       * ← 上一轮这里写的是「不能缓存复用 libScope，#628 试过已回退」，那个结论**已被推翻**：
       *   当时的真因是 ① this 落在 realm 全局 ② lib 隐式全局也落在 realm 全局，两条都被
       *   realm.reset() 抹掉。现在分别用 factory.call(scope, scope) 与 realm.adopt() 解决，
       *   上游本来就是「长期复用、从不 reset」。省掉的就是「每章重跑 56KB lib」（主因）。
       *   详见 __yueduLibScopeFor 头注（本段在 WORKER_SRC 模板串内：禁反引号）。
       */
      libScope = __yueduLibScopeFor(msg.lib, libNames, natives, realm, msg.libGlobalNames);
      /**
       * #611 step3 双层作用域：本次求值的 bindings 放**自有属性层**，libScope 作原型。
       * lib 里的函数统一 bind 到 scopeObj —— 保证 this 落在「能看到本次绑定」的那层
       * （否则复现 #601：lib 函数经回调/间接调用时 this 丢了 ⇒ 读不到注入的 source/java）。
       *
       * ⚠️ **bind 结果必须写在 scopeObj 上，不能写回 libScope**（旧实现写回 libScope）：
       *  ① libScope 现在跨求值复用 ⇒ 写回会把**第一次求值的 scopeObj** 固化进去，
       *     后续换书仍在用上一本书的 source/java 桩（真实串味 bug）；
       *  ② 写回也会被上游那层 preventExtensions 语义拒绝。
       * 顺序：先铺 bind 后的 lib 函数，再 assign full ⇒ bindings 同名时仍以 full 为准（与旧实现同优先级）。
       */
      scopeObj = Object.create(libScope);
      /**
       * YUEDU_JS_LIBBIND=minimal：**只 bind 本次 code 里出现过的 lib 函数**（#628 归因/优化开关）。
       * 默认全 bind（203 个名字 ⇒ 每次求值几十次 Function.prototype.bind）；
       * minimal 下先扫一遍 code 的标识符，只对交集 bind —— 规则通常只用 lib 的一两个函数。
       * 正确性：需要 this 的只有「规则代码直接调用」的那些 lib 函数；lib 内部互调走闭包作用域，
       * 不经过 scope 属性 ⇒ 不在交集中也不受影响。
       */
      var minimal = __yueduEnvFlag('YUEDU_JS_LIBBIND', 'minimal');
      var codeIdents = minimal ? __yueduIdentsOf(String(code)) : null;
      for (var __lk of Object.keys(libScope)) {
        var __lv = libScope[__lk];
        if (typeof __lv !== 'function') continue;
        if (codeIdents && !codeIdents[__lk]) continue;
        try { scopeObj[__lk] = __lv.bind(scopeObj); } catch (e2) { /* 不可绑：保持原型上的原值 */ }
      }
      Object.assign(scopeObj, full);
      /**
       * 与 L1 同判据（详见 selector/js.ts 的同名注释）：源库自己定义 $ 时，库函数必须
       * 赢过 AnalyzeRule.bindings() 注入的「$ = 当前内容别名」，否则 qyyuapi 系
       * （拷贝漫画 / 热辣漫画）登录页「切换站源」按钮的 $(0) 抛 $ is not a function。
       * 只删本层自有属性 => 查找回落到 libScope（函数已在上面 bind 到 scopeObj）。
       * 本段在模板串内：禁反引号与美元花括号。
       */
      try { if (typeof libScope['$'] === 'function') delete scopeObj['$']; } catch (e6) { /* 只读：忽略 */ }
      /**
       * #636 第二层留痕（YUEDU_DEBUG_JSLIB=1）：**lib 到底有没有进到本次求值的作用域**。
       *
       * 为什么需要：宿主日志只能证明「拼出来的 lib 文本里有 Get」，证明不了 worker 侧
       * Get 是可达的 —— 而 libFns 名单、Object.keys(libScope)、LIBBIND=minimal 的
       * 标识符交集任何一处漏了，症状都是同一句 Get is not defined（看起来像源规则写错）。
       * 本段在模板串内：禁反引号与美元花括号。
       */
      if (__yueduEnvFlag('YUEDU_DEBUG_JSLIB', '1')) {
        console.log('[jslib:w] chain=' + useChain + ' libLen=' + String(msg.lib ? msg.lib.length : 0) +
          ' names=' + libNames.length + ' scopeKeys=' + Object.keys(libScope).length +
          ' scope.Get=' + (typeof libScope.Get) + ' scope.Reload=' + (typeof libScope.Reload) +
          ' scoped.Get=' + (typeof scopeObj.Get) + ' minimal=' + minimal);
        /**
         * #636 第二层：**求值前**看两个关键名是否已在「求值环境」里。
         *
         * 为什么单独打这两个：Get 是 lib 侧公共函数（本应在 scope 上），
         * user_Check 是源脚本里被调用的另一个函数（谁定义的当时并不清楚）。
         * 若 user_Check 在**执行之前**就已是 function，说明它是上一条脚本经
         * 「顶层声明回写全局」漏出来的 —— 那种函数的闭包不含 lib 作用域，
         * 里面再调 Get 就是 Get is not defined（本次真因）。
         */
        var __probeUserCheck = 'n/a';
        try {
          var __uc = ((useChain ? scopeObj : g) as Record<string, unknown>)['user_Check'];
          __probeUserCheck = typeof __uc === 'function' ? 'function:' + String(__uc).replace(/\s+/g, ' ').slice(0, 90) : typeof __uc;
        } catch (e3) { /* 取不到就算了 */ }
        console.log('[jslib:w] pre-user_Check=' + __probeUserCheck +
          ' global-user_Check=' + (typeof (globalThis as unknown as Record<string, unknown>).user_Check) +
          ' libGlobalFlag=' + String(msg.libGlobalNames) +
          ' g.Get=' + (typeof (globalThis as unknown as Record<string, unknown>).Get));
      }
      __yueduWTMark(__wt, 'lib');
      // 与 L1 同款兜底：工厂那一次若 source 缺失，用本次的（否则 with/原型链上读到 undefined 遮蔽真桩）
      // ⚠️ 必须写在 scopeObj（每求值层）而不是 libScope —— libScope 是复用的，写进去就永久串味。
      if (scopeObj['source'] == null) scopeObj['source'] = full['source'];
      __yueduWTMark(__wt, 'bind');
    }
    // 顶层声明提升（对齐 L1）：函数声明**置于 eval 源码内**（它们只在 eval 作用域里）、
    // var 在 eval 之后挂（sloppy 模式下 var 会泄漏到本函数作用域）。
    // ⚠️ code 由宿主做过 Rhino→V8 语法兼容与「var f = function」改写（见 createHybridJsEvaluator）。
    /**
     * #598 顶层 return：eval 是 Script 上下文不允许，包一层 IIFE 重试（与宿主 selector/js.ts 同判据）。
     * 只有首次真抛 Illegal return statement 才会走到这里（retried），正常脚本零额外开销。
     * 本段在模板串内：禁反引号与美元花括号。
     */
    prepared = __yueduHoist(hoistFns, natives) + (retried ? '(function(){' + String(code) + '\n})()' : String(code));
    // 同名 var 预置（与 L1 同逻辑，见 selector/js.ts 的注释）：脚本里写 var result = ... 时
    // V8 会把它提升成 fn 作用域本地变量 → 遮蔽注入的绑定 → 读到 undefined
    // （实测 ⚡📂书荒小说 正文 result.match(...) → Cannot read properties of undefined）。
    // #611 step3：chain 模式下 lib 的 var 名也要参与（lib 与 code 此时是两层作用域，
    // 但绑定只注入在求值层 ⇒ lib 侧同名 var 同样会被「提升成 undefined」遮蔽）。
    // ⚠️ 本注释不得出现反引号：WORKER_SRC 是模板字符串，反引号会截断它（已踩四次）。
    var __shadow: string[] = [];
    var __shadowNames: string[] = (hoistVars as string[]).concat(useChain && Array.isArray(msg.libVars) ? (msg.libVars as string[]) : []);
    for (var __si = 0; __si < __shadowNames.length; __si++) {
      var __sn = __shadowNames[__si] as string;
      if (Object.prototype.hasOwnProperty.call(full, __sn)) __shadow.push(__sn + '=globalThis[' + JSON.stringify(__sn) + ']');
    }
    var __pre = __shadow.length ? 'var ' + __shadow.join(',') + ';' : '';
    var __post = __yueduHoist(hoistVars, natives, true);
    /**
     * #624/#611 step3：runner 在求值 realm 里**只编译一次**（vm 模式经 runInContext），
     * 每次求值只 eval code 本身 —— 旧实现把 55KB lib 拼进 new Function 源码 ⇒ V8 编译缓存
     * 按整段源码做键、每章 code 都不同 ⇒ 100% miss（#509 在 L1 修掉的坑，worker 侧一并补上）。
     */
    var runner = __yueduRunner(realm);
    if (!runner) throw new Error('sandbox runner 编译失败（求值 realm 不可用）');
    var value;
    /**
     * #636 第二层：**远程库源走「全局作用域 Script」求值**（仅 vm 模式；YUEDU_JS_LIBSCRIPT_OFF=1 关）。
     *
     * 为什么还需要这一步（lib 已镜像到全局之后）：qyyuapi 系的 ruleSearch.js 顶层
     * var data,Headers,… 在函数式 runner（function 包一层 + 直接 eval）里落在**函数作用域**，
     * 而外链 de.js 自解密出来的函数（间接 eval / Function 构造）闭包只看见**全局**
     * ⇒ data is not defined（实测有栈；lib 镜像已解掉 Get，这是同一族问题的第二层）。
     *
     * 上游语义：Rhino 的脚本（含嵌套 eval）顶层 var 都落在**共享 scope** ⇒ 跨脚本可见。
     * V8 里唯一能等价做到的是把求值放在 **Script 上下文**（顶层 var ⇒ 全局属性）——
     * 函数式 runner 无论怎么包都做不到（var 永远落函数作用域）。
     *
     * 代价与边界：
     *  · __yueduP 这个临时键**不进 adopt 名单** ⇒ 每次 realm.reset() 都会删掉；
     *    本段**不得声明 Script 顶层 var/function**（那会在全局上留下删不掉的绑定，
     *    实测 var __yueduRet 之后整个 worker 的求值全变 undefined），结果只走对象属性；
     *  · 只对「jsLib 是远程 URL 表」的源开（msg.libGlobalNames，同 lib 镜像的判据），
     *    内联 jsLib 的普通源继续走函数式 runner（#611 隔离锁不变）。
     */
    if (useChain && msg.libGlobalNames === true && realm && realm.global && !__yueduEnvFlag('YUEDU_JS_LIBSCRIPT_OFF', '1')) {
      /**
       * #785 不能再用 with(scopeObj)：scopeObj 的原型链连到 realm 全局，脚本顶层
       * var（ruleExplore 的 var data）先 hoist 到全局，随后 with 里的 data=[] 会按
       * OrdinarySet 在 scopeObj 上建自有属性（实测 global=undefined / scope=[]），
       * 而 de.js 间接 eval 出来的 Data()/push() 闭包只读全局 => undefined.push。
       * Rhino 的语义是「共享 scope 就是全局」：把求值层自有键临时注入 realm 全局，
       * 以 Script 顶层 eval 执行，结束后按快照还原（__yueduP 不进 adopt，reset 兜底删）。
       * 注意：本段在模板串内，禁反引号与美元花括号；也不得在 Script 顶层声明 var/function。
       */
      var __saved: Array<[string, boolean, unknown]> = [];
      var __inject = function (src: unknown) {
        var __rm = realm as VmRealmFace;
        var __src = (src || {}) as Record<string, unknown>;
        var ks = Object.keys(__src);
        for (var i = 0; i < ks.length; i++) {
          var k = ks[i] as string;
          __saved.push([k, Object.prototype.hasOwnProperty.call(__rm.global, k), __rm.global[k]]);
          try { __rm.global[k] = __src[k]; } catch (e3) { /* 只读内置：跳过 */ }
        }
      };
      __inject(libScope as Record<string, unknown>);
      __inject(scopeObj);
      try {
        realm.global.__yueduP = { code: prepared, pre: __pre, post: __post };
        realm.compile(
          'if (__yueduP.pre) eval(__yueduP.pre);' +
            '__yueduP.out = eval(__yueduP.code);' +
            'if (__yueduP.post) eval(__yueduP.post);',
        );
        value = (realm.global.__yueduP as Record<string, unknown>)['out'];
      } finally {
        try { delete realm.global.__yueduP; } catch (e4) {}
        for (var __ri = __saved.length - 1; __ri >= 0; __ri--) {
          var __it = __saved[__ri] as [string, boolean, unknown];
          try {
            if (__it[1]) realm.global[__it[0]] = __it[2];
            else delete realm.global[__it[0]];
          } catch (e5) {}
        }
      }
    } else {
      value = await runner.call(useChain ? scopeObj : g, useChain ? scopeObj : g, prepared, __pre, __post);
    }
    __yueduWTMark(__wt, 'run');
    let payload;
    try {
      payload = __yueduSendable(value);
      return { ok: true, value: payload };
    } catch (e) {
      // 兜底：结果仍不可克隆（极少数嵌套函数对象）→ 退化成字符串，绝不让规则因克隆失败而打挂
      return { ok: true, value: value == null ? '' : String(value) };
    }
  } catch (e) {
    /**
     * #636 第二层留痕（YUEDU_DEBUG_JSLIB=1）：**原始错误 + 栈**。
     *
     * 为什么需要：返回给宿主的只有 __yueduExplainJsError 加工过的**一行字符串**，
     * 栈和真实出错位置都丢了 —— 于是「Get is not defined」到底发生在第几层 eval、
     * 是哪个文件的第几行，全靠猜（#636 第二轮就卡在这里）。
     * 本段在模板串内：禁反引号与美元花括号。
     */
    if (__yueduEnvFlag('YUEDU_DEBUG_JSLIB', '1')) {
      console.log('[jslib:err] msg=' + String(__yueduErrMsg(e)).slice(0, 300) +
        ' || stack=' + String((e as { stack?: unknown }).stack || '').replace(/\n/g, ' <- ').slice(0, 600));
    }
    // #598：顶层 return 在 eval 里非法 ⇒ 包 IIFE 重试一次（见 prepared 处注释）
    var __em = (e as { message?: unknown }).message;
    if (!retried && /Illegal return statement/.test(String(e && __em ? __em : e))) {
      return runEval(msg, true);
    }
    // #624：vm 上下文抛出的错在 worker 侧 instanceof Error 为 **false**（跨上下文原型）
    // ⇒ 统一鸭子取值（有 message 就用 message），否则错误链全退化成 String(e)。
    return { ok: false, error: __yueduExplainJsError(__yueduErrMsg(e), prepared, (e as { stack?: string }).stack || '') };
  } finally {
    if (realm) {
      // vm：按「初始内置键 + 值快照」复位 —— 删掉本次注入与脚本隐式全局，
      // 还原被脚本覆盖的内置值（内置是 context 内部属性，外部 delete 不到，必须在
      // context 内做；见 __yueduVmRealm 的坑②）。
      realm.reset();
    } else {
      for (const k of Reflect.ownKeys(g)) if (!before.has(k)) { try { delete g[k]; } catch { /* non-configurable */ } }
      for (const [k, v] of saved) { try { if (g[k] !== v) g[k] = v; } catch { /* read-only global */ } }
      /**
       * #624 收尾：**内置全局原生复位**（vm 模式由 realm.reset() 等价完成，见上）。
       *
       * 为什么必须：非 vm 模式求值全局就是 worker 全局，脚本 var Proxy = "1,2,3" 经
       * with(g) 的赋值把 g.Proxy 污染成字符串且**跨求值留存** ⇒ 下次求值入口的 java 桩
       * new Proxy(...) 直接 "Proxy is not a constructor"（YUEDU_JS_VM=0 实测，测试 780；
       * vm 模式不炸只因污染进 realm 且 reset() 每次还原 —— 同一个 bug 被掩盖）。
       * 宿主 L1 的求值从不持久改写内置全局（chain 模式写 libScope、legacy 模式没有 with），
       * 这里按同一不变量复位：natives 是本步求值开始时的快照，而上一步的 finally 已复位
       * ⇒ 归纳得每步开始都是真原生（shim 不会链式嵌套）。
       */
      for (const k of Object.keys(natives)) { try { if (g[k] !== natives[k]) g[k] = natives[k]; } catch { /* read-only global */ } }
    }
    __yueduWTMark(__wt, 'reset');
    __yueduWTDone(__wt);
  }
  }
  return runEval;
}

/**
 * 本文件里没有调用点（由模板的装配行调用）⇒ 用一条纯类型声明让 `noUnusedLocals` 认可，
 * **不发射任何代码**。
 */
declare const __yueduWorkerPartsSurfaceRunEval: readonly [typeof createWorkerRunEval];
