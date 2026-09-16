import { readFileSync } from 'node:fs';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source.js';
const raw = JSON.parse(readFileSync('data/sources/book-482/https___www.shudugu.org.json', 'utf-8'));
console.log('原始格式：ruleToc?', !!raw.ruleToc, '| 顶层 nextTocUrl?', raw.nextTocUrl, '| ruleToc.nextTocUrl:', raw.ruleToc?.nextTocUrl);
const out = compileBookSource(raw);
console.log('compile ok:', out.ok);
console.log('编译后 ruleToc:', JSON.stringify(out.rule?.ruleToc));
console.log('编译后 ruleContent.nextContentUrl:', JSON.stringify(out.rule?.ruleContent?.nextContentUrl));
