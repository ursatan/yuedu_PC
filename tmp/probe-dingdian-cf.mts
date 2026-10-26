/** #11 顶点小说移动版：分类页 `dl dd a` 是否真没有卡片（桌面/移动 UA 对照） */
const url = 'https://m.terry-haass.com/dingdiansort_1_1.html';
const UAS: Array<[string, string]> = [
  ['PC', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'],
  ['Android', 'Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'],
  ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'],
];
for (const [tag, ua] of UAS) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': ua, Referer: 'https://m.terry-haass.com/' }, signal: AbortSignal.timeout(20_000) });
    const t = await r.text();
    const dl = (t.match(/<dl[\s>]/gi) ?? []).length;
    const ddA = (t.match(/<dd[^>]*>\s*<a\s/gi) ?? []).length;
    const ddA2 = (t.match(/<dd[\s\S]{0,80}?<a\s/gi) ?? []).length;
    console.log(`${tag}: ${r.status} len=${t.length} dl=${dl} dd>a=${ddA}/${ddA2} | ${t.slice(0, 120).replace(/\s+/g, ' ')}`);
  } catch (e) {
    console.log(`${tag}: 抛错 ${String((e as Error).message).slice(0, 100)}`);
  }
}
