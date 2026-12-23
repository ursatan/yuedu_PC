/**
 * R69（D-13 第一步）：worker 侧三个纯函数的**真 TS 版本**。
 *
 * ## 为什么单独放一个文件
 * `new Worker(WORKER_SRC, { eval: true })` 要的是**最终 JS 文本**，而 core 仍然没有 dist
 * （11 个消费包源码直编 —— D-13 的判定见 `docs/ref/R69-d13-build-step-review.md`）。
 * 于是只在 **worker 这一处**引入构建步骤：
 *
 *   `node scripts/build-worker-src.mjs`
 *     → 用 TypeScript Compiler API（根 devDependency，零新依赖）把本文件转成 JS 文本
 *     → 写 `sandbox/worker-parts.generated.ts`（**已入库**，`--check` 防漂移）
 *     → `worker-src.ts` 用第 10 处插值把它拼回 `WORKER_SRC`
 *
 * ## 边界（改之前必读）
 * · 本文件是**脚本风格**（顶层函数，无 `import` / `export`）：产出的文本会被拼进 worker 的
 *   同一个书写域，与模板里其它函数共享作用域；`declare` 只参与类型检查、**不发射任何代码**。
 * · 因此这里**可以**用反引号与模板字面量（`String.raw` 模板串内不行）—— 这是迁移的收益之一。
 * · 与 `selector/js.ts`（宿主 L1）的同名实现必须**逐条同语义**：改这里先看 L1 那条。
 */

/** 由 `worker-src.ts` 模板提供（函数声明提升 ⇒ 本块可以在它们之前调用） */
declare function toKeyBytes(v: unknown): Buffer;
declare function decodeAutoCipher(s: unknown): Buffer;

/** `node:crypto` 的最小面（模板顶部 `const { createCipheriv, createDecipheriv } = require('node:crypto')`） */
type WorkerCipher = {
  setAutoPadding(on: boolean): void;
  update(data: Buffer): Buffer;
  final(): Buffer;
};
declare const createCipheriv: (algorithm: string, key: Buffer, iv: Buffer | null) => WorkerCipher;
declare const createDecipheriv: (algorithm: string, key: Buffer, iv: Buffer | null) => WorkerCipher;

