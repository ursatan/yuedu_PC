/**
 * `#158` 回归锁：**L1 / worker 的路由判定**（`needsJavaBridgeL1`）。
 *
 * 背景：判定的旧实现是 `JAVA_BRIDGE_RE.test(lib + code)`，只要文本里出现 `Packages.` 就把
 * **整源**锁进 L1。而 worker 侧**后来补上了** `Packages.java.lang.Thread`（`worker-pool.ts:916`），
 * 于是 Linpx / 独阅读网 / 兽人小说站 / 晋江 / 清风小说网 / 书文小说 这 **6 源**被一条
 * **已经过期的理由**长期锁在 L1（代价：`java.ajax` 走 `execFileSync('curl')` 阻塞事件循环，
 * 且本机 spawn 不可用时恒返回空 —— 见 `#159`）。
 *
 * 白名单的判据是「**worker 覆盖 L1 的全部成员且语义相同**」，所以这里**同时**要钉住
 * 「哪些必须放行」与「哪些**不许**放行」——只测前者会把成员集不一致的命名空间也放进去，
 * 结果是那些源从「L1 能跑」变成 worker 里的**静默空串**（更糟）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsJavaBridgeL1 } from '../selector/java-bridge';
import { JAVA_BRIDGE_RE } from '../selector/java-bridge';

test('① 只用到 Packages.java.lang.Thread / System ⇒ **不进 L1**（走 worker）', () => {
  // Linpx 的 jsLib 里就是这一行（正是它把整源锁进 L1 的）
  assert.equal(needsJavaBridgeL1('function sleep(seconds) {\n    return Packages.java.lang.Thread.sleep(1000*seconds)\n}'), false);
  assert.equal(needsJavaBridgeL1('Packages.java.lang.System.currentTimeMillis()'), false);
  assert.equal(needsJavaBridgeL1('var t = Packages.java.lang.System.nanoTime();'), false);
});

/**
 * `#500` 名单随 worker 覆盖面前进而更新（判据始终是「worker 覆盖且语义一致才放行」）：
 *  · javax.crypto / Arrays.copyOfRange / Base64（含 getUrlEncoder）—— worker 已补齐 ⇒ **放行**；
 *  · String / Integer / UUID / ArrayList —— 仍未逐项对齐 ⇒ **仍留 L1**（防静默失效）。
 */
test('② 未对齐的 Packages.* 仍留 L1；已对齐的放行（#500）', () => {
  const mustStayL1: Array<[label: string, code: string]> = [
    ['JavaImporter', 'var imp = new JavaImporter(javax.crypto)'], // with 语法，P0-1b
    ['Bitmap', 'BitmapFactory.decodeByteArray(b, 0, b.length)'], // 原生编解码，继续留 L1
  ];
  for (const [label, code] of mustStayL1) {
    assert.equal(needsJavaBridgeL1(code), true, `${label} 必须留 L1`);
  }
  // 已对齐 ⇒ 放去 worker（#501 P0-1a-2 后这批从 27 源降到 7 源）
  const mayGoWorker: Array<[label: string, code: string]> = [
    ['String', 'new Packages.java.lang.String(bytes, "UTF-8")'],
    ['Integer.valueOf', 'Packages.java.lang.Integer.valueOf("1")'],
    ['UUID', 'Packages.java.util.UUID.randomUUID()'],
    ['MessageDigest', 'Packages.java.security.MessageDigest.getInstance("MD5")'],
    ['BigInteger', 'Packages.java.math.BigInteger.valueOf(1)'],
    ['io.BufferedReader', 'new Packages.java.io.BufferedReader(r)'],
    ['zip.GZIPInputStream', 'new Packages.java.util.zip.GZIPInputStream(is)'],
    ['SecureRandom', 'new Packages.java.security.SecureRandom()'],
    ['StringBuilder', 'new Packages.java.lang.StringBuilder()'],
    ['URL', 'new Packages.java.net.URL("http://x")'],
    ['Charset', 'Packages.java.nio.charset.Charset.forName("UTF-8")'],
    ['javax.crypto', 'Packages.javax.crypto.Cipher.getInstance("AES")'],
    ['Arrays.copyOfRange', 'Packages.java.util.Arrays.copyOfRange(b, 0, 4)'],
    ['Base64.getUrlEncoder', 'Packages.java.util.Base64.getUrlEncoder().encodeToString(b)'],
    ['hutool md5', 'Packages.cn.hutool.crypto.digest.DigestUtil.md5Hex(v)'],
    ['kazusa', 'new Packages.io.legato.kazusa.utils.TimeoutCancellationException()'],
  ];
  for (const [label, code] of mayGoWorker) {
    assert.equal(needsJavaBridgeL1(code), false, `${label} 应放去 worker`);
  }
});


test('③ 硬桥（JavaImporter / Bitmap*）必须留 L1，与 Packages 无关', () => {
  assert.equal(needsJavaBridgeL1('var imp = new JavaImporter(javax.crypto);'), true);
  assert.equal(needsJavaBridgeL1('BitmapFactory.decodeByteArray(b, 0, b.length)'), true);
  assert.equal(needsJavaBridgeL1('new Canvas(100, 100)'), true);
});

test('④ ★ 混合时必须留 L1（防空转：不能因为看见 Thread/System 就整体放行）', () => {
  // #501：Thread/javax.crypto/HashMap 现在都放行了 ⇒ 混合用例改用「已覆盖 + 硬桥」组合
  assert.equal(
    needsJavaBridgeL1('Packages.java.lang.Thread.sleep(100)\nvar imp = new JavaImporter(javax.crypto)'),
    true,
  );
  assert.equal(needsJavaBridgeL1('Packages.java.lang.System.lineSeparator()\nvar x = new Packages.java.util.HashMap()'), false);
});

test('⑤ 完全不用 Java 桥 ⇒ 不进 L1（否则判定退化成「永远 L1」）', () => {
  assert.equal(needsJavaBridgeL1('var s = java.ajax(url); JSON.parse(s)'), false);
  assert.equal(needsJavaBridgeL1('result.match(/\\d+/)'), false);
  assert.equal(needsJavaBridgeL1(''), false);
});

test('⑥ 防空转：必须**同时**存在 true 与 false 两类结果', () => {
  // #503：java.* / javax.crypto.* 均已放行 ⇒ 用硬桥（Bitmap）作 true 侧
  const results = new Set([
    needsJavaBridgeL1('Packages.java.lang.Thread.sleep(1)'),
    needsJavaBridgeL1('Packages.android.graphics.Bitmap.createBitmap(1, 1)'),
  ]);
  assert.equal(results.size, 2, '判定退化成常量了（要么全 L1、要么全 worker）');
});

test('⑦ 旧正则 `JAVA_BRIDGE_RE` 仍然把 Thread 判成「要 L1」—— 这正是本类要修掉的差异', () => {
  // 这条断言的作用是**锁住差异本身**：若哪天有人把判定改回直接用 JAVA_BRIDGE_RE，
  // 或者把 JAVA_BRIDGE_RE 也一起放宽（那会让 javax.crypto 这类失去保护），这里会立刻红。
  assert.equal(JAVA_BRIDGE_RE.test('Packages.java.lang.Thread.sleep(1000)'), true);
  assert.equal(needsJavaBridgeL1('Packages.java.lang.Thread.sleep(1000)'), false);
});
