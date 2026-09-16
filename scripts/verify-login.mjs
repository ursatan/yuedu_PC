/**
 * 登录链路 + loginCheckJs 回归验证（走运行中的服务，端口 3000）
 *   ① POST /api/sources/:id/login（loginKind=js 的源）→ 应优雅返回，不 500
 *   ② 20 个声明 loginCheckJs 的源：搜索是否仍可用（新拦截器不得引入回归）
 */
const BASE = 'http://127.0.0.1:3000';

async function run(sourceId, action, body = {}) {
  const r = await fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId, action, ...body }),
  });
  return r.json();
}

const j = await (await fetch(`${BASE}/api/sources`)).json();
const byId = new Map(j.sources.map((s) => [s.id, s]));

// ── ① 服务端登录（js 形态抽样 3 个）──
console.log('════ ① POST /login（loginKind=js）════');
for (const s of j.sources.filter((x) => x.loginKind === 'js').slice(0, 3)) {
  const t0 = Date.now();
  let r;
  try {
    r = await fetch(`${BASE}/api/sources/${encodeURIComponent(s.id)}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }).then((x) => x.json());
  } catch (e) {
    r = { error: String(e) };
  }
  console.log(
    `${s.name.slice(0, 16).padEnd(18)} → action=${r.action ?? r.error} ok=${r.ok} count=${r.count ?? '-'} ` +
      `${((Date.now() - t0) / 1000).toFixed(1)}s msg=${String(r.message ?? '').slice(0, 70)}`,
  );
}

// ── ② loginCheckJs 源搜索回归（源清单从数据集文件读，API 不回传 loginCheckJs）──
const { readdirSync, readFileSync } = await import('node:fs');
const { join } = await import('node:path');
const names = new Set();
for (const f of readdirSync('data/sources/book-482').filter((x) => x.endsWith('.json'))) {
  try {
    const arr = JSON.parse(readFileSync(join('data/sources/book-482', f), 'utf-8'));
    for (const s of Array.isArray(arr) ? arr : [arr]) {
      if (s && typeof s.loginCheckJs === 'string' && s.loginCheckJs.trim()) names.add(String(s.bookSourceName ?? '').trim());
    }
  } catch {
    /* 坏文件跳过 */
  }
}
const withCheck = j.sources.filter((s) => names.has(String(s.name ?? '').trim()));
console.log(`\n════ ② loginCheckJs 源搜索回归（${withCheck.length}/${names.size} 个命中）════`);
let ok = 0;
const rows = [];
for (const s of withCheck) {
  let sr;
  try {
    sr = await run(s.id, 'search', { keyword: '我' });
  } catch (e) {
    sr = { error: String(e) };
  }
  const n = sr.items?.length ?? 0;
  const verdict = sr.error ? String(sr.error).slice(0, 46) : `${n} 条`;
  if (n > 0) ok++;
  rows.push(`${n > 0 ? '✅' : '  '} ${s.name.slice(0, 18).padEnd(20)} ${s.loginKind.padEnd(11)} ${verdict}`);
}
rows.forEach((r) => console.log(r));
console.log(`\n搜索有结果：${ok}/${withCheck.length}`);
