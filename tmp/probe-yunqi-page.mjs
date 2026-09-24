/**
 * 站点侧取证：⚡📂云起书院 目录页到底有多少个 <a>？
 *
 * 要回答的问题：`.list@a` 命中 16124 个元素，是**页面本来就有的静态 DOM**，
 * 还是引擎/源脚本「把章节全 fetch 了一遍」造成的？
 *   · 若是静态 DOM → 16124 正常，问题在引擎侧「每元素开销」（#115）
 *   · 若是 fetch 造成 → 问题在网络/规则层，性质完全不同
 *
 * 用法：node tmp/probe-yunqi-page.mjs
 */
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const URLS = ['https://yunqi.qq.com/detail/20504143'];

for (const u of URLS) {
  const t0 = Date.now();
  try {
    const r = await fetch(u, { headers: { 'User-Agent': UA, Referer: 'https://yunqi.qq.com/' } });
    const h = await r.text();
    console.log('='.repeat(90));
    console.log(`${u}\n  HTTP ${r.status} | ${(h.length / 1048576).toFixed(2)} MB | ${Date.now() - t0}ms | content-type=${r.headers.get('content-type')}`);

    const allA = (h.match(/<a\b/gi) || []).length;
    console.log(`  全页 <a> 总数           = ${allA}`);

    // class 含 list 的容器（贪心到最近的 </div> 不准，改用「取到下一个同级 div」的近似：直接数整页里 list 段内的 a）
    const listIdx = h.search(/class="[^"]*\blist\b[^"]*"/i);
    if (listIdx >= 0) {
      const tail = h.slice(listIdx);
      // 从 .list 开始，往后找 200KB 内的 <a>（章节列表通常连续）
      const seg = tail.slice(0, 400_000);
      const segA = (seg.match(/<a\b/gi) || []).length;
      console.log(`  .list 起点后的 400KB 内 <a> = ${segA}`);
      const mis = tail.match(/<div[^>]*class="[^"]*\blist\b[^"]*"[^>]*>/i);
      console.log(`  .list 容器标签           = ${mis ? mis[0].slice(0, 120) : '(无)'}`);
    } else {
      console.log('  ★ 页面里没有 class 含 list 的元素');
    }

    const chHref = [...h.matchAll(/href="([^"]*)"/gi)].map((m) => m[1]).filter((x) => /chapter|\/c\//i.test(x));
    console.log(`  href 含 chapter//c/ 的    = ${chHref.length}`);
    console.log(`  样本 = ${JSON.stringify([...new Set(chHref)].slice(0, 4))}`);

    const nums = h.match(/(\d{1,6})\s*章/g);
    console.log(`  文本里「N章」出现次数     = ${nums ? nums.length : 0}`);
    console.log(`  是否含「全书共/章节目录」 = ${/章节目录|全书共|共\d+章/.test(h)}`);
  } catch (e) {
    console.log(`${u}\n  ★ 请求失败：${String(e.message).slice(0, 120)}`);
  }
}
