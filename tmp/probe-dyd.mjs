/**
 * 独阅读网 `缺少参数` 定位：`/signup/auto_reg` 的 `secret_content` 到底该长什么样。
 *
 * 源 jsLib：body = `secret_content=${AES-256-CBC(JSON.stringify(params), key=sha256(secretKey), iv=16×0)}`
 *   · key = SHA-256(secretKey) 的 **原始 32 字节**（`java.hexDecodeToByteArray(java.digestHex(secretKey,"SHA-256"))`）
 *   · PKCS5Padding，base64 输出
 * 这里手工按此重算并对比站点响应；顺带试「明文 JSON 直发」与「少/多字段」几种组合，
 * 判断失败到底在**我们的加密/请求形态**，还是**站点侧要求变了**。
 */
import { createHash, createCipheriv, createDecipheriv, randomUUID } from 'node:crypto';

const BASE = 'https://app.cddaoyue.cn';
const UA = 'Android';
const SECRET = 'Gnzg4OfHHp103jx8ebG82gA8VPJZnLTk';
const SIGN = '02ebc876b59abf1294791faf89cf04d7';
const VER = '1.4.4';

const key = createHash('sha256').update(SECRET, 'utf8').digest(); // 32 字节
const iv = Buffer.alloc(16, 0);

function enc(obj) {
  const c = createCipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]).toString('base64');
}
function dec(b64) {
  try {
    const d = createDecipheriv('aes-256-cbc', key, iv);
    return Buffer.concat([d.update(Buffer.from(b64, 'base64')), d.final()]).toString('utf8');
  } catch (e) {
    return `(解密失败: ${e.message})`;
  }
}

const uuid = 'android' + randomUUID();
const cases = [
  ['完整（uuid+sign+ver+channel）', { uuid, app_signature_md5: SIGN, app_version: VER, channel: 'Common' }],
  ['只有 uuid', { uuid }],
  ['uuid+sign+ver（无 channel）', { uuid, app_signature_md5: SIGN, app_version: VER }],
];

for (const [label, obj] of cases) {
  const body = 'secret_content=' + encodeURIComponent(enc(obj));
  const r = await fetch(`${BASE}/signup/auto_reg`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA },
    body,
    signal: AbortSignal.timeout(20_000),
  });
  const txt = await r.text();
  const plain = dec(txt);
  console.log(`${label.padEnd(30)} → HTTP ${r.status} | 响应 ${txt.length} 字符`);
  console.log(`   解密原文: ${plain.slice(0, 260)}`);
}

// 对照：明文 JSON 直发（看站点是否只认 secret_content）
const rp = await fetch(`${BASE}/signup/auto_reg`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA },
  body: 'uuid=android' + randomUUID(),
  signal: AbortSignal.timeout(20_000),
});
console.log(`\n明文 uuid（无加密）            → HTTP ${rp.status} | ${(await rp.text()).slice(0, 160)}`);
