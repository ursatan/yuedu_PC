/**
 * ④ 🎨51漫画「单章目录 0 章」根因验证 —— 只测规则求值本身，不掺引擎。
 *
 * 源的 ruleToc.chapterList 回退分支形如：
 *   `[{ title: book.name, url: java.getString(".btn-read@href", src) }]`
 * 而 `src` 绑定的是 `bridgeDom(content)`（String 包装对象）。本探针回答：
 *   ① `.btn-read@href` 直接对**原始 HTML 字符串**求值 → 应取到 href；
 *   ② 同一个规则对 **String 包装对象**（近似 bridgeDom 的形态）求值 → 是否仍取到？
 * 用法：pnpm exec tsx tmp/probe-51-css.mts
 */
import { readFileSync } from 'node:fs';
import { cssGetString } from '../packages/core/src/selector/css';
import { parseHtml } from '../packages/core/src/dom';
import { createVariableStore } from '../packages/core/src/index';

const html = readFileSync('tmp/51-10944.html', 'utf8');
const env = { baseUrl: 'https://51acgs.com/comic/10944', variables: createVariableStore() } as never;

const nodes = [parseHtml(html).root];
console.log('原始 HTML 长度:', html.length);
console.log('① 字符串内容 .btn-read@href →', JSON.stringify(cssGetString('.btn-read@href', nodes, env, false)));

// ② String 包装对象（bridgeDom(string) 的核心形态：new String + toString 还原）
const wrapped = new String(html) as unknown as string;
Object.defineProperty(wrapped, 'toString', { value: () => html, writable: true, configurable: true });
console.log('   typeof 包装 =', typeof wrapped, '| String(包装).length =', String(wrapped).length);
const nodes2 = [parseHtml(String(wrapped)).root];
console.log('② 包装对象 .btn-read@href →', JSON.stringify(cssGetString('.btn-read@href', nodes2, env, false)));

// ③ 只取正文首段用的那条：确认 html 里 .btn-read 确实存在
console.log('③ 含 .btn-read =', /class="btn-read/.test(html));
