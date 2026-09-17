/**
 * 发现页（exploreUrl / 分类条 / 分类内容）诊断 —— 支持 HTML 实体还原对照。
 *
 * 背景：中文源包常以 HTML 页面形式分发，字段里会出现 `&lt;js&gt;` / `&amp;` / `&quot;`。
 * Legado 的 `<js>` 标记一旦变成 `&lt;js&gt;` 就**不再被识别为内联脚本** → 分类条为空或分类解析失败。
 * 本探针用「同一份源 + 是否做实体还原」两路对照，判定这是**导入容错缺口**还是源侧问题。
 *
 * 用法：pnpm exec tsx tmp/probe-explore.mts <名称片段> [UNESCAPE=1]
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '../packages/core/src/index';

const want = process.argv[2] ?? '松鹤';
const doUnescape = process.env['UNESCAPE'] === '1';

function unescapeHtml(s: string): string {
  const narrow = process.env['NARROW'] === '1';
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(narrow ? /$^/ : /&quot;/g, '"')
    .replace(narrow ? /$^/ : /&#39;/g, "'")
    .replace(narrow ? /$^/ : /&apos;/g, "'");
}

/** 从 overlay（导入源）或语料目录取源 */
function loadSource(frag: string): Record<string, unknown> {
  const overlay = JSON.parse(readFileSync('data/imported-sources.json', 'utf8')) as {
    sources?: Array<{ name?: string; raw?: Record<string, unknown> }>;
  };
  const hit = (overlay.sources ?? []).find((s) => String(s.name ?? '').includes(frag));
  if (hit?.raw) return hit.raw;
  const dir = 'data/sources/book-482';
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      const j = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Record<string, unknown>;
      if (String(j['bookSourceName'] ?? '').includes(frag)) return j;
    }
  }
  throw new Error(`找不到源：${frag}`);
}

let raw = loadSource(want);
console.log('源：', raw['bookSourceName']);
console.log('HTML 实体还原：', doUnescape ? 'ON' : 'off');

if (doUnescape) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) out[k] = typeof v === 'string' ? unescapeHtml(v) : v;
  raw = out;
}
console.log('exploreUrl 前 60：', JSON.stringify(String(raw['exploreUrl'] ?? '').slice(0, 60)));

const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) throw new Error('compile 失败');
const rule = compiled.rule;

const reqs: Array<{ url: string; headers: Record<string, string> }> = [];
const ctx = {
  reqId: 'explore',
  sourceId: String(raw['bookSourceUrl'] ?? ''),
  signal: new AbortController().signal,
  http: {
    async request(url: string, opts?: { headers?: Record<string, string> }) {
      reqs.push({ url, headers: { ...(opts?.headers ?? {}) } });
      try {
        const r = await fetch(url, { headers: opts?.headers ?? {}, signal: AbortSignal.timeout(20000) });
        const body = await r.text();
        console.log(
          `   [http] ${r.status} ct=${r.headers.get('content-type') ?? ''} len=${body.length} ${url.slice(0, 110)}`,
        );
        if (r.status >= 400 || body.trimStart().startsWith('<')) {
          console.log(`   [http] 非预期响应头 200 字：${body.slice(0, 200).replace(/\s+/g, ' ')}`);
          console.log(`   [http] 请求头：${JSON.stringify(opts?.headers ?? {}).slice(0, 300)}`);
        }
        return { status: r.status, headers: {}, body, url };
      } catch (e) {
        const err = e as Error & { cause?: { code?: string } };
        console.log(`   [http] ${url}\n   [http] 失败：${err.message}${err.cause ? ` cause=${err.cause.code}` : ''}`);
        return { status: 0, headers: {}, body: '', url };
      }
    },
  },
  sandbox: { async eval() { return ''; } },
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
} as never;

const eng = new LegadoEngine();

/** 引擎会 throw EngineError（server 把它转成 502）；探针里要抓出来打印原文 */
function showErr(tag: string, e: unknown): void {
  const err = e as { message?: string; code?: string; detail?: { input?: string; rule?: string; stack?: string } };
  console.log(`${tag} 抛错：${err.code ?? ''} ${err.message ?? String(e)}`);
  if (err.detail?.input) console.log(`   input=${String(err.detail.input).slice(0, 240)}`);
  if (err.detail?.rule) console.log(`   rule=${String(err.detail.rule).slice(0, 160)}`);
  if (err.detail?.stack) console.log(`   stack=${String(err.detail.stack).split('\n').slice(0, 4).join(' ⏎ ')}`);
}

let home: {
  filters?: Array<{ key: string; options: Array<{ name: string; value?: string }> }>;
  error?: string;
  detail?: { input?: string };
  hint?: string;
};
try {
  home = (await eng.home(rule, { action: 'home' }, ctx)) as unknown as never;
} catch (e) {
  showErr('发现页', e);
  home = {};
}
const opts = home.filters?.[0]?.options ?? [];
console.log(`\n分类条：${opts.length} 项 | error=${home.error ?? '无'}${home.detail?.input ? ` | input=${String(home.detail.input).slice(0, 160)}` : ''}`);
for (const o of opts.slice(0, 6)) console.log(`   - ${String(o.name).slice(0, 60)} → ${String(o.value ?? '').slice(0, 80)}`);

const target = opts.find((o) => !String(o.name).startsWith('ERROR') && o.value);
if (!target) {
  console.log('\n（没有可点分类，跳过分类内容测试）');
} else {
  console.log(`\n点击分类「${target.name}」→`);
  try {
    const cat = (await eng.category(rule, { action: 'home', filters: { explore: String(target.value) } }, ctx)) as unknown as {
      items?: unknown[];
    };
    console.log(`   items=${cat.items?.length ?? 0} | 无错误`);
  } catch (e) {
    showErr('   分类内容', e);
  }
}
console.log(`\n共发起 ${reqs.length} 次请求：`);
for (const r of reqs.slice(0, 6)) console.log(`   ${r.url.slice(0, 150)}`);
