/**
 * 扫描韩漫分类的多个作品，找出**真正的多话作品**（用户说「韩漫多数是多章回」）。
 *
 * 为什么需要：单个作品（302227）在静态与渲染两种抓取下都只有 1 个 `.reading`、
 * 没有任何章节容器 ⇒ 无法区分「站点改版」与「这个作品本来就只有 1 话」。
 * 必须先在**多话作品**上复现「目录只剩一章」，结论才站得住。
 *
 * 用法：node tmp/probe-jm-scan.mjs [扫描个数=15]
 */
import { readFileSync } from 'node:fs';

const N = Number(process.argv[2] ?? 15);
const raw = JSON.parse(readFileSync('data/sources/book-482/https___jmcomicui.net.json', 'utf8'));
const cookie = JSON.parse(readFileSync('data/cookies.json', 'utf8'))['https___jmcomicui.net'] ?? '';
const headers = { ...JSON.parse(raw.header), ...(cookie ? { Cookie: cookie } : {}) };
const SITE = 'https://comic18j-hbd.space';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function grab(url, minLen = 20_000) {
  for (let i = 1; i <= 5; i++) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(35_000), redirect: 'follow' });
      const t = await r.text();
      if (t.length >= minLen) return t;
      await sleep(2000);
    } catch {
      await sleep(1800);
    }
  }
  return '';
}

const listHtml = await grab(`${SITE}/albums/hanman?o=mr&page=1`);
if (!listHtml) {
  console.log('列表页取不到真页面');
  process.exit(1);
}
const hrefs = [...new Set([...listHtml.matchAll(/href="(\/album\/\d+(?:[/?"][^"]*)?)"/g)].map((m) => m[1]))];
console.log(`列表页作品链接 ${hrefs.length} 个，逐个扫描前 ${N} 个：\n`);
console.log('  相册 id      /photo:  話   episode  btn-toolbar  判读');
console.log('  ' + '-'.repeat(72));

const multi = [];
for (const href of hrefs.slice(0, N)) {
  const id = /\/album\/(\d+)/.exec(href)[1];
  const html = await grab(`${SITE}${href}`);
  if (!html) {
    console.log(`  ${id.padEnd(11)} —（取不到真页面）`);
    continue;
  }
  const c = (s) => html.split(s).length - 1;
  const photoLinks = new Set([...html.matchAll(/href="(\/photo\/[^"]+)"/g)].map((m) => m[1])).size;
  // 章节名特征：`<a ...><small>第N話</small>` 或 `<li><a href="/photo/...">第N話`
  const chapterNames = [...html.matchAll(/<a[^>]*href="\/photo\/[^"]*"[^>]*>\s*(?:<small[^>]*>)?\s*(第\s*\d+\s*[話话][^<]*)/g)].map((m) => m[1].trim());
  const verdict = photoLinks > 3 || chapterNames.length > 1 ? '★ 多话' : (c('episode') > 0 ? '有 episode 字样' : '单话/无列表');
  console.log(`  ${id.padEnd(11)} ${String(photoLinks).padEnd(8)} ${String(c('話')).padEnd(4)} ${String(c('episode')).padEnd(8)} ${String(c('btn-toolbar')).padEnd(11)} ${verdict}`);
  if (verdict.startsWith('★') || c('episode') > 3) multi.push({ id, href, chapterNames: chapterNames.slice(0, 6) });
}

console.log('\n=== 候选多话作品 ===');
for (const m of multi) console.log(`  ${m.id}  ${m.href}  章节名样本=${JSON.stringify(m.chapterNames)}`);
if (!multi.length) console.log('  （没找到多话特征的作品 —— 说明该分类当前页面普遍不含章节列表）');
