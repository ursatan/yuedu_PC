/**
 * 图片二次解密的 `result` 绑定 —— **照抄上游 `ImageUtils.decode` 的双形态语义**。
 *
 * ## 为什么必须有两种形态（读源码得出，不是猜）
 * 上游 `OkHttpStreamFetcher.kt:129-146` 对同一个 `ImageUtils.decode` 传了**两种类型**：
 * ```kotlin
 * if (manga) {
 *     ImageUtils.decode(url, responseBody.bytes(),      isCover = false, source, ReadManga.book)  // ← ByteArray
 * } else {
 *     ImageUtils.decode(analyzedUrl, responseBody.byteStream(), isCover = true, source)           // ← InputStream
 * }
 * ```
 * · **正文图（`imageDecode`）** → `ByteArray` ⇒ 源脚本用**下标**：`result[0] === 0xFF && result[1] === 0xD8`；
 * · **封面（`coverDecodeJs`）** → `InputStream` ⇒ 源脚本用**流方法**：`result.readAllBytes()`。
 *
 * 本仓此前两条路都只给 `Uint8Array`。下标用法照样能跑（于是「正文图解密」一直正常、
 * 没有暴露这个缺口），而**封面**那类源调用 `result.readAllBytes()` 直接
 * `TypeError: result.readAllBytes is not a function` ⇒ 解密失败 ⇒ 回传**未解密的乱码字节** ⇒
 * 浏览器 `@error` ⇒ 卡片显示默认封面（用户 2026-10-01 实测：🥝猕猴桃漫画 49 项封面全空）。
 * ⚠️ 症状是「站点图片没打乱」与「我们没解密」**完全不可分辨**，所以必须按上游把类型补齐。
 *
 * ## 语料实证（`data/sources/book-482` + `data/imported-sources.json`，2026-10-01 统计）
 * `coverDecodeJs` 共 3 个源，**2 个**用 `readAllBytes`（🥝猕猴桃漫画 / 漫蛙，两者脚本逐字相同）；
 * 剩下 1 个（🎨51漫画）把 `result` 转进自己函数的形参再 `decrypt(src)`。
 * ⇒ `readAllBytes` 缺失不是「一个源的问题」，是**一整类封面解密写法在本仓不可用**。
 *
 * ## 做法：**不改变 `Uint8Array` 本体**，只挂非枚举的流方法
 * 直接返回 Proxy 或包装对象会破坏 `result[0]`（下标写法仍要能用）与
 * 结构化克隆（worker 池那条路要把它当普通字节传过去），所以走「同一个数组 + 挂方法」：
 * · 下标 / `.length` / `slice()` / `decrypt()` 全部照旧；
 * · 新增 `readAllBytes()` / `available()` / `readBytes()` / `close()`（上游 `InputStream` 用得到的那几个）；
 * · 方法一律 **非枚举** —— 不引入新的可枚举属性（`Uint8Array` 自带的 `'0'..'n'` 索引改前就有）。
 *
 * ⚠️ 图片解密这条路径**本来就落在 L1**：`js.ts` 的 `isCloneable` 对任何原型不是
 * `Object.prototype` 的对象一律判 false（TypedArray 正是如此）⇒ 不存在「挂方法把脚本
 * 推回 L1」的风险。写测试时别把非枚举当成性能开关，它只是「别多出可枚举面」。
 *
 * @param bytes 图片原始字节
 * @returns 同一个 `Uint8Array`，额外带 `InputStream` 方法（幂等：重复调用不会重复挂）
 */
