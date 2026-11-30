#!/usr/bin/env node
/**
 * TVBox jar 源单站诊断（不经 server、不经前端）
 *
 * 用法：
 *   SPIDER_DEBUG=1 npx tsx scripts/probe-tvbox-jar-site.ts <sourceId> [home|cat:<tid>|detail:<id>|search:<kw>]
 *
 * ## 为什么要有
 * 引擎把 spider 的 init 异常**吞掉**（为的是不让一个源炸掉整批），结果是
 * 「home 空、category 空」却没有任何错误信息。`/api/run` 只能看到解析后的空列表。
 * 这个脚本直连 sidecar，stderr 会原样打印，配合 `SPIDER_DEBUG=1` 拿到真实栈。
 *
 * 缓存路径与 server 完全一致（`data/tvbox-assets`），所以不会重复下载/转换。
 */
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

import { createTvboxJarRuntime } from '../apps/server/src/tvbox-jar-runtime';

const REPO = process.cwd();
const sourceId = process.argv[2];
const what = process.argv[3] ?? 'home';
if (!sourceId) {
  console.error('用法: probe-tvbox-jar-site.ts <sourceId> [home|cat:<tid>|detail:<id>|search:<kw>]');
  process.exit(2);
}

function loadRaw(id: string): { name: string; raw: Record<string, unknown> } {
  const db = new DatabaseSync(join(REPO, 'data', 'yuedu.db'), { readOnly: true });
  const row = db.prepare('select name, raw from sources where id = ?').get(id) as
    | { name: string; raw: string }
    | undefined;
  db.close();
  if (!row) throw new Error(`源不存在：${id}`);
  return { name: row.name, raw: JSON.parse(row.raw) as Record<string, unknown> };
}

