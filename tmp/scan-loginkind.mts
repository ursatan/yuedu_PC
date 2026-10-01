/** 语料里 loginKind 的分布 + 找几个可用作探针样本的源（避开会自动弹真窗口的 url 形态） */
import { readFileSync, readdirSync } from 'node:fs';
import { classifyLoginUrl } from '../packages/engine-legado/src/model/login';

const dir = 'data/sources/book-482';
const byKind: Record<string, string[]> = {};
for (const f of readdirSync(dir)) {
  if (!f.endsWith('.json')) continue;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as Record<string, unknown>;
  } catch {
    continue;
  }
  const plan = classifyLoginUrl(o['loginUrl'], o['loginUi']);
  (byKind[plan.kind] ??= []).push(`${String(o['bookSourceName'])} [${f}]`);
}
for (const [k, v] of Object.entries(byKind)) {
  console.log(`${k.padEnd(12)} ${v.length} 源`);
  for (const n of v.slice(0, 6)) console.log('    ', n.slice(0, 95));
}
console.log('\n=== 含「腾讯漫画」的源 ===');
for (const v of Object.values(byKind)) for (const n of v) if (n.includes('腾讯漫画')) console.log('    ', n);
