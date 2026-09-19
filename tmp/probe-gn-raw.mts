/** 绿柠正文解密结果的**原文形态**探针（段落分隔符是什么） */
import { readFileSync, readdirSync } from 'node:fs';
import { createJsEvaluator } from '../packages/core/src/selector/js';
import { createVariableStore } from '../packages/core/src/store';

const dir = 'data/sources/book-482';
const file = readdirSync(dir).find((f) => f.includes('goreadnovels'));
if (!file) throw new Error('找不到绿柠源');
const raw = JSON.parse(readFileSync(`${dir}/${file}`, 'utf8')) as Record<string, unknown>;
const lib = String(raw['jsLib'] ?? '');

const ch = JSON.parse(readFileSync('tmp/gn-ch.json', 'utf8')) as Record<string, unknown>;
const content = String(ch['Content'] ?? '');
const bid = String(ch['BookID'] ?? '');
const cid = String(ch['Chapter_ID'] ?? '');
console.log('bid=', bid, 'cid=', cid, 'Content 长度=', content.length);

const ev = createJsEvaluator({ variables: createVariableStore(), lib });
const out = String(ev(`decodeContent(${JSON.stringify(content)}, ${JSON.stringify(bid + cid)})`, {}) ?? '');
console.log('解密后长度:', out.length);
console.log('换行数 \\n:', (out.match(/\n/g) ?? []).length, '| \\r:', (out.match(/\r/g) ?? []).length);
console.log('含 <br>:', /<br/i.test(out), '| 含 <p>:', /<p[\s>]/i.test(out), '| 含任意标签:', /<[a-z]+[\s>]/i.test(out));
console.log('前 200 字（转义）:', JSON.stringify(out.slice(0, 200)));
const mid = Math.floor(out.length / 2);
console.log('中段 120 字（转义）:', JSON.stringify(out.slice(mid, mid + 120)));
