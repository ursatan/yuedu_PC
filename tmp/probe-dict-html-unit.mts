/**
 * 字典结果渲染处理的**纯逻辑**验证（不启浏览器）：
 * 用 jsdom 提供 DOMParser，拿真实站点 HTML 跑 `decorateDictHtml`，看三个改写是否生效。
 *
 * 用法：pnpm exec tsx tmp/probe-dict-html-unit.mts
 */
import { JSDOM } from 'jsdom';

const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36' };
(globalThis as unknown as { DOMParser: unknown }).DOMParser = new JSDOM().window.DOMParser;

const { decorateDictHtml, dictOrigin } = await import('../apps/web/src/utils/dict-html');

const cases: Array<[string, string]> = [
  ['汉典', 'https://www.zdic.net/hans/{{key}}'],
  ['海词中文', 'https://hanyu.dict.cn/{{key}}'],
];

for (const [name, urlRule] of cases) {
  const url = urlRule.replace('{{key}}', encodeURIComponent('苹果'));
  let html = '';
  try {
    html = await (await fetch(url, { headers: UA })).text();
  } catch (e) {
    console.log(`${name}: 抓取失败 ${String(e)}`);
    continue;
  }
  const out = decorateDictHtml(html, urlRule);
  const imgs = [...out.matchAll(/<img[^>]*>/gi)].map((m) => m[0]);
  const as = [...out.matchAll(/<a\s[^>]*>/gi)].map((m) => m[0]);
  const aud = [...out.matchAll(/data-dict-audio="([^"]*)"/gi)].map((m) => m[1]!.slice(0, 100));
  console.log(`===== ${name}`);
  console.log('  origin        :', dictOrigin(urlRule));
  console.log('  输入/输出长度 :', html.length, '→', out.length);
  console.log('  img 数        :', imgs.length, '| 走代理的:', imgs.filter((s) => s.includes('/api/proxy')).length);
  console.log('  首个 img      :', (imgs[0] ?? '(无)').slice(0, 170));
  console.log('  a 数          :', as.length,
    '| target=_blank:', as.filter((s) => /target="_blank"/.test(s)).length,
    '| 绝对地址:', as.filter((s) => /href="https?:\/\//.test(s)).length);
  console.log('  首个绝对 a    :', (as.find((s) => /href="https/.test(s)) ?? '(无)').slice(0, 170));
  console.log('  发音按钮      :', aud.length, aud[0] ? `→ ${aud[0]}` : '(无)');
}
