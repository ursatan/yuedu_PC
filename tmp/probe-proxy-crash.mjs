/**
 * 定位 `/api/proxy` 让服务端进程消失的**具体步骤**（2026-09-23）。
 * 逐段发请求，每段之后探活 —— 找出「哪一步之后进程没了」。
 * 用法：node tmp/probe-proxy-crash.mjs
 */
const BASE = 'http://127.0.0.1:3000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function alive() {
  try {
    const r = await fetch(`${BASE}/`, { signal: AbortSignal.timeout(6000) });
    return r.status === 200;
  } catch {
    return false;
  }
}
async function hit(label, url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(25000) });
    const b = Buffer.from(await r.arrayBuffer());
    console.log(`${label} → HTTP ${r.status} len=${b.length} ${b.length < 200 ? '| ' + b.toString('utf8').slice(0, 120) : ''}`);
  } catch (e) {
    console.log(`${label} → 抛错 ${String((e && e.message) || e).slice(0, 80)}`);
  }
  await sleep(400);
  console.log(`   ${label} 后服务端存活 = ${await alive()}`);
}

for (let i = 0; i < 30; i++) {
  if (await alive()) break;
  await sleep(1000);
}
console.log('初始存活 =', await alive());

await hit('① 非法 u（不走网络）', `${BASE}/api/proxy?u=notaurl`);
await hit('② 本机空闲端口（走网络，不外联）', `${BASE}/api/proxy?u=${encodeURIComponent('http://127.0.0.1:9/x')}`);
await hit('③ 外网小图（百度 logo）', `${BASE}/api/proxy?u=${encodeURIComponent('https://www.baidu.com/img/flexible/logo/pc/result.png')}`);
await hit('④ 51漫画 CDN 封面', `${BASE}/api/proxy?u=${encodeURIComponent('https://xi.dzuxta.cn/upload_01/upload/20250823/2025082318511775729.jpeg')}&sid=https___51acgs.com&cover=1`);
await hit('⑤ 学姐吧 防盗链封面', `${BASE}/api/proxy?u=${encodeURIComponent('https://xuejieba2026.com/wp-content/uploads/thumb/2023/12/fill_w626_h438_g0_mark_AIGC5_face.jpg')}&sid=https___xuejieba2026.com___&cover=1`);
console.log('结束存活 =', await alive());
