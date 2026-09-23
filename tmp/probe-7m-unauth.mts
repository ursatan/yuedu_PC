/**
 * ② 🏷七猫四合一本地版「发现页无内容卡片：站点返回 {"Status":"Unauthorized"}」——因果对照.
 *
 * 做法：用引擎真跑一次分类请求，**抓住它实际发出的 URL + 全部请求头**，
 * 然后用同一份 URL 做变量重放（保留/去掉某几个头），看站点的响应如何变化。
 * 这样能把「站点侧要求」与「引擎侧漏发/发错」分开，而不是靠猜。
 *
 * 用法：pnpm exec tsx tmp/probe-7m-unauth.mts
 */
import { readFileSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '../packages/core/src/index';

const raw = JSON.parse(readFileSync('data/sources/book-482/________.json', 'utf8')) as Record<string, unknown>;
const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) throw new Error(`compile 失败：${JSON.stringify(compiled.issues)}`);
const rule = compiled.rule;

type Cap = { url: string; method: string; headers: Record<string, string>; body?: string; status: number; resp: string };
const caps: Cap[] = [];

const ctx = {
  reqId: 'probe-7m',
  sourceId: String(raw['bookSourceUrl'] ?? ''),
  signal: new AbortController().signal,
  http: {
    async request(url: string, opts?: { headers?: Record<string, string>; method?: string; body?: unknown }) {
      const method = opts?.method ?? 'GET';
      const body = typeof opts?.body === 'string' ? opts.body : undefined;
      const r = await fetch(url, {
        method,
        headers: (opts?.headers ?? {}) as Record<string, string>,
        ...(body !== undefined ? { body } : {}),
        signal: AbortSignal.timeout(30_000),
        redirect: 'follow',
      });
      const t = await r.text();
      caps.push({ url, method, headers: (opts?.headers ?? {}) as Record<string, string>, body, status: r.status, resp: t });
      return { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? '' }, body: t, url };
    },
  },
  sandbox: { async eval() { return ''; } },
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
} as never;

const eng = new LegadoEngine();
console.log('=== 引擎侧分类请求（探索模式 novel → 推荐榜）===');
const home = (await eng.home(rule, { action: 'home', page: 1 }, ctx)) as unknown as {
  filters?: Array<{ key: string; options: Array<{ name: string; value: string }> }>;
};
const g = (home.filters ?? [])[0];
const opt = (g?.options ?? []).find((o) => o.name === '推荐榜') ?? (g?.options ?? [])[1];
console.log('选中选项:', opt?.name, '| value=', JSON.stringify(String(opt?.value)).slice(0, 60));

const before = caps.length;
await eng.category(rule, { action: 'category', page: 1, filters: { [g?.key ?? 'explore']: String(opt?.value) } }, ctx);
const cap = caps.slice(before).find((c) => c.url.includes('leader-board'));
if (!cap) {
  console.log('⚠️ 没抓到 leader-board 请求，抓到的是：', caps.slice(before).map((c) => c.url).join('\n  '));
  process.exit(1);
}
console.log(`\n→ ${cap.method} ${cap.url}`);
console.log('头部键值（值只打长度 + 前后 8 字）:');
for (const [k, v] of Object.entries(cap.headers)) {
  console.log(`   ${k.padEnd(16)} len=${String(v).length} ${String(v).slice(0, 8)}…${String(v).slice(-8)}`);
}
console.log('响应:', cap.status, cap.resp.slice(0, 160));

// —— 变量重放：同一 URL，逐项调整请求头 ——
async function replay(label: string, headers: Record<string, string>) {
  try {
    const r = await fetch(cap!.url, { headers, signal: AbortSignal.timeout(25_000) });
    const t = await r.text();
    console.log(`\n【${label}】${r.status} len=${t.length} | ${t.slice(0, 130).replace(/\s+/g, ' ')}`);
  } catch (e) {
    console.log(`\n【${label}】抛错 ${String((e as Error).message).slice(0, 100)}`);
  }
}

const H = cap.headers;
await replay('① 原样重放（引擎发出的全部头）', H);
await replay('② 去掉 sign', Object.fromEntries(Object.entries(H).filter(([k]) => k.toLowerCase() !== 'sign')));
await replay('③ 去掉 qm-params', Object.fromEntries(Object.entries(H).filter(([k]) => k.toLowerCase() !== 'qm-params')));
await replay('④ 只留 authorization + user-agent', {
  ...(H['authorization'] ? { authorization: H['authorization'] } : {}),
  'user-agent': H['user-agent'] ?? H['User-Agent'] ?? '',
});
await replay('⑤ 只留 authorization（无 UA）', H['authorization'] ? { authorization: H['authorization'] } : {});
await replay('⑥ 把头名的 authorization 改成 AUTHORIZATION', {
  ...H,
  AUTHORIZATION: H['authorization'] ?? '',
});
await replay('⑦ 完全不带头', {});
