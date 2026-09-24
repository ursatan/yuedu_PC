/**
 * 禁漫天堂详情页：**多次抓取**（站点存在反爬/限流，长度会在 ~1KB 与 ~430KB 间跳变），
 * 只在拿到「真页面」时统计目录选择器命中，避免拿拦截页得出假结论。
 *
 * 用法：node tmp/probe-jm-site2.mjs
 */
import { readFileSync } from 'node:fs';

const raw = JSON.parse(readFileSync('data/sources/book-482/https___jmcomicui.net.json', 'utf8'));
const headers = { ...JSON.parse(raw.header) };
if (process.env.JM_COOKIE) headers.Cookie = process.env.JM_COOKIE;
const urls = (process.env.U ?? 'https://comic18j-hbd.space/album/303036').split(',');

for (const url of urls) {
  console.log(`\n${'='.repeat(70)}\n${url}\n${'='.repeat(70)}`);
  let html = '';
  for (let attempt = 1; attempt <= 5; attempt++) {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(40_000), redirect: 'follow' });
    const t = await r.text();
    console.log(`尝试 ${attempt}: HTTP ${r.status} len=${t.length}`);
    if (t.length > 20_000) {
      html = t;
      break;
    }
    console.log('   ↳ 短响应（疑似拦截页）：', t.replace(/\s+/g, ' ').slice(0, 200));
    await new Promise((res) => setTimeout(res, 2500));
  }
  if (!html) {
    console.log('★ 5 次都没拿到真页面 —— 站点侧限流，无法在此环境下判定（需换环境/带 Cookie 重试）');
    continue;
  }
  console.log('\n--- 目录相关选择器命中数（真页面）---');
  for (const p of ['btn-toolbar', 'reading', 'episode', 'chapter', 'scramble', 'img-responsive', 'data-original', 'load_img', 'li id=']) {
    console.log(`${p.padEnd(18)} ${html.split(p).length - 1}`);
  }
  console.log('\n--- `reading` 全部上下文 ---');
  let i = 0;
  let n = 0;
  while ((i = html.indexOf('reading', i)) >= 0 && n < 6) {
    console.log(`[${n}] ${html.slice(Math.max(0, i - 200), i + 160).replace(/\s+/g, ' ')}`);
    i += 7;
    n += 1;
  }
  console.log('\n--- 章节/图片容器候选（在真页面里）---');
  for (const k of ['class="episode', 'id="episode', 'class="chapter', 'class="list-col', 'thumb-overlay', 'href="/photo/', '/photo/']) {
    console.log(`${k.padEnd(22)} ${html.split(k).length - 1}`);
  }
}
