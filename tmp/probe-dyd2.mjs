/**
 * 判别独阅读网 `缺少参数` 的来源：key 错？还是参数缺？
 * （站点已能成功解密我们的请求 → 加密没问题，所以重点在「参数是否齐全」。）
 */
import { createHash, createCipheriv, createDecipheriv, randomUUID } from 'node:crypto';

const SECRET = 'Gnzg4OfHHp103jx8ebG82gA8VPJZnLTk';
const SIGN = '02ebc876b59abf1294791faf89cf04d7';
const iv = Buffer.alloc(16, 0);

const enc = (obj, secret) => {
  const key = createHash('sha256').update(secret, 'utf8').digest();
  const c = createCipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]).toString('base64');
};
const dec = (b64) => {
  const key = createHash('sha256').update(SECRET, 'utf8').digest();
  try {
    const d = createDecipheriv('aes-256-cbc', key, iv);
    return Buffer.concat([d.update(Buffer.from(b64, 'base64')), d.final()]).toString('utf8');
  } catch (e) {
    return '(解密失败 ' + e.message + ')';
  }
};

const uuid = 'android' + randomUUID();
const cases = [
  ['正确 key + 全参数', SECRET, { uuid, app_signature_md5: SIGN, app_version: '1.4.4', channel: 'Common' }],
  ['正确 key + 只有 uuid', SECRET, { uuid }],
  ['错误 key(secretKey 丢失) + 全参数', 'undefined', { uuid, app_signature_md5: SIGN, app_version: '1.4.4', channel: 'Common' }],
  ['正确 key + 少 channel', SECRET, { uuid, app_signature_md5: SIGN, app_version: '1.4.4' }],
  ['正确 key + config 全丢(只有 uuid 且无 sign)', SECRET, { uuid, channel: 'Common' }],
];

for (const [label, secret, obj] of cases) {
  const r = await fetch('https://app.cddaoyue.cn/signup/auto_reg', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Android' },
    body: 'secret_content=' + encodeURIComponent(enc(obj, secret)),
    signal: AbortSignal.timeout(20_000),
  });
  const t = await r.text();
  console.log(label.padEnd(40) + ' → HTTP ' + r.status + ' len=' + t.length + ' | ' + dec(t).slice(0, 130));
}