async function main(): Promise<void> {
  const { name, raw } = loadRaw(sourceId);
  console.log(`源：${name}  id=${sourceId}`);
  console.log(`api=${String(raw['api'])}  jar=${String(raw['jar'])}`);

  const rt = createTvboxJarRuntime({
    cacheRoot: join(REPO, 'data', 'tvbox-assets'),
    sidecarAssets: join(REPO, 'packages', 'sidecar-jvm', 'assets'),
    onLog: (m) => console.log(m),
    /**
     * `COOKIE=…` 注入站点/全局 cookie；`PAN=quark:xxx,uc:yyy` 注入按平台 cookie
     * （与 server 的 tvbox-cookies 同一条通道）。用来验证「字段名匹配」是否真的生效。
     */
    ...(process.env['COOKIE'] || process.env['PAN']
      ? {
          cookies: () => {
            const byPan: Record<string, string> = {};
            for (const seg of String(process.env['PAN'] ?? '').split(',')) {
              const i = seg.indexOf(':');
              if (i > 0) byPan[seg.slice(0, i).trim()] = seg.slice(i + 1).trim();
            }
            return { global: String(process.env['COOKIE'] ?? ''), bySite: {}, byPan };
          },
        }
      : {}),
  });

  const t0 = Date.now();
  const prepared = await rt.prepare({
    jar: String(raw['jar'] ?? ''),
    api: String(raw['api'] ?? ''),
    ext: raw['ext'],
    key: String(raw['key'] ?? ''),
    name,
  } as never);
  console.log(`prepare: ${Date.now() - t0}ms → ${prepared.className}`);

  const [kind, arg] = what.includes(':') ? (what.split(/:(.*)/s) as [string, string]) : [what, ''];

  const t1 = Date.now();
  if (kind === 'home') {
    const out = await rt.call(prepared.className, 'homeContent', [true]);
    console.log(`homeContent: ${Date.now() - t1}ms  ${String(out).length} 字节`);
    console.log(String(out).slice(0, 1200));
  } else if (kind === 'cat') {
    // 支持 `cat:<tid>` 与 `cat:<tid>:<page>`（翻页对比用）
    const [tid, pg] = arg.split(':');
    const out = await rt.call(prepared.className, 'categoryContent', [tid, pg ?? '1', false, {}]);
    console.log(`categoryContent(${tid}, p${pg ?? '1'}): ${Date.now() - t1}ms  ${String(out).length} 字节`);
    const parsed = JSON.parse(String(out)) as { list?: { vod_id?: string }[]; total?: number; pagecount?: number };
    console.log(`  list=${parsed.list?.length ?? 0} total=${parsed.total ?? '-'} pagecount=${parsed.pagecount ?? '-'}`);
    console.log(`  首条=${parsed.list?.[0]?.vod_id ?? '-'} 末条=${parsed.list?.[parsed.list.length - 1]?.vod_id ?? '-'}`);
    if (process.env['RAW']) console.log(String(out).slice(0, 1500));
  } else if (kind === 'detail') {
    const out = await rt.call(prepared.className, 'detailContent', [[arg]]);
    console.log(`detailContent(${arg}): ${Date.now() - t1}ms  ${String(out).length} 字节`);
    console.log(String(out).slice(0, 1200));
  } else if (kind === 'search') {
    const out = await rt.call(prepared.className, 'searchContent', [arg, false]);
    console.log(`searchContent(${arg}): ${Date.now() - t1}ms  ${String(out).length} 字节`);
    console.log(String(out).slice(0, 1200));
  } else if (kind === 'play') {
    // home → 首个分类 → 首条 → 详情 → 首集：直接打 playerContent，看 spider 的原始返回
    const homeRaw = String(await rt.call(prepared.className, 'homeContent', [true]));
    const tid = (JSON.parse(homeRaw) as { class?: { type_id?: string }[] }).class?.[0]?.type_id ?? '';
    const catRaw = String(await rt.call(prepared.className, 'categoryContent', [tid, '1', false, {}]));
    const vid = (JSON.parse(catRaw) as { list?: { vod_id?: string }[] }).list?.[0]?.vod_id ?? '';
    const detRaw = String(await rt.call(prepared.className, 'detailContent', [[vid]]));
    const d = (JSON.parse(detRaw) as {
      list?: { vod_play_from?: string; vod_play_url?: string }[];
    }).list?.[0];
    const from = (d?.vod_play_from ?? '').split('$$$')[0] ?? '';
    const firstEp = (d?.vod_play_url ?? '').split('#')[0] ?? '';
    const epUrl = firstEp.includes('$') ? firstEp.slice(firstEp.indexOf('$') + 1) : firstEp;
    console.log(`flag=${from}  ep=${firstEp.split('$')[0]}`);
    const out = await rt.call(prepared.className, 'playerContent', [from, epUrl, [] as string[]]);
    console.log(`playerContent: ${String(out).length} 字节`);
    console.log(String(out).slice(0, 600));
  } else if (kind === 'chain') {
    // 首页 → 第一个分类 → 第一条 → 详情：一次跑完整条链，定位断在哪一层
    const homeRaw = String(await rt.call(prepared.className, 'homeContent', [true]));
    const tid = (JSON.parse(homeRaw) as { class?: { type_id?: string }[] }).class?.[0]?.type_id ?? '';
    console.log(`home: tid=${tid}  ${homeRaw.length} 字节`);
    const catRaw = String(await rt.call(prepared.className, 'categoryContent', [tid, '1', false, {}]));
    const vid = (JSON.parse(catRaw) as { list?: { vod_id?: string }[] }).list?.[0]?.vod_id ?? '';
    console.log(`cat: vid=${vid}  ${catRaw.length} 字节`);
    const detRaw = String(await rt.call(prepared.className, 'detailContent', [[vid]]));
    console.log(`detail: ${detRaw.length} 字节`);
    console.log(detRaw.slice(0, 800));
  }
  rt.dispose();
}

main().catch((e) => {
  console.error('❌', e instanceof Error ? e.stack : e);
  process.exit(1);
});
