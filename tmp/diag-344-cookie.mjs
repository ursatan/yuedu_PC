// #344 验证：次元小镇 403 stub 是否靠 Set-Cookie 过闸；厂长资源 SafeLine 468 是否可绕过
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const UA_M = 'Mozilla/5.0 (Linux; Android 14; 23113RKC6C Build/UKQ1.230804.001) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.6261.119 Mobile Safari/537.36';

async function probe(label, url, headers, cookie) {
  try {
    const r = await fetch(url, { headers: { ...headers, ...(cookie ? { cookie } : {}) }, redirect: 'follow' });
    const t = await r.text();
    const sc = (r.headers.getSetCookie?.() ?? []).join(' | ');
    console.log(`[${label}] status=${r.status} len=${t.length} setcookie=${sc ? sc.slice(0,120) : '(无)'} 含目标选择器? ${/bt_img|kzpost/.test(t)}`);
    return { status: r.status, body: t, sc };
  } catch (e) { console.log(`[${label}] ERR ${e.message}`); return null; }
}

console.log('--- 次元小镇 ---');
const d1 = await probe('初次', 'https://dimtown.com/vip-illustration/page/1', { 'user-agent': UA, accept: 'text/html' });
if (d1?.sc) {
  const ck = d1.sc.split(' | ').map((s) => s.split(';')[0]).join('; ');
  console.log('  提取 cookie:', ck.slice(0, 100));
  await probe('带cookie重试', 'https://dimtown.com/vip-illustration/page/1', { 'user-agent': UA, accept: 'text/html' }, ck);
}

console.log('--- 厂长资源 ---');
await probe('源UA', 'https://www.cz4k.com/zuixindianying/page/1', { 'user-agent': UA_M, accept: 'text/html,application/xhtml+xml', 'accept-language': 'zh-CN,zh;q=0.9', referer: 'https://www.cz4k.com/' });
await probe('桌面UA', 'https://www.cz4k.com/zuixindianying/page/1', { 'user-agent': UA, accept: 'text/html,application/xhtml+xml', 'accept-language': 'zh-CN,zh;q=0.9', referer: 'https://www.cz4k.com/' });
await probe('源UA+secfetch', 'https://www.cz4k.com/zuixindianying/page/1', { 'user-agent': UA_M, accept: 'text/html,application/xhtml+xml', 'accept-language': 'zh-CN,zh;q=0.9', referer: 'https://www.cz4k.com/', 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'same-origin', 'upgrade-insecure-requests': '1' });
