/** #92：连抓 15 次腾讯漫画正文页，统计 `window…=<RHS>` 的 RHS 是否出现 `document` 变体 */
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0';
const url = 'https://ac.qq.com/ComicView/index/id/645164/cid/1';
let hit = 0;
for (let i = 1; i <= 15; i++) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20_000) });
    const t = await r.text();
    const m = t.match(/<script>\s*window.*?=(.*?)\s*<\/script>/);
    const n = m ? m[1] : '';
    const hasDoc = n.includes('document');
    if (hasDoc) hit++;
    console.log(
      `${String(i).padStart(2)} len=${String(t.length).padEnd(7)} nonceLen=${String(n.length).padEnd(5)} document=${hasDoc} | ${n.slice(0, 90).replace(/\n/g, ' ')}`,
    );
  } catch (e) {
    console.log(i, 'ERR', String(e.message).slice(0, 60));
  }
}
console.log(`\n含 document 的变体 = ${hit} / 15`);
