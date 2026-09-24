/**
 * 禁漫天堂站点侧对照：直接抓 `/albums`（引擎日志里实际请求的 URL），
 * 统计源规则里用到的选择器在**真实页面**上的命中数。
 *
 * 目的：把「引擎解析不动」与「站点改版导致选择器失效」分开 —— 不猜。
 * 用法：node tmp/probe-jm-site.mjs
 */
import { readFileSync } from 'node:fs';

const raw = JSON.parse(readFileSync('data/sources/book-482/https___jmcomicui.net.json', 'utf8'));
const headers = {
  ...JSON.parse(raw.header),
  Cookie: process.env.JM_COOKIE ?? '',
};
delete headers.Cookie;

const url = process.env.U ?? 'https://comic18j-hbd.space/albums';
console.log('抓取', url);
const r = await fetch(url, { headers, signal: AbortSignal.timeout(40_000), redirect: 'follow' });
const html = await r.text();
console.log('HTTP', r.status, '| 长度', html.length, '| 最终 URL', r.url);

// 源里出现过的候选容器/条目类名（ruleSearch.bookList + explore 分组 list）
const probes = [
  'list-col', 'list-item', 'thumb-overlay', 'thumb-overlay-guess_likes',
  'list-col-1', 'list-col-2', 'cover', 'title-truncate', 'reading', 'btn-toolbar',
  'novel-content', 'row thumb-overlay-albums', 'a[href*="/album/"]',
];
console.log('\n--- 类名/结构出现次数 ---');
for (const p of probes) {
  const n = html.split(p).length - 1;
  console.log(`${p.padEnd(34)} ${n}`);
}

// 真实条目长什么样：找第一个指向 /album/ 的链接
const m = html.match(/<a[^>]+href="([^"]*\/album\/[^"]*)"[^>]*>/i);
console.log('\n--- 第一个 /album/ 链接 ---');
console.log(m ? m[0].slice(0, 300) : '（页面里没有 /album/ 链接）');

// 该链接所在的外层 div class（判断条目容器类名是否与规则一致）
if (m) {
  const i = html.indexOf(m[0]);
  const outer = html.slice(Math.max(0, i - 600), i + 200);
  const classes = [...outer.matchAll(/class="([^"]+)"/g)].map((x) => x[1]);
  console.log('\n--- 其上下文 class 序列（后 8 个）---');
  console.log(classes.slice(-8).join(' | '));
  console.log('\n--- 上下文片段 ---');
  console.log(outer.replace(/\s+/g, ' ').slice(-500));
}

// 页面是不是「验证/公告页」而非列表页
console.log('\n--- 首 300 字（判断是否列表页） ---');
console.log(html.slice(0, 300).replace(/\s+/g, ' '));
