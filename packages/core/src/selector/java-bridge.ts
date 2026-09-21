/**
 * Rhino Java 类互操作桩（Task #77）—— 按**语料实证**的调用面实现，不猜：
 *
 * 语料统计（484 源）：`Packages.` 40+ 种访问、`JavaImporter` 10 源、`getBytes` 全部 UTF-8、
 * `javax.crypto` 4 源、`Thread.sleep` 9 源、`MessageDigest` 1 源、zip 流 1 源（暂缓，见文末）。
 *
 * 两个真实调用形态（回归测试即按此编写）：
 *   A. 直接访问（七猫四合一）：
 *      `new Packages.java.lang.String(KEY).getBytes('UTF-8')` → **真字节**
 *      `Packages.android.util.Base64.decode(b64, 0)` → 字节
 *      `Packages.java.util.Arrays.copyOfRange(raw, 0, 16)` → 字节切片
 *      `Packages.javax.crypto.Cipher.getInstance('AES/CBC/PKCS5Padding').init(2, key, iv).doFinal(ct)`
 *   B. `with(JavaImporter)`（七猫官方）：
 *      `var ji = new JavaImporter(); ji.importPackage(Packages.java.lang, …); with (ji) { … }`
 *      → 裸类名（`Cipher`/`SecretKeySpec`/`Arrays`/**`String`**）经 with 作用域解析到 importer 自身，
 *      且构造器**无 new 也能调**（Rhino 允许）；`String("242c…").getBytes()` 之所以能工作，
 *      正是 importPackage(java.lang) 后裸 `String` 被解析成 java.lang.String。
 *
 * ⚠️ byte[] 语义 = Uint8Array：`String(bytes)` 走 JString 构造器还原文本；
 *    直接拼 `''+bytes` 会得到 "1,2,3"（源不会这么写，但要防 toString 污染）。
 */
import * as nodeCrypto from 'node:crypto';
import { recordBlock } from '../diag/block-stats';

function asBytes(buf: Buffer): Uint8Array {
  const out = new Uint8Array(buf.byteLength);
  out.set(buf);
  return out;
}

/** 任意输入 → 字节（byte[] 语义） */
export function toJavaBytes(v: unknown): Uint8Array {
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (Buffer.isBuffer(v)) return new Uint8Array(v);
  if (typeof v === 'string') return new Uint8Array(Buffer.from(v, 'utf-8'));
  if (Array.isArray(v)) return new Uint8Array(v.map((x) => Number(x) & 0xff));
  if (v instanceof Number || typeof v === 'number') return new Uint8Array([Number(v) & 0xff]);
  return new Uint8Array(0);
}

function bytesToText(b: Uint8Array, charset?: unknown): string {
  try {
    return new TextDecoder(charset == null ? 'utf-8' : String(charset)).decode(b);
  } catch {
    return Buffer.from(b).toString('utf-8');
  }
}

function textToBytes(s: string, charset?: unknown): Uint8Array {
  const cs = charset == null ? 'utf-8' : String(charset).toLowerCase().replace(/^iso-?8859-1$/i, 'latin1');
  try {
    if (cs === 'utf-8' || cs === 'utf8' || cs === 'ascii' || cs === 'latin1' || cs === 'utf-16le') {
      return new Uint8Array(Buffer.from(s, cs));
    }
  } catch { /* fallthrough */ }
  return new Uint8Array(Buffer.from(s, 'utf-8')); // 语料只用 UTF-8；其余编码兜底（避免崩规则）
}

/** java.lang.String：字符串 ↔ 字节 的双面体（new / 无 new 均可） */
export function makeJString(): (...a: unknown[]) => unknown {
  class JStringImpl {
    readonly text: string;
    constructor(a?: unknown, b?: unknown) {
      if (a instanceof Uint8Array || Buffer.isBuffer(a) || a instanceof ArrayBuffer) {
        this.text = bytesToText(a as Uint8Array, b); // new String(bytes, 'UTF-8')
      } else {
        this.text = String(a ?? '');
      }
    }
    getBytes(charset?: unknown): Uint8Array {
      return textToBytes(this.text, charset);
    }
    length(): number {
      return this.text.length;
    }
    charAt(i: unknown): string {
      return this.text.charAt(Number(i) || 0);
    }
    substring(a?: unknown, b?: unknown): string {
      return this.text.substring(Number(a) || 0, b == null ? undefined : Number(b));
    }
    trim(): string {
      return this.text.trim();
    }
    toString(): string {
      return this.text;
    }
  }
  return function JString(a?: unknown, b?: unknown) {
    return new JStringImpl(a, b); // new / 无 new 都返回实例（Rhino 允许无 new 调构造器）
  };
}

