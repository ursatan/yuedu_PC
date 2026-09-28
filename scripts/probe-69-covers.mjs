/**
 * #69 封面缺失（腾讯漫画 / 网阅 / 蛋文库）—— 验收探针（**受 git 跟踪，可复用**）
 *
 * 判据分三段，缺一段都不算「封面正常」：
 *   ① 引擎**产出** `cover`（搜索列表 payload 与详情阶段都要有）；
 *   ② 前端实际请求的那条路（`imgSrc()` → `/api/proxy?u=&sid=&cover=1`）**能取到图**；
 *   ③ 返回的 content-type 是图片（服务端按魔数纠正过）。
 *
 * ⚠️ 为什么必须走到第 ② 段：只验「引擎产出 cover」会把**防盗链**类失败放过去
 *（实测同一张封面：直连 404 text/html ↔ 经代理 200 image/jpeg）。
 *
 * 用法：BASE=http://127.0.0.1:3000 node scripts/probe-69-covers.mjs
 *       NAMES=腾讯漫画,网阅小说,蛋文库 KW=剑   # 可换源与关键词
 */
const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const KW = process.env.KW ?? '剑';

const NAMES = (process.env.NAMES ?? '腾讯漫画,网阅小说,蛋文库').split(',').filter(Boolean);

async function api(path, body, ms = 90_000) {
  const r = await fetch(`${BASE}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(ms),
  });
  return r.json();
}

const all = (await api('/api/sources?kind=legado')).sources ?? [];
let pass = 0;
let fail = 0;
const say = (ok, msg) => { console.log(`${ok ? '  ✅' : '  ❌'} ${msg}`); ok ? pass++ : fail++; };

for (const nm of NAMES) {
  const src = all.find((s) => String(s.name ?? '').includes(nm));
  console.log(`\n=== ${nm} ===`);
  if (!src) { say(false, `源不在册（/api/sources 里找不到）`); continue; }
  console.log(`  id=${src.id}  state.enabled=${src.state?.enabled}`);

  // —— ① 搜索阶段 ——
  let s;
  try { s = await api('/api/run', { sourceId: src.id, action: 'search', keyword: KW }); }
  catch (e) { say(false, `search 抛错：${e.message}`); continue; }
  const items = s.items ?? [];
  console.log(`  search items=${items.length}${s.error ? ` err=${String(s.error).slice(0, 80)}` : ''}`);
  if (!items.length) { say(false, '搜索无结果 ⇒ 无法验封面（先看该源是否站点侧失效）'); continue; }
  const first = items[0];
  const listCover = first.cover ?? first.payload?.cover ?? '';
  say(!!listCover, `列表阶段产出 cover：${String(listCover).slice(0, 90) || '(空)'}`);

  // —— ② 详情阶段 ——
  let d = {};
  try { d = await api('/api/run', { sourceId: src.id, action: 'detail', id: JSON.stringify(first.payload ?? {}) }); }
  catch (e) { console.log(`  详情抛错：${e.message}`); }
  const detailCover = d.cover ?? d.coverUrl ?? '';
  say(!!detailCover, `详情阶段 cover：${String(detailCover).slice(0, 90) || '(空)'}`);

  // —— ③ 前端那条路（代理）——
  const url = detailCover || listCover;
  if (!url) continue;
  const p = new URLSearchParams({ u: String(url), sid: String(src.id), cover: '1' });
  const proxyUrl = `${BASE}/api/proxy?${p.toString()}`;
  const t0 = Date.now();
  try {
    const pr = await fetch(proxyUrl, { signal: AbortSignal.timeout(60_000) });
    const buf = new Uint8Array(await pr.arrayBuffer());
    const ct = pr.headers.get('content-type') ?? '';
    say(
      pr.ok && /^image\//i.test(ct) && buf.length > 1024,
      `代理取图 HTTP ${pr.status} ${ct} ${buf.length} 字节（${Date.now() - t0}ms）`,
    );
  } catch (e) {
    say(false, `代理取图抛错：${e.message}`);
  }
}

console.log(`\n===== 合计 ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail ? 1 : 0);
