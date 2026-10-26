/** #640：loadDir 去掉 `_` 前缀过滤后，真实目录能加载多少源、哪几个是「原来被丢弃的」 */
import fs from 'node:fs';
import path from 'node:path';
import { EngineHub } from '../packages/facade/src/hub';
import { LegadoEngine } from '../packages/engine-legado/src/index';
import { RssEngine } from '../packages/engine-rss/src/index';

const DIR = 'data/sources/book-482';
const hub = new EngineHub();
hub.registerEngine(new LegadoEngine());
hub.registerEngine(new RssEngine());

const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.json'));
const loaded = hub.loadDir(DIR);
console.log(`文件 ${files.length} 个 → 加载 ${loaded.length} 条`);

// 哪些「下划线开头」的加载成功了 / 失败原因
const under = files.filter((f) => f.startsWith('_'));
for (const f of under) {
  const id = f.replace(/\.json$/, '');
  const s = hub.sources.get(id);
  if (s) console.log(`  ✅ ${f} → ${s.name}`);
  else {
    let why = '?';
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
      const c = new LegadoEngine().compile(raw);
      why = c.ok ? '编译通过但未入库(?)' : (c.issues?.[0] as { message?: string })?.message ?? '编译失败';
    } catch (e) {
      why = 'JSON 坏: ' + (e as Error).message.slice(0, 60);
    }
    console.log(`  ⛔ ${f} 跳过：${why}`);
  }
}