/* ---- javax.crypto.spec ---- */
export function makeSpecNs(): Record<string, unknown> {
  function holder(name: string, keys: string[]) {
    // 工厂：new X(...) / X(...) 都返回实例；实例带 getBytes 等 JDK 风格访问器
    const Impl = class {
      constructor(...args: unknown[]) {
        Object.assign(this, { _name: name });
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i] as string;
          const a = args[i];
          (this as Record<string, unknown>)[k] = k === 'bytes' || k === 'iv' ? toJavaBytes(a) : a;
        }
      }
      getBytes(): Uint8Array {
        return (this as unknown as { bytes: Uint8Array }).bytes;
      }
      getIV(): Uint8Array {
        return (this as unknown as { iv: Uint8Array }).iv;
      }
      getTLen(): number {
        return Number((this as unknown as { tLen: number }).tLen ?? 128);
      }
      getAlgorithm(): string {
        return String((this as unknown as { algo: unknown }).algo ?? '');
      }
    };
    Object.defineProperty(Impl, 'name', { value: name });
    const ctor = function (...args: unknown[]) {
      return new Impl(...args);
    } as unknown as { new (...a: unknown[]): unknown; (...a: unknown[]): unknown };
    return ctor;
  }
  return {
    SecretKeySpec: holder('SecretKeySpec', ['bytes', 'algo']),
    IvParameterSpec: holder('IvParameterSpec', ['iv']),
    GCMParameterSpec: holder('GCMParameterSpec', ['tLen', 'iv']),
    // PBEKeySpec 等罕见形态走 nest 兜底
  };
}

/* ---- javax.crypto.Cipher ---- */
interface CipherSpec {
  algo: string;
  mode: 'cbc' | 'ecb' | 'gcm';
  padding: boolean;
}
function parseTransformation(t: unknown): CipherSpec {
  const s = String(t ?? 'AES/CBC/PKCS5Padding');
  const m = /^(AES|DES|DESede|RSA)\/(CBC|ECB|GCM|CTR)\/(NoPadding|PKCS5Padding|ISO10126Padding)$/i.exec(s.trim());
  if (!m) throw new Error(`Cipher.getInstance: 不支持的变换 ${s}（已实现 AES/CBC|ECB|GCM + PKCS5/NoPadding）`);
  return {
    algo: m[1] === 'DESede' ? 'des-ede3' : m[1]!.toLowerCase(),
    mode: m[2]!.toLowerCase() as CipherSpec['mode'],
    padding: !/NoPadding/i.test(m[3]!),
  };
}
function aesVariant(key: Uint8Array): string {
  const bits = key.length * 8;
  if (bits === 128 || bits === 192 || bits === 256) return `aes-${bits}`;
  throw new Error(`Cipher: AES 密钥长度须为 16/24/32 字节，实际 ${key.length}`);
}

