/**
 * jsLib 顶层声明的可见性探针（③ 独阅读网 `缺少参数` 的根因判定）。
 *
 * 站点实测结论（先做的外部取证）：
 *   · 正确 AES key（sha256(secretKey)）+ **任意参数组合** → `{"code":"100000",…}` 成功
 *   · **错误 key**（把 secretKey 当 undefined 处理） → `{"code":"200001","tip":"缺少参数"}`，88 字符
 * 而引擎拿到的正是 88 字符那条 ⇒ `secretKey` 在沙箱里是 undefined。
 *
 * 本探针把 jsLib 原样喂给求值器，逐项打印顶层声明的可见性 + `_URL()` 的实际产出，
 * 并**解密**其结果，直接判定「key 错」还是「参数缺」。
 *
 * 用法：pnpm exec tsx tmp/probe-jslib-scope.mts
 */
import { readFileSync } from 'node:fs';
import { createHash, createDecipheriv } from 'node:crypto';

const { createJsEvaluator, createHybridJsEvaluator } = await import('../packages/core/src/selector/js');
const { createVariableStore, createWorkerSandboxPool } = await import('../packages/core/src/index');

const raw = JSON.parse(readFileSync('data/sources/book-482/https___app.cddaoyue.cn.json', 'utf8')) as Record<string, unknown>;
const lib = String(raw['jsLib'] ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
console.log('jsLib 行数:', lib.split('\n').length);

/** 用固定 key 解密站点响应，判定「key 错」还是「参数缺」 */
function dec(b64: string): string {
  const key = createHash('sha256').update('Gnzg4OfHHp103jx8ebG82gA8VPJZnLTk', 'utf8').digest();
  try {
    const d = createDecipheriv('aes-256-cbc', key, Buffer.alloc(16, 0));
    return Buffer.concat([d.update(Buffer.from(b64, 'base64')), d.final()]).toString('utf8');
  } catch (e) {
    return '(解密失败 ' + (e as Error).message + ')';
  }
}

import { createCipheriv as _cipher } from 'node:crypto';
/** 手工参照实现（我们自己的算法，未受沙箱影响） */
function manualEnc(obj: Record<string, unknown>): string {
  const key = createHash('sha256').update('Gnzg4OfHHp103jx8ebG82gA8VPJZnLTk', 'utf8').digest();
  const c = _cipher('aes-256-cbc', key, Buffer.alloc(16, 0));
  return Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]).toString('base64');
}
console.log('手工参照 encrypt({uuid:"android-FIXED"}) =', manualEnc({ uuid: 'android-FIXED' }));

const PROBE =
  'JSON.stringify({' +
  ' skType: typeof secretKey,' +
  ' sk: (typeof secretKey === "string") ? secretKey.slice(0, 8) : null,' +
  ' cfgType: typeof config,' +
  ' cfgVer: (typeof config === "object" && config) ? config.app_version : null,' +
  ' encType: typeof encrypt,' +
  ' getDataType: typeof getData,' +
  ' thisEncType: (function(){ try { return typeof this.encrypt; } catch(e){ return "ERR"; } })()' +
  '})';

for (const mode of ['l1', 'worker'] as const) {
  const variables = createVariableStore();
  const javaExtra: Record<string, unknown> = {};
  const opts: Record<string, unknown> = {
    variables,
    javaExtra,
    lib,
    http: async () => ({ status: 200, headers: {}, body: '' }),
  };
  if (mode === 'worker') opts['pool'] = createWorkerSandboxPool({ size: 1 });
  const ev = mode === 'l1' ? createJsEvaluator(opts as never) : createHybridJsEvaluator(opts as never);
  try {
    const out = await Promise.resolve(ev(PROBE, { $: '' }));
    console.log(`\n[${mode}] 可见性:`, String(out));
    const encOut = await Promise.resolve(ev('String(encrypt({uuid:"android-FIXED"}))', { $: '' }));
    const mine = manualEnc({ uuid: 'android-FIXED' });
    console.log(`[${mode}] encrypt() 输出:`, String(encOut).slice(0, 60));
    console.log(`[${mode}] 与手工参照一致:`, String(encOut) === mine ? '是 ✅' : '否 ❌');
    const dbg = await Promise.resolve(ev(
      'JSON.stringify({digestLen: java.digestHex(secretKey,"SHA-256").length, ' +
      'keyBytesLen: (java.hexDecodeToByteArray(java.digestHex(secretKey,"SHA-256"))||[]).length, ' +
      'ivLen: (java.hexDecodeToByteArray("0".repeat(32))||[]).length, ' +
      'cipherCls: String(java.createSymmetricCrypto("AES/CBC/PKCS5Padding", java.hexDecodeToByteArray(java.digestHex(secretKey,"SHA-256")), java.hexDecodeToByteArray("0".repeat(32)))) })',
      { $: '' },
    ));
    console.log(`[${mode}] 加密中间量:`, String(dbg).slice(0, 300));
  } catch (e) {
    console.log(`\n[${mode}] 探针抛错:`, (e as Error).message.slice(0, 200));
  }
}
