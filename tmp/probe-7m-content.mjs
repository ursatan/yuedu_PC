/**
 * 七猫官方正文接口「验签失败（44010120）」—— 参数形态变体试验。
 *
 * 已知：搜索 / 详情 / 目录（chapter-list）三个接口都能通，只有正文（chapter/content）被拒。
 * 本脚本按**同一份 header**（源里的那 8 个字段 + sign）逐个试参数组合，
 * 找出站点真正接受的形态 —— 不猜。
 */
import { createHash } from 'node:crypto';

const KEY = 'd3dGiJc651gSQ8w1';
const md5 = (s) => createHash('md5').update(String(s), 'utf8').digest('hex');

const srcHeaders = {
  'app-version': '80400',
  platform: 'android',
  reg: '0',
  AUTHORIZATION: '',
  'application-id': 'com.****.reader',
  'net-env': '1',
  channel: 'unknown',
  'qm-params': '',
};
const headerSign = md5(Object.keys(srcHeaders).sort().reduce((p, n) => p + n + '=' + srcHeaders[n], '') + KEY);
const headers = { ...srcHeaders, sign: headerSign, 'User-Agent': 'okhttp/3.12.0' };

const signOf = (params) => md5(Object.keys(params).sort().reduce((p, n) => p + n + '=' + params[n], '') + KEY);
const querify = (params) => Object.keys(params).map((k) => `&${k}=${encodeURIComponent(params[k])}`).join('');

const BOOK = '203436';
const CID = '630355';
const CMD5 = '90f43448748605081e66e4b790341c19';
const IMEI = '2937357107';

const ENGINE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const COOKIE = 'acw_tc=3ccdc17517898703785096277e916172cbb31dcdedb24141eb826e05e7bdce';

const variants = [
  ['① 原样：id+chapterId', 'https://api-ks.wtzw.com/api/v1/chapter/content', { id: BOOK, chapterId: CID }],
  ['② +imei_ip', 'https://api-ks.wtzw.com/api/v1/chapter/content', { id: BOOK, chapterId: CID, imei_ip: IMEI }],
  ['③ 换 host → api-bc', 'https://api-bc.wtzw.com/api/v1/chapter/content', { id: BOOK, chapterId: CID }],
  ['④ chapterId=content_md5', 'https://api-ks.wtzw.com/api/v1/chapter/content', { id: BOOK, chapterId: CMD5 }],
  ['⑤ 不签名（看是否拦得更早）', 'https://api-ks.wtzw.com/api/v1/chapter/content', { id: BOOK, chapterId: CID, sign: 'x' }],
  ['⑥ 对照：chapter-list（已知可用）', 'https://api-ks.wtzw.com/api/v1/chapter/chapter-list', { id: BOOK }],
  ['⑦ 原样 +引擎UA', 'https://api-ks.wtzw.com/api/v1/chapter/content', { id: BOOK, chapterId: CID }],
  ['⑧ 原样 +引擎UA +Cookie', 'https://api-ks.wtzw.com/api/v1/chapter/content', { id: BOOK, chapterId: CID }],
  ['⑨ 原样 +Cookie', 'https://api-ks.wtzw.com/api/v1/chapter/content', { id: BOOK, chapterId: CID }],
  ['⑩ 原样 -两个空值头（curl 行为）', 'https://api-ks.wtzw.com/api/v1/chapter/content', { id: BOOK, chapterId: CID }],
];

for (const [label, base, params] of variants) {
  const withSign = { ...params };
  if (label.startsWith('⑤') === false) withSign.sign = signOf(params);
  const url = `${base}?${querify(withSign)}`;
  // 复现引擎那次请求的头：UA 换成引擎默认、并按需带 Cookie
  const h = { ...headers };
  if (label.includes('+引擎UA')) h['User-Agent'] = ENGINE_UA;
  if (label.includes('+Cookie')) h.Cookie = COOKIE;
  // curl 的 `-H 'X:'` 会**删掉**该头 —— 复现这个行为，验证「空值头丢失 ⇒ 验签失败」的因果
  if (label.includes('-两个空值头')) {
    delete h.AUTHORIZATION;
    delete h['qm-params'];
  }
  try {
    const r = await fetch(url, {
      headers: h,
      signal: AbortSignal.timeout(20_000),
      ...(label.includes('不带 UA') ? {} : {}),
    });
    const t = await r.text();
    let desc = t.slice(0, 130);
    try {
      const j = JSON.parse(t);
      const err = j.errors;
      desc = err
        ? `errors.code=${err.code} title=${err.title}`
        : `顶层键=${Object.keys(j).join(',')}${j.data ? ` data键=${Object.keys(j.data).join(',')}` : ''}`;
    } catch {
      /* 保留原文 */
    }
    console.log(`${label.padEnd(30)} → HTTP ${r.status} len=${String(t.length).padStart(6)} | ${desc}`);
  } catch (e) {
    console.log(`${label.padEnd(30)} → 异常 ${String(e.message).slice(0, 60)}`);
  }
}
