/**
 * `#252` 实验：把 Java 内联标志 `(?i)/(?m)/(?s)` 转译成 JS flags 后，
 * 用户的真实规则还会不会把正文吞掉？（决定「光修标志够不够」）
 */
import fs from 'node:fs';
import path from 'node:path';

const TMP = path.resolve('tmp/repro-252');
const rules = JSON.parse(fs.readFileSync(path.join(TMP, 'rules.json'), 'utf8'));
const INLINE = /\(\?([a-zA-Z]+)\)/g;

/** Java 内联标志 → JS flags（只支持 i/m/s；U/x 另行留痕） */
function toJs(pattern) {
  const flags = new Set(['g']);
  let out = pattern;
  let m;
  INLINE.lastIndex = 0;
  while ((m = INLINE.exec(pattern))) {
    const at = m.index;
    const fs2 = m[1].split('');
    if (at < 3) for (const f of fs2) if ('ims'.includes(f)) flags.add(f);
    // 中间出现的标志：Java 只作用于其后半段 ⇒ 本仓无力等价实现，直接去掉（少匹配、不吞字）
  }
  out = pattern.replace(INLINE, '');
  return { re: new RegExp(out, [...flags].join('')), flags: [...flags].join('') };
}

for (const idx of ['1', '3', '8']) {
  const raw = fs.readFileSync(path.join(TMP, `ch-${idx}.txt`), 'utf8');
  let cur = raw;
  const content = rules.filter((r) => r.isEnabled && r.scopeContent == 1 && r.pattern);
  for (const r of content) {
    if (r.replacement.startsWith('@js:')) continue;
    let next;
    try { next = cur.replace(toJs(r.pattern).re, r.replacement); } catch { continue; }
    const d = next.length - cur.length;
    if (d < -50) console.log(`  ch-${idx} 删 ${String(d).padStart(6)}  ord=${r.order} 「${r.name}」 (${cur.length} → ${next.length})`);
    cur = next;
  }
  console.log(`ch-${idx}: ${raw.length} → ${cur.length}（保留 ${((cur.length / raw.length) * 100).toFixed(1)}%）`);
}
