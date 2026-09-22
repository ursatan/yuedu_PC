/**
 * 独阅读网 `缺少参数` 的最后一层：**请求体是否需要百分号编码**。
 *
 * form-urlencoded 语义下 `+` 会被解码成空格 ⇒ 若把 base64 **原样**放进 body，
 * 站点解出来的密文就是坏的（表现为 AES 解不开 → 返回「缺少参数」）。
 * 这里用**同一个明文**分别发「原始 base64」与「encodeURIComponent(base64)」两种 body 对照。
 */
import { createHash, createCipheriv, createDecipheriv, randomUUID } from 'node:crypto';

const SECRET = 'Gnzg4OfHHp103jx8ebG82gA8VPJZnLTk';
const SIGN = '02ebc876b59abf1294791faf89cf04d7';
const iv = Buffer.alloc(16, 0);
const key = createHash('sha256').update(SECRET, 'utf8').digest();

const enc = (obj) => {
  const c = createCipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]).toString('base64');
};
const dec = (b64) => {
  try {
    const d = createDecipheriv('aes-256-cbc', key, iv);
    return Buffer.concat([d.update(Buffer.from(b64, 'base64')), d.final()]).toString('utf8');
  } catch (e) {
    return '(解密失败 ' + e.message + ')';
  }
};

// 同一个明文（与源 _URL 的 searchParams 同构）
const payload = { uuid: 'android' + randomUUID(), app_signature_md5: SIGN, app_version: '1.4.4', channel: 'Common' };
const b64 = enc(payload);
console.log('base64 =', b64);
console.log('含 + :', b64.includes('+'), '| 含 / :', b64.includes('/'), '| 含 = :', b64.includes('='));

const cases = [
  ['原始 base64（不编码）', 'secret_content=' + b64],
  ['encodeURIComponent(base64)', 'secret_content=' + encodeURIComponent(b64)],
  ['仅编码 + 与 =', 'secret_content=' + b64.replace(/\+/g, '%2B').replace(/=/g, '%3D')],
];

for (const [label, body] of cases) {
  const r = await fetch('https://app.cddaoyue.cn/signup/auto_reg', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Android' },
    body,
    signal: AbortSignal.timeout(20_000),
  });
  const t = await r.text();
  console.log(label.padEnd(30) + ' → HTTP ' + r.status + ' len=' + t.length + ' | ' + dec(t).slice(0, 120));
}
