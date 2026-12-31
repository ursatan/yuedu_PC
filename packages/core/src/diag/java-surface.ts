/**
 * `#1033` **`java.*` 实现面注册表**（L131 的判据来源）。
 *
 * ## 为什么要单独一张表
 * 源里的 `java.xxx()` 有两个宿主面：**L1 同步桥**（`selector/js.ts` 的 `makeJavaStub`）与
 * **worker 沙箱**（`sandbox/worker-pool.ts`）。L1 算不动时会自动改走 worker（`needsJavaBridgeL1`），
 * 所以「源能用」= **两个面的并集**。只拿 L1 名单判，会把 worker 独有的
 * `aesBase64DecodeToString` / `t2s` / `head` 这类方法误报成「未实现」——实测语料里就有源在用。
 *
 * ## 三段的来源与防漂移
 * | 段 | 来源 | 怎么防漂移 |
 * |-|-|-|
 * | L1 | `javaStubMethodNames()`（运行时从 `makeJavaStub` 的 `base` 取键，口径 A） | 无需额外锁：名单就是真对象 |
 * | 规则桥 | `JAVA_RULE_BRIDGE_METHODS`（`analyze.ts` 的 `ruleApi()`） | 由 `java-methods-1033.test.ts` 对拍 |
 * | worker 独有 | 本文件的 `JAVA_WORKER_METHODS` | **由真 worker 的 `Object.keys(java)` 对拍**（同一测试文件）：少了会漏报，多了会误报，两头都红 |
 * | 引擎注入 | `JAVA_ENGINE_EXTRA_METHODS`（`engine-legado` 的 `javaExtra`：`refreshExplore`/`searchBook`/`putVariable`） | 手列，改 `makeEnv` 时同步 |
 */

import { JAVA_RULE_BRIDGE_METHODS, javaStubMethodNames } from '../selector/js';

/**
 * **worker 侧注册面**（31 个；`Object.keys(java)` 在真 worker 里的 L1 差集 + `createSign`）。
 * 里面有对称/非对称加密、签名、简繁转换、`head`、`getStrResponse`、`util`（`java.util.*`）等。
 *
 * ⚠️ `createSign`（B-12）是**两端同补**：它既在 L1 的 `makeJavaStub` 里，也在 worker 面里；
 * 列在这里是为了让「注册表 ⇄ 真 worker 的 `Object.keys`」对拍（`java-methods-1033.test.ts`）
 * 双向都不漏 —— 少列会误报 L131，多列会漏报。
 */
export const JAVA_WORKER_METHODS: readonly string[] = [
  'aesBase64DecodeToString',
  'aesDecodeToByteArray',
  'aesDecodeToString',
  'aesDecodeArgsBase64Str',
  'aesBase64DecodeToByteArray',
  'desDecodeToString',
  'desBase64DecodeToString',
  'tripleDESDecodeStr',
  'tripleDESDecodeArgsBase64Str',
  'aesEncodeToByteArray',
  'aesEncodeToString',
  'aesEncodeToBase64ByteArray',
  'aesEncodeToBase64String',
  'aesEncodeArgsBase64Str',
  'desEncodeToString',
  'desEncodeToBase64String',
  'tripleDESEncodeBase64Str',
  'tripleDESEncodeArgsBase64Str',
  'htmlFormat',
  'createAsymmetricCrypto',
  'createSign',
  't2s',
  's2t',
  'head',
  'getStrResponse',
  'ajaxTestAll',
  'strToBytes',
  'bytesToStr',
  'hexDecodeToByteArray',
  'toNumChapter',
  'util',
];

/** 引擎在 `env.javaExtra` 里注入、源脚本会当 `java.*` 调的（`engine-legado/src/engine.ts` 的 `makeEnv`） */
export const JAVA_ENGINE_EXTRA_METHODS: readonly string[] = ['refreshExplore', 'searchBook', 'putVariable'];

let cache: Set<string> | null = null;

/** 判「桥实现了没有」的唯一入口（L131 用）：L1 ∪ 规则桥 ∪ worker ∪ 引擎注入 */
export function javaImplementedMethodSet(): Set<string> {
  if (cache) return cache;
  cache = new Set<string>([
    ...javaStubMethodNames(),
    ...JAVA_RULE_BRIDGE_METHODS,
    ...JAVA_WORKER_METHODS,
    ...JAVA_ENGINE_EXTRA_METHODS,
  ]);
  return cache;
}
