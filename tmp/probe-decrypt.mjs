/**
 * 直接用 Node 复现全免漫画的解密链：验证「站点数据」本身是否可解，
 * 以此判断失败点是 站点/数据 还是 我们的 java.aesBase64DecodeToString 桥。
 */
import { createDecipheriv, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = join(process.cwd(), 'apps', 'desktop', 'book-482');
const raw = JSON.parse(readFileSync(join(DIR, 'https___api-cdn.kaimanhua.com_.json'), 'utf-8'));
const SID = raw.bookSourceUrl;

// 复刻源里的签名：t = 固定串拼接，sign = md5(t)
const t = '/comic-api/v2/comic/getcomicdatacomic_id=86351&client-type=android&productname=qmmh&client-channel=xiaomi&platformname=android&client-version=1.4.8erciyuan2020';
const sign = createHash('md5').update(t).digest('hex');

const url = 'https://api-cdn.kaimanhua.com/comic-api/v2/comic/getcomicdata?comic_id=86351&client-type=android&productname=qmmh&client-channel=xiaomi&platformname=android&client-version=1.4.8';
console.log('bookSourceUrl =', SID);
console.log('sign =', sign);

const r = await fetch(url, { headers: { 'User-Agent': 'okhttp/4.9.1', 'm-request-id': sign }, redirect: 'follow' });
const body = await r.text();
console.log('HTTP', r.status, 'len=', body.length);
let j;
try { j = JSON.parse(body); } catch (e) { console.log('响应不是 JSON：', body.slice(0, 200)); process.exit(0); }
console.log('顶层键 =', Object.keys(j).join(','));
const data = j.data;
console.log('typeof data =', typeof data, '| 长度 =', typeof data === 'string' ? data.length : '(非字符串)');
if (typeof data === 'string') {
  const cleaned = data.replace(/arsadata/, '');
  console.log('去掉 arsadata 后长度 =', cleaned.length, '| 前 40 =', JSON.stringify(cleaned.slice(0, 40)));
  for (const [label, buf] of [['base64 解码', Buffer.from(cleaned, 'base64')]]) {
    console.log(`${label}: ${buf.length} 字节`);
    try {
      const d = createDecipheriv('aes-128-cbc', Buffer.from('4548ded8c9e02690', 'utf-8'), Buffer.from('1992360ee9bc4f8f', 'utf-8'));
      const out = Buffer.concat([d.update(buf), d.final()]).toString('utf-8');
      console.log(`  ✅ 解密成功 ${out.length} 字节`);
      console.log('  明文前 200：', out.slice(0, 200));
      try {
        const p = JSON.parse(out);
        console.log('  明文是 JSON，键 =', Object.keys(p).join(','));
        if (Array.isArray(p.chapters)) console.log('  chapters 数 =', p.chapters.length, '| 首项键 =', Object.keys(p.chapters[0] ?? {}).join(','));
      } catch { console.log('  （明文不是 JSON）'); }
    } catch (e) {
      console.log('  ❌ 解密失败：', String(e.message).slice(0, 120));
    }
  }
} else {
  console.log('data 不是字符串，直接打印：', JSON.stringify(data).slice(0, 400));
}