function makeCipherInstance(spec: CipherSpec): Record<string, unknown> {
  let mode = 1; // ENCRYPT_MODE
  let keyBytes: Uint8Array = new Uint8Array(0);
  let ivBytes: Uint8Array<ArrayBuffer> | undefined;
  let gcmTagLen = 128;
  return {
    init(m: unknown, keySpec: unknown, parameterSpec?: unknown): void {
      mode = Number(m);
      const ks = keySpec as { getBytes?: () => Uint8Array };
      keyBytes = (ks?.getBytes ? ks.getBytes() : toJavaBytes(keySpec)) as Uint8Array<ArrayBuffer>;
      if (parameterSpec != null) {
        const ps = parameterSpec as { getIV?: () => Uint8Array; getTLen?: () => number };
        if (ps.getIV) ivBytes = ps.getIV() as Uint8Array<ArrayBuffer>;
        else ivBytes = toJavaBytes(parameterSpec) as Uint8Array<ArrayBuffer>;
        if (ps.getTLen) gcmTagLen = ps.getTLen();
      }
    },
    doFinal(input?: unknown): Uint8Array {
      const data = input == null ? new Uint8Array(0) : toJavaBytes(input);
      const variant = aesVariant(keyBytes);
      if (spec.mode === 'gcm') {
        // Java GCM：密文 = ct || tag（tag 由 GCMParameterSpec.getTLen 指定位数）
        const tagLen = Math.floor(gcmTagLen / 8);
        if (mode === 2) {
          const ct = data.subarray(0, data.length - tagLen);
          const tag = data.subarray(data.length - tagLen);
          const d = nodeCrypto.createDecipheriv(`${variant}-gcm`, Buffer.from(keyBytes), Buffer.from(ivBytes ?? new Uint8Array(12))) as unknown as { setAuthTag: (t: Buffer) => void; update: (b: Buffer) => Buffer; final: () => Buffer };
          d.setAuthTag(Buffer.from(tag));
          return asBytes(Buffer.concat([d.update(Buffer.from(ct)), d.final()]));
        }
        const e = nodeCrypto.createCipheriv(`${variant}-gcm`, Buffer.from(keyBytes), Buffer.from(ivBytes ?? new Uint8Array(12))) as unknown as { getAuthTag: () => Buffer; update: (b: Buffer) => Buffer; final: () => Buffer };
        const ct = Buffer.concat([e.update(Buffer.from(data)), e.final()]);
        return asBytes(Buffer.concat([ct, e.getAuthTag()]));
      }
      const algo = spec.mode === 'ecb' ? `${variant}-ecb` : `${variant}-cbc`;
      const d = mode === 2
        ? nodeCrypto.createDecipheriv(algo, Buffer.from(keyBytes), ivBytes ? Buffer.from(ivBytes) : null)
        : nodeCrypto.createCipheriv(algo, Buffer.from(keyBytes), ivBytes ? Buffer.from(ivBytes) : null);
      d.setAutoPadding(spec.padding);
      return asBytes(Buffer.concat([d.update(Buffer.from(data)), d.final()]));
    },
  };
}
export function makeCipherNs(): Record<string, unknown> {
  return {
    getInstance: (t: unknown) => makeCipherInstance(parseTransformation(t)),
    ENCRYPT_MODE: 1,
    DECRYPT_MODE: 2,
  };
}

/* ---- java.security.MessageDigest ---- */
export function makeMessageDigestNs(): Record<string, unknown> {
  const norm = (a: unknown) => String(a ?? '').toUpperCase().replace('-', '');
  const map: Record<string, string> = { MD5: 'md5', SHA1: 'sha1', SHA256: 'sha256', SHA512: 'sha512' };
  return {
    getInstance: (algo: unknown) => {
      const impl = map[norm(algo)];
      if (!impl) throw new Error(`MessageDigest: 不支持的算法 ${String(algo)}（已实现 MD5/SHA-1/SHA-256/SHA-512）`);
      return {
        digest: (input?: unknown): Uint8Array => {
          const data = input == null ? new Uint8Array(0) : toJavaBytes(input);
          return asBytes(nodeCrypto.createHash(impl).update(Buffer.from(data)).digest());
        },
      };
    },
  };
}

