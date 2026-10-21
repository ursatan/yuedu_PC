// 精确定位：哪一头（Accept / Referer / Sec-Fetch-Site）决定 403
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ACC='image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8';
const U='https://www.24ao.cc/LoadImage.ashx/Qf6XuL20ov64vLC2tKL-4-Hj5-Dh_ufi6OPm4eLo5-Th4-Ph5-ji5-bj6OHh6OL_prSzoa2d5ok0b2333240ec2.jpg';
const cases = [
  ['Accept only', { Accept: ACC }],
  ['Accept + no-referer + Sec-Fetch cross-site', { Accept: ACC, 'Sec-Fetch-Site':'cross-site','Sec-Fetch-Mode':'no-cors','Sec-Fetch-Dest':'image' }],
  ['Accept + Referer(article)', { Accept: ACC, Referer:'https://www.24ao.cc/Articles/Content/3536.html' }],
  ['Accept + Sec-Fetch same-origin + Referer', { Accept: ACC, Referer:'https://www.24ao.cc/Articles/Content/3536.html','Sec-Fetch-Site':'same-origin','Sec-Fetch-Mode':'no-cors','Sec-Fetch-Dest':'image' }],
  ['no Accept + Referer', { Referer:'https://www.24ao.cc/Articles/Content/3536.html' }],
];
for (const [label, h] of cases) {
  try { const r = await fetch(U, { headers: { 'user-agent': UA, ...h } }); const b = await r.arrayBuffer(); console.log(`${label.padEnd(46)} ${r.status} ${r.headers.get('content-type')} ${b.byteLength}B`); }
  catch(e){ console.log(`${label.padEnd(46)} ERR ${e.message}`); }
}
