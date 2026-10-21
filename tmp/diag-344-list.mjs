// #344 诊断：厂长资源/次元小镇 列表 SELECTOR_MISS@parse 真因
// 真数据：拉真实分类页 → 跑真 ruleArticles（经 normalizeCssBody 语义）→ 打印元素数
import { readFileSync } from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

async function get(url, referer) {
  let last = '';
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml', 'accept-language': 'zh-CN,zh;q=0.9', ...(referer ? { referer } : {}) } });
      const t = await r.text();
      console.log(`[get] ${r.status} len=${t.length} ${url}`);
      if (r.status === 200 && t.length > 500) return t;
      last = `${r.status}/${t.length}`;
    } catch (e) { last = String(e); console.log('[get] err', String(e)); }
    await new Promise((s) => setTimeout(s, 2500 * (i + 1)));
  }
  console.log('[get] 放弃', last); return '';
}

const { jsoupSelect } = await import('../packages/core/src/selector/jsoup-select.ts').catch(() => import('../packages/core/src/selector/jsoup-select.js'));

const jobs = [
  { name: '厂长资源', url: 'https://www.cz4k.com/zuixindianying/page/1', referer: 'https://www.cz4k.com/', sel: '.bt_img ul li' },
  { name: '次元小镇', url: 'https://dimtown.com/vip-illustration/page/1', referer: 'https://dimtown.com/', sel: '.kzpost-data' },
];

for (const j of jobs) {
  console.log('\n===== ' + j.name + ' =====');
  const html = await get(j.url, j.referer);
  if (!html) { console.log('  拉取失败'); continue; }
  const out = jsoupSelect(html, j.sel);
  console.log(`  selector ${JSON.stringify(j.sel)} → ${out.length} 个元素`);
  if (out.length) {
    for (const e of out.slice(0, 3)) console.log('    -', JSON.stringify(String(e.outerHTML ?? '').slice(0, 120)));
  } else {
    // 找替代探测：页面里有没有 bt_img / kzpost
    const probe = j.sel.includes('bt_img') ? 'bt_img' : 'kzpost';
    const hits = (html.match(new RegExp(probe, 'g')) || []).length;
    console.log(`  页面里 "${probe}" 出现 ${hits} 次`);
    // 打印含该词的一小段
    const idx = html.indexOf(probe);
    if (idx >= 0) console.log('  上下文:', JSON.stringify(html.slice(Math.max(0, idx - 120), idx + 120)));
  }
}