/* ---- java.lang.Thread / System ---- */
let sleepWarned = false;
/** 当前是否运行在 worker 线程（worker-pool 的 WORKER_SRC 会置位） */
function inWorkerThread(): boolean {
  return (globalThis as { __yueduInWorker?: boolean }).__yueduInWorker === true;
}
function threadNs(): Record<string, unknown> {
  return {
    /**
     * Legado 语义 = 阻塞当前线程；我们**宿主是单线程**，真睡会把整个事件循环拖住
     * —— 表现为「其它源全部请求超时」（2026-09-21 实测归因：全量基线里 120 起
     * `连接超时` / 60 起 60s 超时，除网络因素外，主线程被同步阻塞也是放大器）。
     *
     * 分级上限（缺陷类T 的一部分）：
     *  · **worker 线程内**：只阻塞本脚本 → 保留 3s（Legado 保真）
     *  · **L1/主线程内**：限 200ms —— 把「一条源睡 3s」对全局的影响压到可接受，
     *    同时 `recordBlock` 留痕，避免变成静默行为退化。
     */
    sleep: (msRaw: unknown): void => {
      const inWorker = inWorkerThread();
      const cap = inWorker ? 3_000 : 200;
      const raw = Math.max(0, Number(msRaw) || 0);
      const ms = Math.min(cap, raw);
      if (raw > cap && !sleepWarned) {
        sleepWarned = true;
        console.warn(
          `[java-bridge] Thread.sleep(${raw}ms) 被截断为 ${cap}ms（${inWorker ? 'worker' : '主线程/L1'}）——` +
            '主线程阻塞会拖慢所有并发源，见 docs/02-交接文档.md 缺陷类T',
        );
      }
      if (ms > 0) {
        const sab = new Int32Array(new SharedArrayBuffer(4));
        const started = Date.now();
        Atomics.wait(sab, 0, 0, ms);
        if (!inWorker) recordBlock('thread-sleep', Date.now() - started, 'java.lang.Thread.sleep（主线程）');
      }
    },
  };
}
function systemNs(): Record<string, unknown> {
  return {
    currentTimeMillis: (): number => Date.now(),
    nanoTime: (): number => Number(process.hrtime.bigint()),
    lineSeparator: (): string => '\n',
    getProperty: (k: unknown) => ({ 'line.separator': '\n', 'file.separator': '/', 'os.name': 'Linux' }[String(k)] as string | undefined),
  };
}

/* ---- java.io 字节流（语料 3 源） ---- */
export function makeIoNs(): Record<string, unknown> {
  class ByteArrayOutputStream {
    private buf = Buffer.alloc(0);
    write(b: unknown, off?: unknown, len?: unknown): void {
      if (off != null || len != null) {
        const bytes = toJavaBytes(b);
        this.buf = Buffer.concat([this.buf, Buffer.from(bytes.subarray(Number(off) || 0, (Number(off) || 0) + (Number(len) || 0)))]);
      } else {
        this.buf = Buffer.concat([this.buf, Buffer.from(toJavaBytes(b))]);
      }
    }
    size(): number {
      return this.buf.length;
    }
    toByteArray(): Uint8Array {
      return new Uint8Array(this.buf);
    }
    toString(cs?: unknown): string {
      return bytesToText(new Uint8Array(this.buf), cs ?? 'utf-8');
    }
    reset(): void {
      this.buf = Buffer.alloc(0);
    }
  }
  class ByteArrayInputStream {
    private buf: Uint8Array;
    private pos = 0;
    constructor(b?: unknown) {
      this.buf = toJavaBytes(b);
    }
    read(): number {
      return this.pos < this.buf.length ? this.buf[this.pos++]! : -1;
    }
    available(): number {
      return this.buf.length - this.pos;
    }
  }
  return { ByteArrayOutputStream, ByteArrayInputStream };
}

/* ---- java.util 集合（原 js.ts 实现迁移，避免两处漂移） ---- */
class JavaArrayList {
  private a: unknown[] = [];
  add(x: unknown): boolean { this.a.push(x); return true; }
  push(x: unknown): void { this.a.push(x); }
  size(): number { return this.a.length; }
  get(i: number): unknown { return this.a[i]; }
  isEmpty(): boolean { return this.a.length === 0; }
  toArray(): unknown[] { return this.a.slice(); }
  clear(): void { this.a = []; }
  toString(): string { return String(this.a); }
}
class JavaHashMap {
  private m = new Map<string, unknown>();
  put(k: unknown, v: unknown): unknown { const p = this.m.get(String(k)); this.m.set(String(k), v); return p; }
  get(k: unknown): unknown { return this.m.get(String(k)); }
  containsKey(k: unknown): boolean { return this.m.has(String(k)); }
  remove(k: unknown): unknown { const p = this.m.get(String(k)); this.m.delete(String(k)); return p; }
  size(): number { return this.m.size; }
  isEmpty(): boolean { return this.m.size === 0; }
  keySet(): string[] { return [...this.m.keys()]; }
}

