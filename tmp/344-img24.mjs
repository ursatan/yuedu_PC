// 24系列图片直取：确认「图片失败」是站点侧还是引擎侧
const path = '/LoadImage.ashx/Qf6XuL20ov64vLC2tKL-4-Hj5-Dh_ufi6OPm4eLo5-Th4-Ph5-ji5-bj6OHh6OL_prSzoa2d5ok0b2333240ec2.jpg';
const U = 'https://www.24ao.cc' + path;
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
for (const [label, headers] of [
  ['裸取', { 'user-agent': UA }],
  ['带 referer', { 'user-agent': UA, referer: 'https://www.24ao.cc/Articles/Content/3536.html' }],
  ['image accept', { 'user-agent': UA, referer: 'https://www.24ao.cc/Articles/Content/3536.html', accept: 'image/avif,image/webp,image/*,*/*;q=0.8' }],
]) {
  try {
    const r = await fetch(U, { headers });
    const buf = await r.arrayBuffer();
    const ct = r.headers.get('content-type');
    console.log(`[${label}] ${r.status} type=${ct} bytes=${buf.byteLength}`);
  } catch (e) { console.log(`[${label}] ERR ${e.message}`); }
}