export function asImageStreamResult(bytes: Uint8Array): Uint8Array {
  const b = bytes as Uint8Array & {
    readAllBytes?: () => Uint8Array;
    available?: () => number;
    readBytes?: (n: number) => Uint8Array;
    close?: () => void;
  };
  if (typeof b.readAllBytes === 'function') return b;
  /**
   * ⚠️ `readAllBytes()` 上游返回的是**新数组**（Java `InputStream.readAllBytes` 语义：
   * 读掉流的内容并返回副本）。返回副本而不是 `this`，是为了让源脚本里
   * `const view = result.readAllBytes(); const iv = view.slice(0, 16)` 这种
   * 「拿副本再切片」写法与上游一致（若返回 `this`，`view` 与 `result` 同源，
   * 某些源对 `view` 做 `reverse()` 之类原地操作时会连`result` 一起改掉）。
   */
  const def = (name: string, fn: (...args: unknown[]) => unknown): void => {
    Object.defineProperty(b, name, { value: fn, enumerable: false, writable: false, configurable: true });
  };
  def('readAllBytes', () => b.slice());
  /** Java `InputStream.available()` = 「不阻塞就能读到的字节数」，对内存字节恒为全长 */
  def('available', () => b.length);
  /** `readBytes(n)`（Android `InputStream` 扩展）= 取前 n 字节 */
  def('readBytes', (n?: unknown) => b.slice(0, Math.max(0, Number(n) || 0)));
  /** 内存字节没有「关闭」，给个空实现让 `try/finally` 结构的源脚本能跑完 */
  def('close', () => undefined);
  /**
   * `#452` **补齐 `InputStream` 的游标方法**（用户口径：「图片解密的规则方面，我们要兼容 legado 写法」）。
   * 语料里常见的 Legado 写法是「按字节读」：
   * `var b=[];for(var x=result.read();x!==-1;x=result.read())b.push(x&255);`
   * —— 没有 `read()/skip()/readNBytes()` 时这类脚本直接 TypeError（症状与「站点图片本来就没加密」无法分辨）。
   *
   * ⚠️ **与上游的一处已知差异**（刻意保留）：`readAllBytes()` 依然**非破坏性**——语料实证源常写
   * `var view=result.readAllBytes(); …view.slice(0,16)…` 之后**还要用 result**；故这里的 `read()`
   * 走**独立游标**，不与 `readAllBytes()` 共享读写位置。
   */
  let cursor = 0;
  /**
   * `#690` **`read()` 的两种重载都要支持**（Java `InputStream.read(byte[])`）。
   *
   * 用户实测 黄果短剧🔞 的 `coverDecodeJs` 就是标准 Java 写法：
   * ```js
   * var baos = new Packages.java.io.ByteArrayOutputStream();
   * var buf  = new Packages.java.lang.String('0'.repeat(32)).getBytes();
   * var n = result.read(buf);
   * while (n > 0) { baos.write(buf, 0, n); n = result.read(buf); }
   * ```
   * 旧实现只有一个无参 `read()`（返回**一个字节**）：`read(buf)` 传参被忽略 ⇒ `n` 是字节值（9 之类），
   * 随后 `write(buf,0,n)` 把这 9 个字节写进去 ⇒ 拼出来的「密文」是垃圾 ⇒ 解密后魔数不对 ⇒
   * 规则返回**原始字节** ⇒ 浏览器裂图。症状与「站点没加密」完全不可分辨。
   */
  def('read', (...args: unknown[]) => {
    if (!args.length) return cursor < b.length ? b[cursor++] : -1;
    const buf = args[0];
    const target = buf as { length?: number; set?: unknown };
    if (!target || typeof target !== 'object' || typeof target.length !== 'number') {
      return cursor < b.length ? b[cursor++] : -1;
    }
    const off = Math.max(0, Number(args[1] ?? 0) || 0);
    const len = Math.max(0, Math.min(Number(args[2] ?? target.length - off) || 0, target.length - off));
    const avail = Math.max(0, Math.min(len, b.length - cursor));
    if (avail === 0) return -1;
    const chunk = b.subarray(cursor, cursor + avail);
    if (target instanceof Uint8Array) target.set(chunk, off);
    else if (Array.isArray(buf)) for (let i = 0; i < avail; i++) (buf as number[])[off + i] = chunk[i] as number;
    else {
      const t = buf as Record<number, number>;
      for (let i = 0; i < avail; i++) t[off + i] = chunk[i] as number;
    }
    cursor += avail;
    return avail;
  });
  def('skip', (n?: unknown) => {
    const want = Math.max(0, Number(n) || 0);
    const moved = Math.min(want, b.length - cursor);
    cursor += moved;
    return moved;
  });
  def('readNBytes', (n?: unknown) => {
    const want = Math.max(0, Number(n) || 0);
    const out = b.slice(cursor, cursor + want);
    cursor += out.length;
    return out;
  });
  return b;
}