/* ---- 包命名空间（Packages.xxx） ---- */
export function makeJavaPackages(): Record<string, unknown> {
  const specNs = makeSpecNs();
  const javaNs: Record<string, unknown> = {
    lang: {
      String: makeJString(),
      Integer: { parseInt: (s: unknown) => parseInt(String(s), 10) || 0, valueOf: (s: unknown) => parseInt(String(s), 10) || 0 },
      System: systemNs(),
      Thread: threadNs(),
    },
    util: {
      ArrayList: JavaArrayList,
      HashMap: JavaHashMap,
      List: JavaArrayList,
      Map: JavaHashMap,
      Arrays: {
        asList: (a: unknown) => (Array.isArray(a) ? a : [a]),
        toString: (a: unknown) => String(a),
        // 真字节切片（七猫四合一 qmDecryptChapterBytes 依赖其 .length 与再切片）
        copyOfRange: (b: unknown, from: unknown, to: unknown): Uint8Array => {
          const bytes = toJavaBytes(b);
          const f = Math.max(0, Number(from) || 0);
          const t = Math.min(bytes.length, Number(to) || 0);
          return f >= t ? new Uint8Array(0) : bytes.subarray(f, t);
        },
        copyOf: (b: unknown, n: unknown): Uint8Array => {
          const bytes = toJavaBytes(b);
          const len = Math.max(0, Number(n) || 0);
          const out = new Uint8Array(len);
          out.set(bytes.subarray(0, Math.min(len, bytes.length)));
          return out;
        },
      },
      UUID: { randomUUID: () => ({ toString: () => (globalThis.crypto?.randomUUID?.() ?? '') }) },
      Base64: {
        getEncoder: () => ({ encodeToString: (s: unknown) => Buffer.from(toJavaBytes(s)).toString('base64') }),
        getUrlEncoder: () => ({ encodeToString: (s: unknown) => Buffer.from(toJavaBytes(s)).toString('base64url') }),
        getDecoder: () => ({ decode: (s: unknown): Uint8Array => new Uint8Array(Buffer.from(String(s ?? ''), 'base64')) }),
        getUrlDecoder: () => ({ decode: (s: unknown): Uint8Array => new Uint8Array(Buffer.from(String(s ?? ''), 'base64url')) }),
      },
    },
    security: {
      MessageDigest: makeMessageDigestNs(),
    },
    io: makeIoNs(),
    nio: {
      ByteBuffer: {
        allocate: (n: unknown) => {
          const buf = Buffer.alloc(Number(n) || 0);
          return { put: (b: unknown) => { Buffer.from(toJavaBytes(b)).copy(buf); return buf; }, array: () => new Uint8Array(buf), toString: () => bytesToText(new Uint8Array(buf)) };
        },
      },
    },
  };
  const javaxNs: Record<string, unknown> = { crypto: { Cipher: makeCipherNs(), spec: specNs } };
  const androidNs: Record<string, unknown> = {
    util: {
      Base64: {
        decode: (input: unknown, _flags?: unknown): Uint8Array => new Uint8Array(Buffer.from(String(input ?? ''), 'base64')),
        encode: (input: unknown, _flags?: unknown): Uint8Array => new Uint8Array(Buffer.from(Buffer.from(toJavaBytes(input)).toString('base64'), 'base64')),
        encodeToString: (input: unknown, _flags?: unknown): string => Buffer.from(toJavaBytes(input)).toString('base64'),
        NO_WRAP: 2,
        DEFAULT: 0,
      },
    },
    text: {
      TextUtils: { isEmpty: (s: unknown) => s == null || String(s).length === 0 },
    },
  };
  // StrResponse（loginCheckJs 重建响应用，沿用原实现语义）
  const StrResponseCtor = function StrResponse(u?: unknown, b?: unknown, c?: unknown) {
    // 延迟引用避免循环依赖：由 wire 处注入真实 makeStrResponse
    return strResponseFactory!(String(u ?? ''), b == null ? '' : String(b), typeof c === 'number' ? c : 200);
  };
  const ioLegadoNs: Record<string, unknown> = {
    legado: {
      app: { help: { http: { StrResponse: StrResponseCtor, StrResponseKt: StrResponseCtor } } },
      kazusa: { utils: { TimeoutCancellationException: function TimeoutCancellationException(msg?: unknown) { return new Error(String(msg ?? 'TimeoutCancellationException')); } } },
    },
  };
  const nest = (): unknown =>
    new Proxy(function () { return ''; } as unknown as Record<string, unknown>, {
      get: (_t, prop: string) => (prop === 'prototype' ? undefined : nest()),
      apply: () => '',
    });
  return new Proxy(
    { java: javaNs, javax: javaxNs, android: androidNs, io: ioLegadoNs } as Record<string, unknown>,
    { get: (t, prop: string) => (prop in t ? t[prop] : nest()) },
  );
}

