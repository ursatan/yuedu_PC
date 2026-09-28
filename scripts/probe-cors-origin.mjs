/**
 * `#154` 端到端验收：服务端 CORS **白名单**在真实实例上的行为。
 *
 * 单测（`apps/server/src/__tests__/cors.test.ts`）只钉住了纯函数；
 * 这个探针钉住**装配**——`index.ts` 有没有真的按判定加头。
 *
 * ★ 防空转（最关键的一条）：**必须证明「被拒不是因为这个端点不存在 / 服务没起」**。
 *   做法＝同一个端点换 `Origin: null` 必须**有** ACAO。只测「外站没有 ACAO」是假通过。
 *
 * 用法：
 *   BASE=http://127.0.0.1:3000 node scripts/probe-cors-origin.mjs
 *   （**别用 3000 验证新构建**：旧进程占端口会让新实例静默起不来 ⇒ 换 3407 之类）
 */
const BASE = (process.env.BASE ?? 'http://127.0.0.1:3000').replace(/\/$/, '');

let pass = 0;
let fail = 0;
function check(ok, msg) {
  if (ok) { pass++; console.log(`  ✅ ${msg}`); }
  else { fail++; console.log(`  ❌ ${msg}`); }
}

/** 发一个请求，返回 { status, acao, vary, allowMethods } */
async function hit(path, origin) {
  const headers = {};
  if (origin !== undefined) headers['Origin'] = origin;
  const r = await fetch(BASE + path, { headers, redirect: 'manual' });
  return {
    status: r.status,
    acao: r.headers.get('access-control-allow-origin'),
    vary: r.headers.get('vary'),
    allowMethods: r.headers.get('access-control-allow-methods'),
  };
}

async function main() {
  console.log(`CORS 白名单验收 → ${BASE}\n`);

  /* ── 0. 服务在不在（否则后面全是假绿） ─────────────────────────── */
  const alive = await fetch(BASE + '/api/engines').then((r) => r.status).catch(() => 0);
  check(alive === 200, `服务可达（/api/engines → ${alive}）`);
  if (alive !== 200) { console.log('\n服务不可达，终止。'); process.exit(1); }

  /* ── 1. 外站来源：绝不能拿到 ACAO ─────────────────────────────── */
  console.log('\n【1】外站来源（本机任意网页 — 这才是要挡的）');
  for (const evil of ['https://evil.example', 'http://127.0.0.1.evil.example', 'http://localhost:3000']) {
    const r = await hit('/api/engines', evil);
    check(r.status >= 200 && r.status < 500, `${evil} 请求本身有响应（${r.status}）`);
    check(r.acao === null, `${evil} **没有** Access-Control-Allow-Origin（浏览器会拒绝把响应交给它）`);
    check(r.acao !== '*', `${evil} 绝不为通配 *`);
  }

  /* ── 2. 敏感端点：外站读不到，但白名单来源读得到（防空转） ────── */
  console.log('\n【2】敏感端点 `GET /api/user/snapshot`');
  const evilSnap = await hit('/api/user/snapshot', 'https://evil.example');
  const nullSnap = await hit('/api/user/snapshot', 'null'); // 桌面离线页的来源
  check(evilSnap.acao === null, '外站来源：无 ACAO（读不到用户数据）');
  check(
    nullSnap.status < 500,
    `白名单来源（Origin: null）能打到该端点（HTTP ${nullSnap.status}）—— 证明上面不是「端点不存在」的假通过`,
  );
  if (nullSnap.status === 200) {
    check(nullSnap.acao === 'null', '白名单来源：ACAO 回显 `null`（说明 CORS 装配真的生效了）');
  } else {
    console.log(`  ⚠️ 该实例 /api/user/snapshot 返回 ${nullSnap.status}（用户数据层未启用？）⇒ 换 /api/engines 复核装配`);
    const okEngines = await hit('/api/engines', 'null');
    check(okEngines.acao === 'null', '装配复核：Origin: null 打 /api/engines 有 ACAO');
  }

  /* ── 3. 白名单内来源：回显自身 + 带 Vary ──────────────────────── */
  console.log('\n【3】白名单内来源（vite 直连调试 + 桌面离线页）');
  for (const good of ['null', 'http://localhost:5173', 'http://127.0.0.1:5173']) {
    const r = await hit('/api/engines', good);
    check(r.acao === good, `${good} → ACAO 回显自身（实得 ${JSON.stringify(r.acao)}）`);
    check((r.vary ?? '').toLowerCase().includes('origin'), `${good} → 带 Vary: Origin（防缓存串源）`);
  }

  /* ── 4. 同源请求（不带 Origin）：不该被加上任何 CORS 头 ───────── */
  console.log('\n【4】同源 / 非浏览器调用（不带 Origin）');
  const same = await hit('/api/engines', undefined);
  check(same.status === 200, `不带 Origin 仍正常工作（HTTP ${same.status}）`);
  check(same.acao === null, '不带 Origin 时不应补 ACAO（同源根本不需要 CORS）');

  /* ── 5. 预检：外站 OPTIONS 必须拿不到许可 ─────────────────────── */
  console.log('\n【5】预检 OPTIONS（被拒的写入靠这里拦住）');
  const pre = await fetch(BASE + '/api/user/books', {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'content-type' },
  });
  check(pre.status === 204 || pre.status === 200, `预检有响应（${pre.status}）`);
  check(pre.headers.get('access-control-allow-origin') === null, '外站预检**没有** ACAO ⇒ 浏览器不会发出真正的 PUT');
  const preOk = await fetch(BASE + '/api/user/books', {
    method: 'OPTIONS',
    headers: { Origin: 'null', 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'content-type' },
  });
  check(preOk.headers.get('access-control-allow-origin') === 'null', '白名单来源预检放行（防空转）');
  check(
    (preOk.headers.get('access-control-allow-methods') ?? '').includes('PUT'),
    `白名单预检允许 PUT（实得 ${JSON.stringify(preOk.headers.get('access-control-allow-methods'))}）`,
  );

  console.log(`\n===== ${pass} 通过 / ${fail} 失败 =====`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('探针异常：', e); process.exit(1); });
