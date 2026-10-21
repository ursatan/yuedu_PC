// 抓章节页，定位懒加载真实图地址（只读）
const url = process.argv[2];
const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Mobile/15E148 Safari/604.1';
const res = await fetch(url, { headers: { 'User-Agent': ua } });
const html = await res.text();
console.log('HTTP', res.status, 'len', html.length);

const show = (label, re, n = 3) => {
  const m = [...html.matchAll(re)];
  console.log(`\n[${label}] 命中 ${m.length}`);
  for (const x of m.slice(0, n)) {
    const i = x.index ?? 0;
    console.log('  …', JSON.stringify(html.slice(Math.max(0, i - 90), i + 190)));
  }
};
show('load.gif', /load\.gif/gi);
show('imgsec', /imgsec/gi, 2);
show('data-src/data-original/data-url', /data-(?:src|original|url|image)\s*=/gi, 3);
show('chapterImages/var img', /(?:chapterImages|var\s+img\w*|picList|images)\s*[:=]/gi, 4);
show('api/json url', /["'`][^"'`]*\/(?:api|ajax|chapter|pic)[^"'`]*["'`]/gi, 8);
show('fetch/xhr', /(?:fetch|XMLHttpRequest|\.open)\s*\(/gi, 4);
show('script src', /<script[^>]+src=["']([^"']+)["']/gi, 6);
show('data-pic-slot js', /reader-pic-slot/gi, 2);
