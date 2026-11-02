// #705 探针 10：厂长资源（SafeLine 468）与 Lucky X（juming 过期）复核
import dns from 'node:dns/promises';

async function probe(url, headers = {}) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(30_000) });
    const b = await r.text();
    console.log(`\n${url}\n  ${r.status} ${Date.now() - t0}ms bytes=${b.length} final=${r.url.slice(0, 100)}`);
    console.log('  server=', r.headers.get('server'), 'content-type=', r.headers.get('content-type'));
    console.log('  safeline?', /safeline/i.test(b), 'challenge.js?', /challenge\.js/i.test(b), 'juming?', /juming/i.test(b));
    console.log('  head=', b.slice(0, 160).replace(/\s+/g, ' '));
    return b;
  } catch (e) {
    console.log(`\n${url}\n  ERR ${Date.now() - t0}ms ${e.name}: ${e.message}`);
    return '';
  }
}

const UA = 'Mozilla/5.0 (Linux; Android 12; HarmonyOS; OCE-AN50; HMSCore 6.15.0.302) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.5735.196 HuaweiBrowser/16.0.3.302 Mobile Safari/537.36';
await probe('https://www.cz4k.com/zuixindianying/page/1', { 'User-Agent': UA });
await probe('https://www.cz4k.com/', { 'User-Agent': UA });
await probe('http://lu3fcm.aksdsrle.com/api/videosort/9?orderby=&page=1&uuid=1&device=0');
for (const h of ['lu3fcm.aksdsrle.com', 'www.cz4k.com']) {
  try {
    const a = await dns.lookup(h, { all: true });
    console.log(`\nDNS ${h} => ${a.map((x) => `${x.address}/${x.family}`).join(', ')}`);
  } catch (e) {
    console.log(`\nDNS ${h} => ERR ${e.message}`);
  }
}
