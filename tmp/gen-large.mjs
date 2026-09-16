// 生成真实结构的大文件,用于端到端导入联调
// 场景 A: ~25MB 的 Legado 书源 JSON 数组(基于 apps/desktop/book-482 真实源,改名改 URL 造唯一条目)
// 场景 B: ~20MB 的 MacCMS「name,apiUrl」纯文本清单(每行一条,非 JSON)
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'F:/yuedu_PC';
const BOOK_DIR = path.join(ROOT, 'apps/desktop/book-482');
const OUT = path.join(ROOT, 'tmp');
fs.mkdirSync(OUT, { recursive: true });

// ---------- 场景 A: 真实结构 Legado 合集 ----------
const files = fs.readdirSync(BOOK_DIR).filter((f) => f.endsWith('.json'));
const base = [];
for (const f of files) {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(BOOK_DIR, f), 'utf-8'));
    if (o && typeof o === 'object' && o.bookSourceUrl) base.push(o);
  } catch {
    /* skip malformed */
  }
}
console.log(`[A] 读取真实书源 ${base.length} 条, 单条约 ${(base.reduce((s, o) => s + JSON.stringify(o).length, 0) / base.length / 1024).toFixed(1)}KB`);

// 目标 ~25MB: 循环复用真实源,改 name/url 保证唯一
const TARGET_BYTES = 25 * 1024 * 1024;
const arr = [];
let i = 0;
let bytes = 0;
while (bytes < TARGET_BYTES) {
  const tpl = base[i % base.length];
  const v = Math.floor(i / base.length);
  const o = JSON.parse(JSON.stringify(tpl));
  o.bookSourceName = `${tpl.bookSourceName ?? '源'}·批量${v}#${i % base.length}`;
  o.bookSourceUrl = `https://bulk-${i}.example.com`;
  const s = JSON.stringify(o);
  arr.push(s);
  bytes += s.length;
  i++;
}
const aText = '[' + arr.join(',') + ']';
fs.writeFileSync(path.join(OUT, 'real-25mb.json'), aText, 'utf-8');
console.log(`[A] 生成 ${arr.length} 条, 文件大小 ${(aText.length / 1024 / 1024).toFixed(2)}MB -> tmp/real-25mb.json`);

// ---------- 场景 B: 真实结构 MacCMS 文本清单 ----------
// 先攒一些真实 apiUrl 样式(来自 cms 目录若有的话,否则用模板域名)
const cmsSeeds = [
  'https://api.cms1.example.com/inc/apis.php',
  'https://api.cms2.example.com/inc/apis.php',
  'https://maccms.example.org/inc/apis.php',
  'https://vod.example.net/inc/apis.php',
  'https://api.example.cn/inc/apis.php',
];
const B_TARGET = 20 * 1024 * 1024;
const lines = [];
let lb = 0;
let j = 0;
while (lb < B_TARGET) {
  const name = `影视源批量${j}`;
  const api = cmsSeeds[j % cmsSeeds.length].replace('example', `s${j}`);
  const line = `${name},${api}\n`;
  lines.push(line);
  lb += line.length;
  j++;
}
const bText = lines.join('');
fs.writeFileSync(path.join(OUT, 'cms-20mb.txt'), bText, 'utf-8');
console.log(`[B] 生成 ${lines.length} 行 CMS 清单, 文件大小 ${(bText.length / 1024 / 1024).toFixed(2)}MB -> tmp/cms-20mb.txt`);
