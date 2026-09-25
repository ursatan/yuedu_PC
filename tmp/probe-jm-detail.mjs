/**
 * 禁漫天堂「目录只剩一章」重查（用户确认是**回归**，不是站点改版）。
 *
 * 上一轮的取证漏洞：只抓了 `/album/303036` 的原始 HTML 就下结论，**从未跑过 detail/toc**。
 * 本探针把三件事一次做全：
 *   ① 从韩漫分类拿**多章回**作品；② 带源 Cookie 抓详情页，统计多章结构是否存在；
 *   ③ 打印章节区的真实 HTML 片段（判定选择器是否失配 / 结构是否变了）。
 *
 * 用法：node tmp/probe-jm-detail.mjs
 */
import { readFileSync } from 'node:fs';

const raw = JSON.parse(readFileSync('data/sources/book-482/https___jmcomicui.net.json', 'utf8'));
const cookie = JSON.parse(readFileSync('data/cookies.json', 'utf8'))['https___jmcomicui.net'] ?? '';
const headers = { ...JSON.parse(raw.header), ...(cookie ? { Cookie: cookie } : {}) };
const SITE = 'https://comic18j-hbd.space';

async function grab(url, minLen = 20_000) {
  for (let i = 1; i <= 6; i++) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(40_000), redirect: 'follow' });
      const t = await r.text();
      if (t.length >= minLen) return { ok: true, html: t, status: r.status, len: t.length };
      if (i === 1) console.log(`   ↳ 短响应 ${t.length}（疑似拦截页），重试…`);
      await new Promise((s) => setTimeout(s, 2500));
      if (i === 6) return { ok: false, html: t, status: r.status, len: t.length };
    } catch (e) {
      console.log(`   ↳ 第 ${i} 次失败：${String(e.message).slice(0, 80)}`);
      await new Promise((s) => setTimeout(s, 2000));
    }
  }
  return { ok: false, html: '', status: 0, len: 0 };
}

// ---- ① 韩漫列表 → 作品 id ----
console.log('=== ① 韩漫分类列表 ===');
const list = await grab(`${SITE}/albums/hanman?o=mr&page=1`);
console.log('列表页:', list.status, 'len=', list.len, list.ok ? '✅' : '❌ 未取到真页面');
// ⚠️ 作品链接是 `/album/{id}/{slug}`（带 slug）—— 早期正则 `/album/(\d+)"` 要求 id 后直接是引号，
// 于是 80 个作品只匹配到 1 个。必须容忍 slug。
const ids = [...new Set([...list.html.matchAll(/href="\/album\/(\d+)(?:[/?"][^"]*)?"/g)].map((m) => m[1]))];
console.log(`提取到 ${ids.length} 个 album id：`, ids.slice(0, 12).join(', '));

// 列表页链接模式分布 —— 只提取到 1 个 id 说明作品链接形态可能变了，先看清真实形态
{
  const pats = new Map();
  for (const m of list.html.matchAll(/href="([^"]{1,120})"/g)) {
    const p = m[1].replace(/\/\d+/g, '/{n}').replace(/\?.*$/, '').replace(/#.*$/, '');
    pats.set(p, (pats.get(p) ?? 0) + 1);
  }
  console.log('--- 列表页 href 模式 Top 18 ---');
  [...pats.entries()].sort((a, b) => b[1] - a[1]).slice(0, 18).forEach(([p, n]) => console.log(`   ${String(n).padStart(4)}  ${p}`));
  console.log('--- 列表页结构关键词 ---');
  for (const k of ['list-col', 'thumb-overlay', 'list-item', 'title-truncate', 'data-original', 'load_img', 'class="cover', 'album_id', 'photos/']) {
    console.log(`   ${k.padEnd(20)} ${list.html.split(k).length - 1}`);
  }
  const i = list.html.indexOf('list-col');
  if (i > 0) {
    console.log('--- 首个 list-col 上下文 ---');
    console.log('   ', list.html.slice(Math.max(0, i - 300), i + 700).replace(/\s+/g, ' '));
  }
}

// ---- ② 逐个作品详情页统计 ----
const probe = process.env.ID ? [process.env.ID] : ids.slice(0, 5);
for (const id of probe) {
  const url = `${SITE}/album/${id}`;
  console.log(`\n=== ② 作品 ${id} ===`);
  const d = await grab(url);
  if (!d.ok) {
    console.log('  ❌ 未取到真页面（len=', d.len, '）');
    continue;
  }
  const count = (s) => d.html.split(s).length - 1;
  console.log('  页面 len=', d.len);
  for (const k of ['btn-toolbar', 'reading', 'id="episode"', 'class="episode', 'episode', 'thumb-overlay-albums', 'thumb-overlay', 'list-col', 'data-original', '第', '話', '话', 'load_img']) {
    console.log(`   ${k.padEnd(22)} ${count(k)}`);
  }
  const photoLinks = [...new Set([...d.html.matchAll(/href="(\/photo\/[^"]+)"/g)].map((m) => m[1]))];
  console.log(`  → /photo/ 链接数（去重）= ${photoLinks.length}`, photoLinks.slice(0, 4).join(' | '));
  const chapterLike = [...new Set([...d.html.matchAll(/<a[^>]+href="(\/photo\/[^"]+)"[^>]*>([^<]{0,40})<\/a>/g)].map((m) => `${m[2].trim()} → ${m[1]}`))];
  console.log('  → /photo/ 锚文本样本:');
  chapterLike.slice(0, 8).forEach((x) => console.log('      ·', x));
  // 第一个 /photo/ 链接的上下文（判断容器类名）
  const i = d.html.indexOf('/photo/');
  if (i > 0) {
    console.log('  → 首个 /photo/ 上下文:');
    console.log('     ', d.html.slice(Math.max(0, i - 450), i + 200).replace(/\s+/g, ' '));
  }
}
