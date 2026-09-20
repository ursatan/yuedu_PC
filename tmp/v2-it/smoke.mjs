
const BASE = process.argv[2] ?? 'http://127.0.0.1:3110';
const all = (await (await fetch(`${BASE}/api/sources?kind=legado`)).json()).sources ?? [];
const src = all.find((s) => (s.name ?? '').includes('V2登录合成源'));
if (!src) { console.log('❌ 源未加载'); process.exit(1); }
const post = async (body) => (await (await fetch(`${BASE}/api/sources/${src.id}/login`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
})).json());
const plan = await (await fetch(`${BASE}/api/sources/${src.id}/login`)).json();
console.log('① GET plan uiV2 =', plan.uiV2, '| kind =', plan.kind);
const r1 = await post({ loginState: '{}' });
console.log('② 初始渲染 uiV2 =', r1.uiV2, '| rows =', (r1.fields ?? []).map((f) => `${f.type}:${f.name}`).join(','));
console.log('   loginState =', JSON.stringify(r1.loginState));
const r2 = await post({ action: 'doLogin', loginState: r1.loginState, loginForm: JSON.stringify({ user: '', pass: 'x' }) });
console.log('③ 空账号 → ok =', r2.ok, '| fieldErrors =', JSON.stringify(r2.fieldErrors));
const r3 = await post({ action: 'doLogin', loginState: r1.loginState, loginForm: JSON.stringify({ user: 'alice', pass: 'secret', line: '备用' }) });
console.log('④ 正常登录 → ok =', r3.ok, '| close =', r3.close, '| loginState =', JSON.stringify(r3.loginState));
console.log('   重渲染行 =', (r3.fields ?? []).map((f) => `${f.type}:${f.name}`).join(','));
const info = await (await fetch(`${BASE}/api/sources/${src.id}/login-info`)).json();
console.log('   loginInfo =', JSON.stringify(info.info));
const r4 = await post({ action: 'toggleAuto', loginState: r3.loginState, loginForm: JSON.stringify({ auto: 'true' }) });
console.log('⑤ toggle → ok =', r4.ok, '| loginState =', JSON.stringify(r4.loginState), '| message =', r4.message);
const r5 = await post({ action: 'closeMe', loginState: r4.loginState, loginForm: '{}' });
console.log('⑥ close 命令 → ok =', r5.ok, '| close =', r5.close);
