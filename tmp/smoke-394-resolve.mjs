/** #394/#395 冒烟：/api/media-resolve 真实 jx 链接二级解析（临时实例 3941） */
const PORT = 3941;
const BASE = `http://127.0.0.1:${PORT}`;
const { spawn } = await import('node:child_process');
const { cpSync, mkdtempSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');

const dataDir = mkdtempSync(join(tmpdir(), 'yuedu394e-'));
cpSync('data', dataDir, { recursive: true });
const proc = spawn(process.execPath, ['apps/desktop/server-bundle.mjs'], {
  env: { ...process.env, PORT: String(PORT), YUEDU_DATA_DIR: dataDir, YUEDU_KV_FILE: join(dataDir, 'kv.json'), YUEDU_BOOK_DIR: join(dataDir, 'sources', 'book-482'), YUEDU_CMS_DIR: 'F:/yuedu_PC/apps/server/sources/cms' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let pass = 0, fail = 0;
const check = (ok, msg, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}${extra ? `  ${extra}` : ''}`); };
async function ready() {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`${BASE}/api/engines`, { signal: AbortSignal.timeout(800) }); if (r.ok) return true; } catch { /* */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}
try {
  if (!(await ready())) { console.log('FAIL 服务未就绪'); process.exit(1); }

  // ① 真实 AGE jx 解析页（非凡线路 第01集，2026-10-11 实抓的 epCode）
  const code = 'age_95baVblsyuHJ%2B6tNfBVmp40so2ax%2FgXzTo2Cwo4ZyRKSlnl3neajaQ3%2B7NVEU8mk6nULz8gigAl0mRjR5yKBI4JO7Lq0%2BFqEfa62%2B0EqfMqQH7MyhlV4BwHv';
  const jxUrl = 'https://jx.ejtsyc.com:8443/m3u8/?url=' + code;
  const r1 = await fetch(`${BASE}/api/media-resolve?u=${encodeURIComponent(jxUrl)}&sid=https___m.agedm.io___`);
  const j1 = await r1.json();
  check(r1.status === 200 && j1.ok === true, '① jx 解析页 → 直链', `kind=${j1.kind} url=${String(j1.url).slice(0, 70)}`);
  check(/\.m3u8([?#]|$)/i.test(j1.url || ''), '② 提出的直链带 .m3u8 扩展名', j1.url);
  check(j1.format === 'm3u8', '③ format=m3u8（播放器据此选内核）', String(j1.format));

  // ④ 直链输入：零网络直返（kind=direct）
  const direct = 'https://cdn.test/a/index.m3u8';
  const j4 = await (await fetch(`${BASE}/api/media-resolve?u=${encodeURIComponent(direct)}`)).json();
  check(j4.ok === true && j4.kind === 'direct' && j4.url === direct, '④ 直链输入原样返回（kind=direct）');

  // ⑤ 脏输入 400
  const r5 = await fetch(`${BASE}/api/media-resolve?u=${encodeURIComponent('not-a-url')}`);
  check(r5.status === 400, '⑤ 非 http 地址 → 400 BAD_URL');

  // ⑥ 无媒体候选页 → ok:false 业务结果（HTTP 仍 200）
  const j6 = await (await fetch(`${BASE}/api/media-resolve?u=${encodeURIComponent('https://example.com/')}`)).json();
  check(j6.ok === false && !!j6.reason, '⑥ 无媒体候选页 ok:false + reason', `reason=${j6.reason}`);

  console.log(`\n${pass} pass, ${fail} fail`);
} finally {
  proc.kill();
  process.exit(fail ? 1 : 0);
}