/** StrResponse 工厂注入点（由 js.ts wire，避免循环 import） */
export let strResponseFactory: ((url: string, body: string, code: number) => unknown) | null = null;
export function wireStrResponseFactory(f: (url: string, body: string, code: number) => unknown): void {
  strResponseFactory = f;
}

/**
 * JavaImporter：`importPackage(pkg)` 把包对象的 own 属性挂到 importer 自身 ——
 * `with (importer) { 裸类名 }` 便经 with 作用域解析到这些属性（Rhino 语义）。
 */
export function makeJavaImporterCtor(): unknown {
  const attach = (target: Record<string, unknown>, pkg: unknown): void => {
    if (pkg == null || typeof pkg !== 'object') return;
    for (const k of Object.keys(pkg as Record<string, unknown>)) {
      if (target[k] == null) target[k] = (pkg as Record<string, unknown>)[k];
    }
  };
  function JavaImporter(this: Record<string, unknown>, ...pkgs: unknown[]) {
    const self: Record<string, unknown> = this instanceof JavaImporter ? this : {};
    self.importPackage = (...more: unknown[]): void => {
      for (const p of [...pkgs, ...more]) attach(self, p);
    };
    for (const p of pkgs) attach(self, p);
    return self;
  }
  return JavaImporter;
}

/**
 * 路由守卫：用到 Java 类桥的**整段脚本**（`lib`(jsLib) + `code`）必须留在 L1。
 *
 * ① 为什么连 `lib` 一起判：语言的类引用与调用是分开的——四合一/聚合类源把
 *    `JavaImporter`/`Packages.javax.crypto.*` 全写在 **jsLib** 里，规则代码只有一句
 *    `qmReadContent.call(this, result, baseUrl)`（语料实测：11 源桥在 jsLib、其中 7 源
 *    规则代码里一个字都看不到）。只看 `code` → 判不中 → 落 worker → 类桩缺失 → 静默失败。
 * ② 为什么不是「有 Packages. 就回 L1」的窄化版：worker 桩确实有 ArrayList/HashMap/Arrays，
 *    但语料里同批源还混用 `java.lang.Thread.sleep` / `cn.hutool.core.codec.Base64` /
 *    `io.legado.app.help.http.StrResponse` 等 worker 桩**没有**的名字（17 源）。
 *    worker 补全这些类之前，窄化会把它们从「可用」变成「静默返回 ''」—— 故保持宽判定。
 * ③ 代价：L1 的 `java.ajax` 走 `execFileSync` curl（阻塞事件循环），
 *    jsLib 内同时有 `java.ajax` 的源（实测 3 个：微信读书二合一 / 大灰狼聚合 / 木里聚合）
 *    会因此变慢 —— 但它们在 worker 里本来就是**失败**的，先要正确性。
 *    彻底解法见挂账「worker 侧 Java 桥补全」。
 */
export const JAVA_BRIDGE_RE = /\bJavaImporter\b|\bPackages\s*\./;
