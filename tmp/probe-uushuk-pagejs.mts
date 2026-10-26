/** 看书页自己的 JS 怎么调 loadChapterPage（判断 key/iv 是否轮换） */
const html = await (await fetch('https://www.uushuk.com/book/U8JF.html', { signal: AbortSignal.timeout(20_000) })).text();
const i = html.indexOf('loadChapterPage');
console.log('出现次数', (html.match(/loadChapterPage/g) ?? []).length);
if (i >= 0) console.log('上下文:\n', html.slice(Math.max(0, i - 600), i + 600));
console.log('--- 32 位十六进制/字母数字密钥候选 ---');
console.log((html.match(/[A-Za-z0-9]{32}/g) ?? []).slice(0, 6));
console.log('--- 是否含 aes ---', /aes/i.test(html));
const j = html.search(/aes/i);
if (j >= 0) console.log(html.slice(Math.max(0, j - 300), j + 500));
