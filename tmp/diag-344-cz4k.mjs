// 厂长资源 SafeLine 468：sl-session 回传能否过闸 + 是否为纯 JS 挑战
const UA_M = 'Mozilla/5.0 (Linux; Android 14; 23113RKC6C Build/UKQ1.230804.001) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.6261.119 Mobile Safari/537.36';
const U = 'https://www.cz4k.com/zuixindianying/page/1';

async function step(label, cookie) {
  const r = await fetch(U, { headers: { 'user-agent': UA_M, accept: 'text/html,application/xhtml+xml', 'accept-language': 'zh-CN,zh;q=0.9', referer: 'https://www.cz4k.com/', ...(cookie ? { cookie } : {}) }, redirect: 'follow' });
  const t = await r.text();
  const sc = (r.headers.getSetCookie?.() ?? []).map((s) => s.split(';')[0]).join('; ');
  console.log(`[${label}] ${r.status} len=${t.length} ck=${sc.slice(0,60)} 有bt_img? ${t.includes('bt_img')}`);
  return { t, sc };
}
const a = await step('1st');
const b = await step('2nd带sl-session', a.sc);
console.log('--- 468 页是否含 JS 挑战 ---');
const m = a.t.match(/<script[^>]*>([\s\S]{0,400})/i);
console.log('script片段:', m ? JSON.stringify(m[1].slice(0, 300)) : '(无)');
console.log('含 challenge / _sec / slg ?', /challenge|slg-|__sec|verify/i.test(a.t));
