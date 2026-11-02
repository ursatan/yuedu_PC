/**
 * `#707`（#537）在源库里检索「字体反爬」能力：queryTTF / queryBase64TTF / replaceFont /
 * 自行解字体映射（fontMap / woff / ttf / font.decode / cmap …）。
 *
 * 输出：源名称 + 源 id + 命中字段 + 命中关键词 + 上下文片段。
 * 只读，不改任何源。
 */
import fs from 'node:fs';
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
const db = new DatabaseSync('data/yuedu.db', { readOnly: true });
const rows = db.prepare('SELECT id, name, raw FROM sources').all();

const PATTERNS = [
  { key: 'queryTTF', re: /queryTTF/ },
  { key: 'queryBase64TTF', re: /queryBase64TTF/ },
  { key: 'replaceFont', re: /replaceFont/ },
  { key: 'fontMap', re: /fontMap|font_map|fontmap/i },
  { key: 'woff/ttf', re: /\bwoff\b|\bttf\b|\bwoff2\b/i },
  { key: 'font.decode', re: /font\.decode|fontFace|font-face|@font-face/i },
  { key: 'cmap/glyph', re: /cmap|glyph|fromCharCode\s*\(\s*0x?e/i },
  { key: 'ttfUrl', re: /\.ttf|\.woff|\.woff2/i },
];

/** 收集叶子（带字段路径），只看规则字段，不看 bookSourceComment 之类元数据 */
const SKIP = new Set(['bookSourceComment', 'bookSourceName', 'bookSourceGroup', 'bookSourceUrl', 'bookSourceCustomTag', 'customButton', 'header', 'jsLib']);
function leaves(v, prefix, out) {
  if (typeof v === 'string') { out.push([prefix, v]); return; }
  if (Array.isArray(v)) { v.forEach((x, i) => leaves(x, `${prefix}[${i}]`, out)); return; }
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) leaves(x, prefix ? `${prefix}.${k}` : k, out);
}

const hits = [];
for (const r of rows) {
  let raw;
  try { raw = JSON.parse(r.raw); } catch { continue; }
  const out = [];
  leaves(raw, '', out);
  for (const [field, text] of out) {
    if (!field || SKIP.has(field.split('.')[0])) continue;
    for (const p of PATTERNS) {
      if (!p.re.test(text)) continue;
      const m = text.match(p.re);
      const i = text.search(p.re);
      hits.push({
        source: r.name, id: r.id, field, pattern: p.key,
        ctx: text.slice(Math.max(0, i - 60), i + 80).replace(/\n/g, '⏎'),
        fnCount: (text.match(/function\s+\w+/g) ?? []).length,
        excerpt: m ? m[0] : '',
      });
    }
  }
}
console.log('total hits', hits.length);
const bySource = new Map();
for (const h of hits) {
  const k = `${h.source} [${h.id}]`;
  (bySource.get(k) ?? bySource.set(k, []).get(k)).push(h);
}
for (const [k, arr] of bySource) {
  console.log('\n===', k, '=>', arr.length, 'hits');
  const seen = new Set();
  for (const h of arr) {
    const key = h.field + '|' + h.pattern + '|' + h.excerpt;
    if (seen.has(key)) continue;
    seen.add(key);
    console.log(`  ${h.field} · ${h.pattern} · ${JSON.stringify(h.ctx)}`);
  }
}
fs.writeFileSync('tmp/707-font-hits.json', JSON.stringify(hits, null, 1));
