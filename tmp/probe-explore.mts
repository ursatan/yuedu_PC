/**
 * 单源**发现页**探针：跑 exploreUrl 脚本，打印分类数量 / 失败原因 / 原始请求。
 *
 *   npx tsx tmp/probe-explore.mts <源id>            # 只跑 exploreUrl（默认）
 *   npx tsx tmp/probe-explore.mts <源id> --cat=3    # 再点第 3 个分类拉列表
 *
 * 为什么要独立探针：`home` 的失败**不会抛错**——exploreUrl 脚本抛异常时引擎按
 * `onFailure` 降级成「只有一个 ERROR 选项」或空列表，前端只显示「未加载分类」，
 * 中间态（异常消息、请求数、返回长度）在日志里看不到。
 */
import fs from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createVariableStore, createMemoryKeyValueStore, createTraceSink } from '../packages/core/src/index';

const id = process.argv[2]!;
const catArg = process.argv.find((a) => a.startsWith('--cat='));
if (!id) {
  console.error('用法：npx tsx tmp/probe-explore.mts <源id> [--cat=N]');
  process.exit(1);
}

let raw: Record<string, unknown> | undefined;
for (const f of fs.readdirSync('data').filter((x) => /^imported-sources/.test(x) && !x.endsWith('.bak'))) {
  const j = JSON.parse(fs.readFileSync('data/' + f, 'utf8'));
  const list = Array.isArray(j.sources) ? j.sources : Object.values(j.sources ?? {});
  for (const s of list as any[]) if (s?.id === id) raw = s.raw;
}
if (!raw) {
  try {
    raw = JSON.parse(fs.readFileSync(`data/sources/book-482/${id}.json`, 'utf8'));
  } catch {
    console.error('找不到源', id);
    process.exit(1);
  }
}
const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) {
  console.error('compile 失败：', JSON.stringify(compiled.issues));
  process.exit(1);
}
console.log(`源：${raw['bookSourceName']} | ${raw['bookSourceUrl']}`);

let n = 0;
const ctx: any = {
  reqId: 'probe-explore',
  sourceId: id,
  signal: new AbortController().signal,
  storage: createMemoryKeyValueStore(),
  trace: createTraceSink('probe-explore', { silent: true } as never),
  variables: createVariableStore(),
  http: {
    async request(url: string, opts?: any) {
      const method = opts?.method ?? 'GET';
      console.log(`\n→ [${++n}] ${method} ${String(url).slice(0, 200)}`);
      const keys = Object.keys(opts?.headers ?? {});
      if (keys.length) console.log(`     头: ${keys.join(', ')}`);
      try {
        const r = await fetch(url, {
          method,
          headers: (opts?.headers ?? {}) as Record<string, string>,
          ...(typeof opts?.body === 'string' ? { body: opts.body } : {}),
          signal: AbortSignal.timeout(25_000),
          redirect: 'follow',
        });
        const t = await r.text();
        console.log(`     ← ${r.status} len=${t.length} | ${t.slice(0, 160).replace(/\s+/g, ' ')}`);
        return { status: r.status, headers: Object.fromEntries(r.headers), body: t, url: r.url };
      } catch (e) {
        console.log(`     ← 抛错 ${String((e as Error).message).slice(0, 120)}`);
        throw e;
      }
    },
  },
};

const engine = new LegadoEngine();
process.on('unhandledRejection', (e) => {
  console.log('[unhandledRejection]', String((e as Error)?.message ?? e).slice(0, 300));
  process.exit(2);
});

const out = await engine.home(compiled.rule, { mode: 'home', page: 1, filters: {} } as any, ctx);
console.log('\n[home 返回字段]', Object.keys(out as any).join(','));
console.log('[filters]', JSON.stringify((out as any).filters)?.slice(0, 900));
const cats = (out as any).filters?.[0]?.options ?? [];
console.log(`\n=== 分类/条目 ${cats.length} 个 ===`);
for (const [i, c] of cats.entries()) {
  const v = String(c.value ?? '').replace(/\s+/g, ' ');
  console.log(`  [${i}] ${c.header ? '(标题)' : ''}${c.name}${c.kind ? ' <' + c.kind + '>' : ''} → ${v.slice(0, 70)}`);
}

const catIdx = catArg ? Number(catArg.split('=')[1]) : -1;
if (catIdx >= 0 && cats[catIdx]) {
  const c = cats[catIdx];
  const url = c.value ?? c.url ?? '';
  console.log(`\n=== 点分类 [${catIdx}] ${c.title} → ${String(url)} ===`);
  const lr = await engine.category(compiled.rule, { mode: 'category', page: 1, filters: { explore: String(url) } } as any, ctx);
  console.log(`条目 ${(lr.items ?? []).length} 条`);
  console.log(JSON.stringify((lr.items ?? []).slice(0, 5), null, 1).slice(0, 1200));
}
