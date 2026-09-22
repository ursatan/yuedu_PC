/**
 * 宜搜小说正文「非法身份」定位：签名 (snk) 到底用**原始章节名**还是**URL 编码后**的名字算？
 *
 * 背景：`ruleContent.content` = `<js>…java.ajax(url)</js>$.content<js>…AES…</js>`，
 * 站点回 `{"errorlog":"非法身份","success":false}`。签名对象是 md5(一整串参数 + key)，
 * 其中含 `chapter_name=<名>`。若我们传给脚本的 baseUrl 已经是 URL 编码形态，
 * 脚本算出的 snk 就会与站点（解码后重算）不一致。
 */
import { createHash } from 'node:crypto';

const UA = 'esbook android 5.8.5';
const KEY = 'EaSoU0517+PuBlIsHkEy-JRKKOWTUNZCNTWY-';
const gid = '100659727';
const nid = '659727';
const SES = '153F4EEE16F56A43FD63ZD21B866413ED9BE044EFB876A115C62DBED82EE4C824D';
const PUSH = '7b4aaf1210a5bdbac3cea26d5030a419';
const UDID = '3d3ec742930b635fc4c61f0575dbc4d2939edbe2';
const RAW = '第一章：剑神山传闻';

const md5 = (s) => createHash('md5').update(s, 'utf8').digest('hex').toUpperCase();

function build(nameForSign, nameInUrl, t) {
  const signStr =
    'a=1&ac=999&appType=0&appid=10001&appverion=508500&autoBuy=0&bidType=0&birt=1706674841000' +
    '&ch=blf1298_10928_001&chType=6&chapter_name=' + nameForSign +
    '&cid=eef_easou_book&dzh=1&gender=1&gid=' + gid + '&gsort=0&instId=' + t + '&instime=' + t +
    '&nid=' + nid + '&os=android&pr=-1.0&ptype=5&pushid=' + PUSH + '&recSw=1&rtype=2&scp=0' +
    '&sequence=1&session_id=' + SES + '&sgsort=0&sort=1&tm=0&udid=' + UDID +
    '&userInitPay=3&utype=0&vm=5.8.5&key=' + KEY;
  const snk = md5(signStr);
  const url =
    'https://api.ieasou.com/api/bookapp/chargeChapter.m?a=1&autoBuy=0&cid=eef_easou_book&vm=5.8.5' +
    '&os=android&udid=' + UDID + '&appverion=508500&ch=blf1298_10928_001&session_id=' + SES +
    '&dzh=1&scp=0&appid=10001&utype=0&rtype=2&pushid=' + PUSH + '&ptype=5&gender=1' +
    '&userInitPay=3&birt=1706674841000&instime=' + t + '&instId=' + t + '&chType=6&bidType=0' +
    '&recSw=1&appType=0&pr=-1.0&tm=0&ac=999&gid=' + gid + '&nid=' + nid + '&sort=1&gsort=0' +
    '&sgsort=0&sequence=1&chapter_name=' + nameInUrl + '&snk=' + snk;
  return { url, snk };
}

const t = String(Math.round(Date.now()));
const cases = [
  ['sign=原始名, url=原始名', RAW, RAW],
  ['sign=原始名, url=编码名', RAW, encodeURIComponent(RAW)],
  ['sign=编码名, url=编码名', encodeURIComponent(RAW), encodeURIComponent(RAW)],
];

for (const [label, forSign, inUrl] of cases) {
  const { url, snk } = build(forSign, inUrl, t);
  try {
    const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
    const txt = await r.text();
    console.log(`${label.padEnd(26)} → HTTP ${r.status} len=${txt.length} | snk=${snk.slice(0, 10)}… | ${txt.slice(0, 120)}`);
  } catch (e) {
    console.log(`${label.padEnd(26)} → 失败 ${e.message.slice(0, 60)}`);
  }
}

// 额外：第一条 chapterUrl（未签名）在站点侧 http=403，看它是否有别的语义
const plain = 'https://api.ieasou.com/api/bookapp/chargeChapter.m?gid=' + gid + '&nid=' + nid + '&sort=1&chapter_name=' + encodeURIComponent(RAW);
const pr = await fetch(plain, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
console.log(`\n未签名 URL（源里 Toc.chapterUrl 模板） → HTTP ${pr.status} | ${(await pr.text()).slice(0, 120)}`);
