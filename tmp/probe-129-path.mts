// 用途：#129 走「真实规则求值路径」复现 —— 分别测 elementsSingle(简写) 与 selectJsoup
// 用法：pnpm exec tsx tmp/probe-129-path.mts
import { JSDOM } from 'jsdom';
import { cssGetStringList } from '../packages/core/src/selector/css';

const html = `<html><head>
<meta property="og:novel:book_name" content="测试书名">
</head><body></body></html>`;
const dom = new JSDOM(html);
const doc = dom.window.document;
const env: any = { toAbsolute: (s: string) => s };

for (const rule of [
  'meta[property=og:novel:book_name]@content',
  'meta[property="og:novel:book_name"]@content',
  'meta[property=og:image]@content',
]) {
  try {
    const r = cssGetStringList(rule, [doc.documentElement as unknown as Element], env);
    console.log('OK  ', rule, '=>', JSON.stringify(r));
  } catch (e) {
    console.log('THROW', rule, '=>', (e as Error).message);
  }
}
