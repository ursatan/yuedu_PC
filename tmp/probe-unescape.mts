import { readFileSync } from 'node:fs';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';

const ov = JSON.parse(readFileSync('data/imported-sources.json', 'utf8')) as { sources: Array<{ id: string; raw: Record<string, unknown> }> };
const s = ov.sources.find((x) => String(x.raw?.bookSourceName ?? '').includes('番茄听书'));
if (!s) throw new Error('not found');
const rawBefore = JSON.parse(JSON.stringify(s.raw)) as Record<string, unknown>;
const out = compileBookSource(s.raw);
console.log('compile ok =', out.ok);
console.log('issues =', JSON.stringify(out.issues));
const keys = ['searchUrl', 'header'];
for (const k of keys) {
  const a = String(rawBefore[k] ?? '');
  const b = String((s.raw as Record<string, unknown>)[k] ?? '');
  if (a !== b) {
    console.log(`\n### ${k} 被改写（前 ${a.length} → 后 ${b.length}）`);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (a[i] !== b[i]) {
        console.log('  首个差异 @', i, JSON.stringify(a.slice(Math.max(0, i - 40), i + 40)), '→', JSON.stringify(b.slice(Math.max(0, i - 40), i + 40)));
        break;
      }
    }
  } else if (a) console.log(`${k} 未变（长度 ${a.length}）`);
}
console.log('\nsearchUrl 前 200：', JSON.stringify(String((s.raw as Record<string, unknown>)['searchUrl'] ?? '').slice(0, 200)));
