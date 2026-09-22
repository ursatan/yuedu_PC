/**
 * 离线规则探针：① 宜搜小说正文规则（把网络与规则求值**隔离**）。
 *
 * 拿真实响应体当文档，逐段验证：
 *   seg1 `<js>…java.ajax(url)</js>` → `$.content` → seg3 `<js>…DES 解密…</js>`
 * 这样能一次判定「是网络签名问题」还是「规则求值问题」，不用反复看截断日志。
 */
import { createHash } from 'node:crypto';
import { AnalyzeRule } from '../packages/core/src/selector/analyze';
import { createJsEvaluator } from '../packages/core/src/selector/js';
import { createVariableStore } from '../packages/core/src/index';
import { readFileSync } from 'node:fs';

const RAW = '第一章：剑神山传闻';
const gid = '100659727';
const nid = '659727';
const KEY = 'EaSoU0517+PuBlIsHkEy-JRKKOWTUNZCNTWY-';
const SES = '153F4EEE16F56A43FD63ZD21B866413ED9BE044EFB876A115C62DBED82EE4C824D';
const PUSH = '7b4aaf1210a5bdbac3cea26d5030a419';
const UDID = '3d3ec742930b635fc4c61f0575dbc4d2939edbe2';
const t = String(Math.round(Date.now()));
const signStr =
  'a=1&ac=999&appType=0&appid=10001&appverion=508500&autoBuy=0&bidType=0&birt=1706674841000' +
  '&ch=blf1298_10928_001&chType=6&chapter_name=' + RAW +
  '&cid=eef_easou_book&dzh=1&gender=1&gid=' + gid + '&gsort=0&instId=' + t + '&instime=' + t +
  '&nid=' + nid + '&os=android&pr=-1.0&ptype=5&pushid=' + PUSH + '&recSw=1&rtype=2&scp=0' +
  '&sequence=1&session_id=' + SES + '&sgsort=0&sort=1&tm=0&udid=' + UDID +
  '&userInitPay=3&utype=0&vm=5.8.5&key=' + KEY;
const snk = createHash('md5').update(signStr, 'utf8').digest('hex').toUpperCase();
const url =
  'https://api.ieasou.com/api/bookapp/chargeChapter.m?a=1&autoBuy=0&cid=eef_easou_book&vm=5.8.5' +
  '&os=android&udid=' + UDID + '&appverion=508500&ch=blf1298_10928_001&session_id=' + SES +
  '&dzh=1&scp=0&appid=10001&utype=0&rtype=2&pushid=' + PUSH + '&ptype=5&gender=1' +
  '&userInitPay=3&birt=1706674841000&instime=' + t + '&instId=' + t + '&chType=6&bidType=0' +
  '&recSw=1&appType=0&pr=-1.0&tm=0&ac=999&gid=' + gid + '&nid=' + nid + '&sort=1&gsort=0' +
  '&sgsort=0&sequence=1&chapter_name=' + encodeURIComponent(RAW) + '&snk=' + snk;

const resp = await (await fetch(url, { headers: { 'user-agent': 'esbook android 5.8.5' } })).text();
const body = JSON.parse(resp) as { content?: string };
console.log('响应 content 长度:', body.content ? body.content.length : '(无 content)');

// 源里的 ruleContent.content（直接从语料读取，避免抄错）
const src = JSON.parse(readFileSync('data/sources/book-482/https___api.ieasou.com.json', 'utf8')) as Record<string, unknown>;
const contentRule = String((src['ruleContent'] as Record<string, unknown>)['content'] ?? '');
console.log('规则长度:', contentRule.length, '| 段数:', contentRule.split(/<\/?js>/).length);

const variables = createVariableStore();
const javaExtra: Record<string, unknown> = {};
const jsEval = createJsEvaluator({ variables, javaExtra });
const env = { variables, javaExtra, jsEvalSync: jsEval, jsEval } as never;

// 章节 URL（源里 Toc.chapterUrl 的产物，**未签名、未编码**）—— 就是脚本 sees 的 baseUrl
const chapterUrl =
  'https://api.ieasou.com/api/bookapp/chargeChapter.m?gid=' + gid + '&nid=' + nid + '&sort=1&chapter_name=' + RAW;
console.log('模拟 baseUrl:', chapterUrl);

// ① 整条规则（文档 = 章节页响应；规则里自带 java.ajax → 会再发一次请求）
const ar = new AnalyzeRule(env).setContent(resp, chapterUrl);
const full = await ar.getString(contentRule);
console.log('\n整条规则结果长度:', full.length, '| 前 60:', JSON.stringify(full.slice(0, 60)));

// ② 只走 `$.content` 段（文档 = 同一响应）
const ar2 = new AnalyzeRule(env).setContent(resp, chapterUrl);
console.log('$.content 段长度:', ar2.syncGetString('$.content').length);

// ③ 直接调 java.aesBase64DecodeToString（模拟 seg3）
const hex = body.content ?? '';
const b64 = Buffer.from(hex, 'hex').toString('base64');
const ar3 = new AnalyzeRule(env).setContent(hex);
const dec = ar3.syncGetString(
  '<js>java.aesBase64DecodeToString(result, "EaSoUcNt", "DES/CBC/PKCS5Padding", "EaSoUcNt")</js>',
);
console.log('seg3 直接解密结果长度:', dec.length, '| 前 40:', JSON.stringify(dec.slice(0, 40)));
console.log('（base64 长度应为', b64.length, '）');
