#!/usr/bin/env node
/**
 * TVBox jar 源全量体检（home → 首个分类 → 首个详情）
 *
 * 用法：npx tsx scripts/probe-tvbox-jar-survey.ts [id前缀]
 *
 * 输出一行一源，便于直接对比「修前/修后」：
 *   name | api | home=分类/卡片 | cat=卡片 | detail=字节 | 首条错误
 */
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';

import { createTvboxJarRuntime } from '../apps/server/src/tvbox-jar-runtime';

const REPO = process.cwd();
const filter = process.argv[2] ?? 'tvbox:';

interface Row { id: string; name: string; raw: string }

const db = new DatabaseSync(join(REPO, 'data', 'yuedu.db'), { readOnly: true });
const rows = (db.prepare('select id, name, raw from sources where id like ?').all(`${filter}%`) as Row[]);
db.close();

const count = (json: string, key: string): number => {
  try {
    const o = JSON.parse(json) as Record<string, unknown>;
    const v = o[key];
    return Array.isArray(v) ? v.length : 0;
  } catch {
    return -1;
  }
};

async function main(): Promise<void> {
  const rt = createTvboxJarRuntime({
    cacheRoot: join(REPO, 'data', 'tvbox-assets'),
    sidecarAssets: join(REPO, 'packages', 'sidecar-jvm', 'assets'),
  });
  const lines: string[] = [];
  for (const row of rows) {
    const raw = JSON.parse(row.raw) as Record<string, unknown>;
    const api = String(raw['api'] ?? '');
    const t0 = Date.now();
    let home = '-';
    let cat = '-';
    let detail = '-';
    let err = '';
    try {
      const prepared = await rt.prepare({
        jar: String(raw['jar'] ?? ''),
        api,
        ext: raw['ext'],
        key: String(raw['key'] ?? ''),
        name: row.name,
      } as never);
      const homeRaw = String(await rt.call(prepared.className, 'homeContent', [true]));
      const classes = count(homeRaw, 'class');
      const items = count(homeRaw, 'list');
      home = `${classes}/${items}`;
      const first = (() => {
        try {
          const arr = (JSON.parse(homeRaw) as { class?: { type_id?: string }[] }).class ?? [];
          return arr[0]?.type_id ?? '';
        } catch {
          return '';
        }
      })();
      if (first) {
        const catRaw = String(await rt.call(prepared.className, 'categoryContent', [first, '1', false, {}]));
        cat = String(count(catRaw, 'list'));
        const vid = (() => {
          try {
            const arr = (JSON.parse(catRaw) as { list?: { vod_id?: string }[] }).list ?? [];
            return arr[0]?.vod_id ?? '';
          } catch {
            return '';
          }
        })();
        if (vid) {
          const detRaw = String(await rt.call(prepared.className, 'detailContent', [[vid]]));
          detail = String(detRaw.length);
        }
      }
    } catch (e) {
      err = (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 90);
    }
    const line = `${row.name}\t${api}\thome=${home}\tcat=${cat}\tdetail=${detail}\t${err}\t${Date.now() - t0}ms`;
    lines.push(line);
    console.log(line);
  }
  writeFileSync(join(REPO, 'tmp', 'tvbox-survey.txt'), lines.join('\n'), 'utf8');
  rt.dispose();
  const ok = lines.filter((l) => /home=\d+\/\d+/.test(l) && !/\thome=0\/0/.test(l)).length;
  console.log(`\n合计 ${lines.length} 源，home 出数据 ${ok} 源`);
}

main().catch((e) => {
  console.error('❌', e instanceof Error ? e.stack : e);
  process.exit(1);
});
