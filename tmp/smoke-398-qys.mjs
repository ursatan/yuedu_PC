/** #397/#398 冒烟：ꇴ 源发现页分类列表 + 登录动作按钮 delta 判定（临时实例 3981） */
const PORT = 3981;
const BASE = `http://127.0.0.1:${PORT}`;
const { spawn } = await import('node:child_process');
const { cpSync, mkdtempSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');

const dataDir = mkdtempSync(join(tmpdir(), 'yuedu398e-'));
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
const SID = 'data__base64______type_____';
try {
  if (!(await ready())) { console.log('FAIL 服务未就绪'); process.exit(1); }

  // ① #398：发现页分类两步 —— home（sortUrl=主页::…）回分类
  const home = await fetch(`${BASE}/api/run`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId: SID, action: 'home', data: {} }),
  });
  const hj = await home.json().catch(() => null);
  const homeOk = home.status === 200 && hj && !hj.error;
  check(homeOk, '① home 动作不报错', homeOk ? JSON.stringify(hj).slice(0, 120) : `status=${home.status} body=${JSON.stringify(hj).slice(0, 200)}`);

  // ② category：ruleArticles 脚本（含 {{TD()}}）必须跑通并出 6 条
  const cat = await fetch(`${BASE}/api/run`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId: SID, action: 'category', data: { url: 'http://gedem.uaa.cn.mt/', explore: {} } }),
  });
  const cj = await cat.json().catch(() => null);
  const items = cj?.items ?? cj?.list ?? cj?.articles ?? null;
  const n = Array.isArray(items) ? items.length : -1;
  check(cat.status === 200 && n > 0, '② category（ruleArticles）出条目', `n=${n} body=${JSON.stringify(cj).slice(0, 220)}`);
  if (n > 0) {
    const names = items.map((x) => x?.title ?? x?.name ?? '').join(',');
    console.log('  条目:', names.slice(0, 160));
    check(/首页|主页/.test(names), '③ 条目名含 首页/主页', names.slice(0, 80));
  }

  // ④ #397：动作按钮（H=书源更新）不写登录态 ⇒ wroteLoginState:false
  const act = await fetch(`${BASE}/api/sources/${encodeURIComponent(SID)}/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'H' }),
  });
  const aj = await act.json().catch(() => null);
  check(act.status === 200 && aj && aj.wroteLoginState === false, '④ 动作按钮 H：wroteLoginState=false（不误报登录成功）', JSON.stringify(aj).slice(0, 200));
  check(aj?.ok === true, '⑤ 动作按钮 H：ok=true（跑通即完成）', String(aj?.ok));

  console.log(`\n${pass} pass, ${fail} fail`);
} finally {
  proc.kill();
  process.exit(fail ? 1 : 0);
}
