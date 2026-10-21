/**
 * `#335` 端到端冒烟（临时实例 3813，新 bundle）：
 *  ① `/api/sources` 带 `webViewOnly` 与 `url`（前端据此「点源直接开阅读页」）
 *  ② 用户点名的三个源（全版本汇总 / 源仓库 / XH发布页）**必须**判为网页型
 *  ③ 对偶：次元小镇 / 听友FM（有 sortUrl 分类表）**不能**被判为网页型
 *  ④ 「取页」通路：`/api/proxy` 能取到这三个源的网页（= 阅读页能渲染它）
 * ★ 一律 node:http（环境 http_proxy 会污染 fetch）
 */
import http from 'node:http';

const PORT = 3813;
let pass = 0, fail = 0;
const check = (ok, msg, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}${extra ? `  ${extra}` : ''}`); };

function get(path) {
  return new Promise((resolve) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path, method: 'GET' }, (res) => {
      let t = '';
      res.on('data', (c) => (t += c));
      res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(t) }); } catch { resolve({ status: res.statusCode, body: { __raw: t.slice(0, 200) } }); } });
    });
    r.on('error', (e) => resolve({ status: 0, body: { __raw: String(e.message) } }));
    r.setTimeout(60000, () => r.destroy(new Error('timeout')));
    r.end();
  });
}

/** 取原文（HTML 不是 JSON ⇒ 只收字节，不 parse） */
function getRaw(path) {
  return new Promise((resolve) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path, method: 'GET' }, (res) => {
      const bufs = [];
      res.on('data', (c) => bufs.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, bytes: Buffer.concat(bufs).length }));
    });
    r.on('error', (e) => resolve({ status: 0, headers: {}, bytes: 0, err: String(e.message) }));
    r.setTimeout(60000, () => r.destroy(new Error('timeout')));
    r.end();
  });
}

const r = await get('/api/sources?page=1&pageSize=1000');
const srcs = r.body?.sources ?? [];
check(srcs.length > 0, '源列表可取', `n=${srcs.length}`);
const anyField = srcs.some((s) => 'webViewOnly' in s);
check(anyField, '① 源列表带 `webViewOnly` 字段（服务端新算的能力位）');
// 口径：**字段必须存在且是字符串**（前端靠它「点源直接开网页」）。
// ⚠️ 其中 4 个源的 `sourceUrl` 本身就是脏数据（`<js>` / `<<js></js>`，源作者填错）
//    ⇒ `url` 不是 http 是**忠实反映**，不该为了断言好看去编一个（铁律 1：不猜测）。
const rssAll = srcs.filter((s) => s.kind === 'rss');
const badType = rssAll.filter((s) => typeof s.url !== 'string');
const httpUrl = rssAll.filter((s) => String(s.url ?? '').startsWith('http'));
check(badType.length === 0 && httpUrl.length >= rssAll.length - 6, '① 订阅源带 `url`（id 是有损规范化，反解不出原地址）',
  `rss=${rssAll.length} http=${httpUrl.length} 脏源地址=${rssAll.length - httpUrl.length} 缺字段=${badType.length}`);

const byId = new Map(srcs.map((s) => [s.id, s]));
const web = ['https___legado.erchuang.online_', 'http___yckceo.vip', 'https___qyyuapi.com'];
for (const id of web) {
  const s = byId.get(id);
  check(s?.webViewOnly === true, `② ${s?.name ?? id} ⇒ webViewOnly`, `url=${String(s?.url ?? '')}`);
}
const feed = ['https___dimtown.com_', 'https___www.tingyou.fm_'];
for (const id of feed) {
  const s = byId.get(id);
  check(s?.webViewOnly === false, `③ 对偶：${s?.name ?? id} **不是**网页型`);
}

for (const id of web) {
  const s = byId.get(id);
  const u = `/api/proxy?u=${encodeURIComponent(s.url)}&sid=${encodeURIComponent(id)}`;
  // ★ 取的是 HTML 原文（不是 JSON）⇒ 必须按字节收，不能走 JSON.parse
  const p = await getRaw(u);
  const type = String(p.headers['content-type'] ?? '');
  const isText = /text|html|xml/i.test(type);
  check(p.status === 200 && p.bytes > 500 && isText, `④ 取页通路 ${s.name}（${s.url}）`,
    `http=${p.status} bytes=${p.bytes} type=${type.slice(0, 40)}`);
}

console.log(`\n合计 ${pass} PASS / ${fail} FAIL`);
