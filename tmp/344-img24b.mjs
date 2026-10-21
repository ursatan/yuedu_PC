const path = '/LoadImage.ashx/Qf6XuL20ov64vLC2tKL-4-Hj5-Dh_ufi6OPm4eLo5-Th4-Ph5-ji5-bj6OHh6OL_prSzoa2d5ok0b2333240ec2.jpg';
const U = 'https://www.24ao.cc' + path;
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// 先访问内容页拿 cookie，再取图（模拟浏览器会话）
async function session() {
  const r1 = await fetch('https://www.24ao.cc/Articles/Content/3536.html', { headers: { 'user-agent': UA }, redirect: 'follow' });
  const sc = (r1.headers.getSetCookie?.() ?? []).map((s)=>s.split(';')[0]).join('; ');
  console.log('内容页', r1.status, 'cookie=', sc.slice(0,80));
  const r2 = await fetch(U, { headers: { 'user-agent': UA, referer: 'https://www.24ao.cc/Articles/Content/3536.html', ...(sc?{cookie:sc}:{}) } });
  const b = await r2.arrayBuffer();
  console.log('图(带会话cookie)', r2.status, r2.headers.get('content-type'), b.byteLength);
}
session();
// 看 403 body
const r = await fetch(U, { headers: { 'user-agent': UA } });
console.log('403 body:', JSON.stringify((await r.text()).slice(0,300)));
