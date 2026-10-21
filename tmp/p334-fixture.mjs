/**
 * #333 端到端（服务端真实链路）冒烟：
 *   次元小镇现对本机限流（403）⇒ 用**本地 fixture 服务**喂同一份真页面（tmp/333-page.html），
 *   走 临时实例 3811 的 /api/run ⇒ 验 server bundle 里的 jsoup 活节点链真的能出正文。
 * #334 端到端：听友FM 真 404 文章 ⇒ /api/run 返 NETWORK（服务端错误信封）。
 * ★ 一律 node:http（环境 http_proxy 会污染 fetch）。
 */
import http from 'node:http';
import { readFileSync } from 'node:fs';

const PORT = 3811;
const FIX = 3812;
const PAGE = readFileSync('tmp/333-page.html');
const RULE = readFileSync('tmp/333-rule-content.txt', 'utf8');

let pass = 0, fail = 0;
const check = (ok, msg, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}${extra ? `  ${extra}` : ''}`); };

function req(port, method, path, obj) {
  return new Promise((resolve) => {
    const data = obj == null ? null : Buffer.from(JSON.stringify(obj), 'utf8');
    const r = http.request(
      { host: '127.0.0.1', port, path, method,
        headers: data ? { 'content-type': 'application/json', 'content-length': data.length } : {} },
      (res) => { let t = ''; res.on('data', (c) => (t += c)); res.on('end', () => {
        let body = {}; try { body = JSON.parse(t); } catch { body = { __raw: t.slice(0, 300) }; }
        resolve({ status: res.statusCode ?? 0, body }); }); },
    );
    r.on('error', (e) => resolve({ status: 0, body: { __raw: String(e.message) } }));
    r.setTimeout(120000, () => r.destroy(new Error('timeout')));
    if (data) r.write(data);
    r.end();
  });
}

// ---- fixture 站点 ----
const fx = http.createServer((rq, rs) => {
  if (rq.url === '/126324.html' || rq.url === '/') {
    rs.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    rs.end(PAGE);
  } else { rs.writeHead(404); rs.end('nf'); }
});
await new Promise((r) => fx.listen(FIX, '127.0.0.1', r));

// ---- 临时源（指向 fixture）----
const imp = await req(PORT, 'POST', '/api/sources?preferred=rss', {
  sourceUrl: `http://127.0.0.1:${FIX}/`,
  sourceName: '#333 fixture 次元小镇',
  ruleArticles: 'class.kzpost-data',
  ruleContent: RULE,
});
const SID = imp.body?.id ?? '';
check(!!SID, `fixture 源导入成功`, `id=${SID} err=${String(imp.body?.error ?? '').slice(0, 120)}`);

if (SID) {
  const c = await req(PORT, 'POST', '/api/run', {
    sourceId: SID, action: 'content',
    id: JSON.stringify({ title: 't', link: `http://127.0.0.1:${FIX}/126324.html` }),
  });
  const err = String(c.body?.error ?? '');
  check(!err, `content 不再抛 doc.selectFirst is not a function`, `err=${err.slice(0, 200)}`);
  const html = String(c.body?.html ?? '');
  check(html.length > 200, `content 出正文`, `len=${html.length}`);
  check(!/暂无内容/.test(html.slice(0, 40)), `不是「暂无内容」兜底`, html.slice(0, 60).replace(/\s+/g, ' '));
  check(/<img|<p/.test(html), `正文含真实标签`, html.slice(0, 100).replace(/\s+/g, ' '));
  check(!/资源下载|会员下载|60贝壳/.test(html), `付费块已删（remove 生效）`);
  check(/zoom-img/.test(html), `attr() 设值生效（zoom-img）`);
  check(/function zoom/.test(html), `含 zoom 脚本（@html 保留 script）`);
}

// ---- ② #334 听友FM 真 404 ----
const TY = 'https___www.tingyou.fm_';
const c2 = await req(PORT, 'POST', '/api/run', {
  sourceId: TY, action: 'content',
  id: JSON.stringify({ title: 't', link: 'https://www.tingyou.fm/albums/9333527206' }),
});
const err2 = String(c2.body?.error ?? '');
const msg2 = String(c2.body?.detail?.input ?? c2.body?.detail?.rule ?? '');
check(/^NETWORK/.test(err2), `404 文章 ⇒ NETWORK（不再直出 JSON）`, `err=${err2} msg=${msg2.slice(0, 160)}`);
check(/404/.test(msg2), `错误信息带状态码`, msg2.slice(0, 160));
check(!String(c2.body?.html ?? '').includes('Page not found'), `正文里不再出现 404 JSON`);

fx.close();
console.log(`\n合计 ${pass} PASS / ${fail} FAIL`);
