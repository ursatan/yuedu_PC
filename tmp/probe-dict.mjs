/**
 * 4-5 字典查词探针：对 `/api/dict/query` 逐条跑内置字典规则，打印 URL 与结果长度/片段。
 *
 * 用法：BASE=http://127.0.0.1:3403 node tmp/probe-dict.mjs [词]
 */
const BASE = process.env.BASE ?? 'http://127.0.0.1:3403';
const WORD = process.argv[2] ?? process.env.WORD ?? 'hello';

/** 与 apps/web/src/stores/dict.ts 的 BUILTIN_DICT_RULES 保持一致（这里复制一份，避免引 TS） */
const RULES = [
  { name: '海词英文', word: WORD, urlRule: 'https://apii.dict.cn/mini.php?q={{key}}', showRule: 'tag.body@all' },
  {
    name: '海词中文',
    word: '苹果',
    urlRule: 'https://hanyu.dict.cn/{{key}}',
    showRule:
      '@js:var jsoup = org.jsoup.Jsoup.parse(result)\n' +
      'jsoup.select("script,#header,#footer,#page-share,.mslide,.title").remove()\n' +
      'jsoup.select("#cy").html()',
  },
  {
    name: '有道',
    word: 'apple',
    urlRule:
      'https://m.youdao.com/translate,{\n"method": "POST",\n"headers": {\n    "User-Agent": "{{java.getWebViewUA()}}"\n  },\n"body": "inputtext={{key}}&type=AUTO"\n}',
    showRule: "@js:let j = org.jsoup.Jsoup.parse(result);let fy = j.select('#translateResult').text();result = fy;",
  },
];

for (const r of RULES) {
  const t0 = Date.now();
  let out;
  try {
    const res = await fetch(`${BASE}/api/dict/query`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ word: r.word, urlRule: r.urlRule, showRule: r.showRule }),
      signal: AbortSignal.timeout(60000),
    });
    out = await res.json();
  } catch (e) {
    console.log(`== ${r.name} 请求失败：${String(e)}`);
    continue;
  }
  const ms = Date.now() - t0;
  console.log(`== ${r.name}（${r.word}） ${ms}ms`);
  console.log(`   url: ${String(out.url ?? '').slice(0, 100)}`);
  if (out.error) {
    console.log(`   ❌ ${out.error}：${out.message ?? ''}`);
    continue;
  }
  const text = String(out.text ?? '');
  console.log(`   长度 ${text.length} · 前 200 字：${JSON.stringify(text.replace(/\s+/g, ' ').slice(0, 200))}`);
}
