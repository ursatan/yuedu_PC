// #344 用 core 真选择器（selectJsoup + nodesOf 同构）跑真实页面
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
async function get(url, referer) {
  const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml', 'accept-language': 'zh-CN,zh;q=0.9', ...(referer ? { referer } : {}) } });
  const t = await r.text();
  console.log(`[get] ${r.status} len=${t.length} ${url}`);
  return { status: r.status, body: t };
}

const mod = await import('../packages/core/src/selector/jsoup-select.ts').catch((e) => { console.log('import ts fail', e.message); return null; });
const selectJsoup = mod.selectJsoup;

const jobs = [
  { name: '厂长资源', url: 'https://www.cz4k.com/zuixindianying/page/1', referer: 'https://www.cz4k.com/', sel: '.bt_img ul li', cache: 'tmp/344-cz4k.html' },
  { name: '次元小镇', url: 'https://dimtown.com/vip-illustration/page/1', referer: 'https://dimtown.com/', sel: '.kzpost-data', cache: 'tmp/344-dimtown.html' },
];
for (const j of jobs) {
  console.log('\n===== ' + j.name + ' =====');
  let html;
  if (existsSync(j.cache) && readFileSync(j.cache, 'utf-8').length > 500) html = readFileSync(j.cache, 'utf-8');
  else { const r = await get(j.url, j.referer); html = r.body; writeFileSync(j.cache, html, 'utf-8'); }
  console.log('  body len', html.length, '含 bt_img?', html.includes('bt_img'), '含 kzpost?', html.includes('kzpost'));
  const dom = new JSDOM(html);
  const root = dom.window.document.documentElement;
  let out = [];
  try { out = selectJsoup(root, j.sel); } catch (e) { console.log('  selectJsoup 抛错', e.message); }
  console.log(`  → ${out.length} 个元素`);
  if (out.length) out.slice(0,2).forEach((e)=>console.log('    ', JSON.stringify(String(e.outerHTML||'').slice(0,150))));
  else {
    const probe = j.sel.includes('bt_img') ? 'bt_img' : 'kzpost';
    const idx = html.indexOf(probe);
    console.log(`  页面含 "${probe}" 位置 ${idx}`);
    if (idx >= 0) console.log('  上下文:', JSON.stringify(html.slice(Math.max(0,idx-150), idx+150)));
  }
}
