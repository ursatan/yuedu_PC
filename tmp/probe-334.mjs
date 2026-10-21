/**
 * #333/#334 端到端真数据冒烟（临时实例 3811 已起，本脚本只发请求）：
 *  ① 次元小镇：search → detail → content ⇒ 正文非空、含 <img>、L1/worker 都能出（#333）
 *  ② 听友FM：home → category → content ⇒ 404 文章抛 NETWORK（不再直出 404 JSON）（#334）
 */
const HOST = '127.0.0.1';
const PORT = process.env.PROBE_PORT ?? '3811';
const BASE = `http://${HOST}:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ★ 走 node:http 而不是 fetch：环境有 http_proxy=127.0.0.1:60018，
//   undici 在 Node 22 会把本机 127.0.0.1 也送进代理 ⇒ 502（#333 冒烟踩过）。
//   node:http 从不读代理环境变量 ⇒ 稳定直达。
import http from 'node:http';

function post(path, obj) {
  return new Promise((resolve) => {
    const data = Buffer.from(JSON.stringify(obj), 'utf8');
    const req = http.request(
      { host: HOST, port: Number(PORT), path, method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': data.length } },
      (res) => {
        let txt = '';
        res.on('data', (c) => (txt += c));
        res.on('end', () => {
          let body = {};
          try { body = JSON.parse(txt); } catch { body = { __raw: txt.slice(0, 300) }; }
          resolve({ status: res.statusCode ?? 0, body });
        });
      },
    );
    req.on('error', (e) => resolve({ status: 0, body: { __raw: String(e?.message ?? e) } }));
    req.setTimeout(180000, () => { req.destroy(new Error('timeout')); });
    req.write(data);
    req.end();
  });
}

async function run(sourceId, body) {
  return post('/api/run', { sourceId, ...body });
}

let pass = 0,
  fail = 0;
const check = (ok, msg, extra = '') => {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}${extra ? `  ${extra}` : ''}`);
};

async function dimtown() {
  const SID = 'https___dimtown.com_';
  console.log('\n=== ① 次元小镇 #333 ===');
  // 列表受站点限流（403）影响不稳定 ⇒ 直接打已知正文页（tmp/333-page.html 缓存过），
  // 判据落在 #333 要修的那条链上：ruleContent 里的 doc.selectFirst / remove / attr 设值。
  const c = await run(SID, {
    action: 'content',
    id: JSON.stringify({ title: '次元小镇', link: 'https://dimtown.com/126324.html' }),
  });
  const err = String(c.body?.error ?? '');
  check(!err, `content 不再抛 doc.selectFirst is not a function`, `err=${err.slice(0, 160)}`);
  const html = String(c.body?.html ?? '');
  const paras = c.body?.paragraphs ?? [];
  check(html.length > 200 || paras.length > 0, `content 出正文`, `len=${html.length}`);
  check(!/暂无内容/.test(html.slice(0, 40)), `不是「暂无内容」兜底`, html.slice(0, 60));
  check(/<img|<p/.test(html), `正文含真实标签`, html.slice(0, 120).replace(/\s+/g, ' '));
  check(!/资源下载|会员下载|60贝壳/.test(html), `付费块已删（remove 生效）`);
}

async function tingyou() {
  const SID = 'https___www.tingyou.fm_';
  console.log('\n=== ② 听友FM #334 ===');
  const h = await run(SID, { action: 'home', page: 1 });
  const groups = h.body?.groups ?? h.body?.items ?? [];
  console.log(`  （home 参考：n=${groups.length} err=${String(h.body?.error ?? '')}）`);
  // 直接打已知的 404 文章：/albums/9333527206
  const c = await run(SID, {
    action: 'content',
    id: JSON.stringify({ title: 't', link: '/albums/9333527206' }),
  });
  // ★ 服务端 /api/run 的错误信封是 { error: "CODE@stage", source, detail } —— 没有 error.code
  const err = String(c.body?.error ?? '');
  const msg = String(c.body?.detail?.input ?? c.body?.detail?.rule ?? '');
  check(/^NETWORK/.test(err), `404 文章 ⇒ NETWORK（不再直出 JSON）`, `err=${err} msg=${msg}`);
  check(/404/.test(msg), `错误信息带状态码`, msg.slice(0, 160));
  check(!String(c.body?.html ?? '').includes('Page not found'), `正文里不再出现 404 JSON`);
}

await dimtown();
await sleep(500);
await tingyou();
console.log(`\n合计 ${pass} PASS / ${fail} FAIL`);