/** `createSymmetricCrypto` 的返回面（Legado `SymmetricCrypto` 的 8 个方法） */
type SymCrypto = {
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
 * 对称加密工厂（Legado `JsEncodeUtils.kt:45-75` / hutool `SymmetricCrypto` 的等价物）。
 *
 * 抽成顶层函数：`createSymmetricCrypto` 与 `aesBase64DecodeToString` 都要用它，
 * 避免两处各写一份导致漂移（历史上就这么漂过：worker 的 `aesBase64DecodeToString`
 * 自己拼算法名 → 不支持 DES、固定 base64 解 → 宜搜小说正文在 worker 路径恒空）。
 */
function __yueduSymCrypto(transformation: unknown, key: unknown, iv?: unknown): SymCrypto {
  const parts = String(transformation).split('/');
  const alg = (parts[0] || 'aes').toLowerCase();
  const mode = (parts[1] || 'cbc').toLowerCase();
  const pad = (parts[2] || 'pkcs5').toLowerCase();
  const keyBuf = toKeyBytes(key);
  // 算法名映射 + DES 退化 —— 与 L1 同一份逻辑（见 selector/js.ts 的同名注释）
  const isDes = alg === 'des' || alg === 'desede' || alg === 'tripledes' || alg === 'des3';
  let algoName: string;
  let keyUse: Buffer = keyBuf;
  if (isDes) {
    const m = mode === 'ecb' ? 'ecb' : mode;
    if (alg === 'des') {
      if (keyBuf.length !== 8) throw new Error('createSymmetricCrypto: DES key 长度须 8 字节，当前 ' + keyBuf.length);
      keyUse = Buffer.concat([keyBuf, keyBuf, keyBuf]);
      algoName = 'des-ede3-' + m;
    } else {
      if (keyBuf.length === 16) algoName = 'des-ede-' + m;
      else if (keyBuf.length === 24) algoName = 'des-ede3-' + m;
      else throw new Error('createSymmetricCrypto: DESede key 长度须 16/24 字节，当前 ' + keyBuf.length);
    }
  } else {
    if (![16, 24, 32].includes(keyBuf.length)) throw new Error('createSymmetricCrypto: AES key 长度须 16/24/32 字节，当前 ' + keyBuf.length);
    algoName = alg + '-' + keyBuf.length * 8 + '-' + (mode === 'ecb' ? 'ecb' : mode);
  }
  const algo = algoName;
  const ivBuf: Buffer | null = iv !== undefined && iv !== null && mode !== 'ecb' ? toKeyBytes(iv) : null;
  const toBytes = (d: unknown): Buffer => {
    if (d instanceof Uint8Array) return Buffer.from(d);
    if (Array.isArray(d)) return Buffer.from(d as number[]);
    return Buffer.from(String(d), 'utf-8');
  };
  const enc = (d: Buffer): Buffer => {
    const c = ivBuf ? createCipheriv(algo, keyUse, ivBuf) : createCipheriv(algo, keyUse, null);
    if (pad === 'nopadding') c.setAutoPadding(false);
    return Buffer.concat([c.update(d), c.final()]);
  };
  const dec = (d: Buffer): Buffer => {
    const c = ivBuf ? createDecipheriv(algo, keyUse, ivBuf) : createDecipheriv(algo, keyUse, null);
    if (pad === 'nopadding') c.setAutoPadding(false);
    return Buffer.concat([c.update(d), c.final()]);
  };
  return {
    encrypt: (d) => Array.from(enc(toBytes(d))),
    decrypt: (d) => Array.from(dec(toBytes(d))),
    encryptStr: (d) => enc(toBytes(d)).toString('utf-8'),
    decryptStr: (d) => dec(d instanceof Uint8Array ? Buffer.from(d) : decodeAutoCipher(String(d))).toString('utf-8'),
    encryptBase64: (d) => enc(toBytes(d)).toString('base64'),
    decryptBase64: (d) => dec(Buffer.from(String(d), 'base64')).toString('utf-8'),
    encryptHex: (d) => enc(toBytes(d)).toString('hex'),
    decryptHex: (d) => dec(Buffer.from(String(d), 'hex')).toString('utf-8'),
  };
}

/** `#657` 的同章 JSON 复用：一槽 memo（同一份字符串不重复 parse） */
var __yueduJsonMemoKey: unknown = null;
var __yueduJsonMemoVal: unknown = undefined;

/**
 * `#657` worker 内就地取 JSON 字段（`java.getString('$.a.b[0]')` 不再回宿主）。
 *
 * 目录求值的最大头就在这里：qimao 聚合 MD3 实测 1652 章要 6600+ 次 `rpc('evalRule')`，
 * 每次 worker 都卡在 `Atomics.wait` 等宿主回信 —— 而取一个 JSON 字段既不需要 DOM
 * 也不需要正则/JS 引擎，宿主那边只是白跑一趟往返。
 *
 * 只在**最朴素**的形态下接管（否则返回 undefined，调用方照旧回宿主）：
 *  · 规则 = `$` 后面只跟 `.name` 与 `[n]`（不含 `||`、`##`、`<js>`、`@`、通配、内嵌 `{$.x}`）；
 *  · 值 = 对象，或能 `JSON.parse` 的字符串（HTML / 纯文本 ⇒ 不接管）。
 * 取值与转字符串逐条对齐宿主 `jsonpath.ts` 的 `jsonValueToText`（对象 ⇒ `JSON.stringify`）。
 */
function __yueduJsonPathGetLocal(value: unknown, rule: unknown): string | undefined {
  if (typeof rule !== 'string') return undefined;
  if (!/^\$(?:\.[A-Za-z_$][A-Za-z0-9_$]*|\[\d+\])+$/.test(rule)) return undefined;
  var obj: unknown = value;
  if (typeof value === 'string') {
    /* 同一章的 chapterUrl / updateTime 用同一份 $ ⇒ 一槽 memo 省掉第二次 parse */
    if (__yueduJsonMemoKey === value) {
      obj = __yueduJsonMemoVal;
    } else {
      var head = value.charAt(0);
      if (head !== '{' && head !== '[') return undefined;
      try {
        obj = JSON.parse(value);
      } catch (e) {
        return undefined;
      }
      __yueduJsonMemoKey = value;
      __yueduJsonMemoVal = obj;
    }
  }
  if (obj == null || typeof obj !== 'object') return undefined;
  var cur: unknown = obj;
  var rest = rule.slice(1);
  var seg = /^\.([A-Za-z_$][A-Za-z0-9_$]*)|^\[(\d+)\]/;
  while (rest.length) {
    var m = seg.exec(rest);
    if (!m) return undefined;
    var whole = m[0] ?? '';
    if (m[1] !== undefined) cur = (cur as Record<string, unknown>)[m[1]];
    else cur = (cur as unknown[])[Number(m[2])];
    if (cur == null) return undefined;
    rest = rest.slice(whole.length);
  }
  if (typeof cur === 'object') {
    try {
      return JSON.stringify(cur);
    } catch (e) {
      return String(cur);
    }
  }
  return String(cur);
}

/**
 * `#643` `java.post/get/head/ajaxAll` 第三参「头」实参规整（与宿主 L1 的 `normalizeJsHeaderArg` 同语义）。
 *
 * 上游 `JsExtensions` 的签名是 `headers: String?`，内部 `GSON.fromJsonObject` 解析
 * ⇒ 源传的是 JSON 字符串。此前 worker 把字符串直接当对象用，源写的 Referer 等头被静静丢掉。
 *
 * `#1011` Map-like（`new Packages.java.util.HashMap()` 当 header）：worker 的 HashMap 把键存在
 * 自有字段 `m` 里，直接当对象遍历只会得到一条「m」头，真正的 Referer / Content-Type 全丢。
 * 判据用鸭子类型 `keySet()` + `get()`（与宿主 L1 同语义）。
 */
function __yueduHeaderArg(h: unknown): Record<string, unknown> | undefined {
  if (h === undefined || h === null) return undefined;
  if (typeof h === 'string') {
    var t = h.trim();
    if (!t) return undefined;
    try {
      var o = JSON.parse(t) as unknown;
      if (o && typeof o === 'object' && !Array.isArray(o)) return o as Record<string, unknown>;
    } catch (e) {}
    return undefined;
  }
  if (typeof h === 'object') {
    const map = h as { keySet?: unknown; get?: unknown };
    if (typeof map.keySet === 'function' && typeof map.get === 'function') {
      const keySet = map.keySet as () => unknown;
      const get = map.get as (k: unknown) => unknown;
      try {
        var ks = keySet();
        var out: Record<string, string> = {};
        var arr = Object.prototype.toString.call(ks) === '[object Array]' ? (ks as unknown[]) : [];
        for (var i = 0; i < arr.length; i++) {
          var v = get(arr[i]);
          if (v !== undefined && v !== null) out[String(arr[i])] = String(v);
        }
        return out;
      } catch (e) {
        return undefined;
      }
    }
    return h as Record<string, unknown>;
  }
  return undefined;
}

/**
 * 三个函数由**模板里的其它片段**按名字调用（同一个 worker 书写域），本文件里没有调用点
 * ⇒ 用一条纯类型声明把它们「挂」在一起，既让 `noUnusedLocals` 认可，又**不发射任何代码**
 * （产物里不会出现这一行；`worker-build-69` ③ 与 `--check` 都会盯着产物）。
 */
declare const __yueduWorkerPartsSurface: readonly [
  typeof __yueduSymCrypto,
  typeof __yueduJsonPathGetLocal,
  typeof __yueduHeaderArg,
];
