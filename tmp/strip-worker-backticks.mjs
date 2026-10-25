/**
 * 清掉 worker-pool.ts 里 **WORKER_SRC 模板串内部注释**的反引号。
 *
 * 为什么必须：WORKER_SRC 是 String.raw 模板串，注释里一个反引号就会截断它，
 * 表现为几百行 TS1443 / TS1127 语法错（本项目已踩 6 次）。
 * 模板串之外的注释（包含本文件的多数注释）保留反引号不动。
 *
 * 用法：node tmp/strip-worker-backticks.mjs
 */
import fs from 'node:fs';

const p = 'packages/core/src/sandbox/worker-pool.ts';
const lines = fs.readFileSync(p, 'utf8').split('\n');

// 1) 找模板串起点：const WORKER_SRC = String.raw`
let start = -1;
for (let i = 0; i < lines.length; i++) {
  if (lines[i].includes('const WORKER_SRC') && lines[i].includes('String.raw')) {
    start = i;
    break;
  }
}
if (start < 0) {
  console.error('未找到 WORKER_SRC 起点');
  process.exit(1);
}
// 2) 找终点：之后第一个整行为反引号（或反引号加分号）的行
let end = -1;
for (let i = start + 1; i < lines.length; i++) {
  const t = lines[i].trim();
  if (t === '`' || t === '`;') {
    end = i;
    break;
  }
}
if (end < 0) {
  console.error('未找到 WORKER_SRC 终点');
  process.exit(1);
}

let cleaned = 0;
for (let i = start + 1; i < end; i++) {
  const l = lines[i] ?? '';
  const t = l.trim();
  // 只动注释行，代码里的字符串一律不碰
  if (!(t.startsWith('*') || t.startsWith('//') || t.startsWith('/*'))) continue;
  if (!l.includes('`')) continue;
  lines[i] = l.split('`').join('');
  cleaned += 1;
}
fs.writeFileSync(p, lines.join('\n'));
console.log(`WORKER_SRC: 行 ${start + 1}..${end + 1}｜清理注释行 ${cleaned} 处反引号`);
