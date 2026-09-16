/**
 * #71 深入隔离：全免漫画 ruleToc.chapterList 到底哪一步失败。
 * 做法：保持源不变，只**改写 chapterList 规则**做对照实验（逐级加复杂度），看章节数变化。
 *
 *   A. `$.data`                        —— 纯 JSONPath（验证响应体 JSON 路径）
 *   B. `<js>String(java.getString("$.data"))</js>` —— JSONPath + java 桥（worker RPC）
 *   C. `<js>...replace(/arsadata/,"")</js>`        —— 加上 replace
 *   D. 源原始规则                        —— 完整（含 AES）
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LegadoEngine } from '../packages/engine-legado/src/index';
import {
  createMemoryKeyValueStore,
  createTraceSink,
  createVariableStore,
  createWorkerSandboxPool,
  type EngineContext,
  type HttpClient,
} from '../packages/core/src/index';

const DIR = join(process.cwd(), 'apps', 'desktop', 'book-482');
const FILE = 'https___api-cdn.kaimanhua.com_.json';
const KW = '斗破';

const realHttp: HttpClient = {
  async request(url, opts) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30_000);
    try {
      const r = await fetch(url, {
        method: opts?.method ?? 'GET',
        headers: opts?.headers as Record<string, string> | undefined,
        redirect: 'follow',
        signal: ctrl.signal,
      });
      const headers: Record<string, string> = {};
      r.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
      return { status: r.status, headers, body: await r.text(), url };
    } catch {
      return { status: 0, headers: {}, body: '', url };
    } finally {
      clearTimeout(timer);
    }
  },
};

const pool = createWorkerSandboxPool({ size: 2 });
function ctx(): EngineContext {
  return {
    reqId: 'cl', sourceId: 'cl', signal: new AbortController().signal,
    http: realHttp, sandbox: pool, trace: createTraceSink(),
    variables: createVariableStore(), storage: createMemoryKeyValueStore(),
  };
}

const raw = JSON.parse(readFileSync(join(DIR, FILE), 'utf-8')) as Record<string, unknown>;
const engine = new LegadoEngine();
const c0 = engine.compile(raw);
if (!c0.ok || !c0.rule) { console.log('compile 失败'); process.exit(1); }

const s = await engine.search(c0.rule, { action: 'search', keyword: KW }, ctx());
const item = (s.items ?? [])[0] as Record<string, unknown> | undefined;
if (!item) { console.log('无搜索结果'); process.exit(1); }

async function chaptersWith(label: string, override: string | null): Promise<void> {
  const raw2 = JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
  if (override !== null) {
    (raw2['ruleToc'] as Record<string, unknown>)['chapterList'] = override;
  }
  const cc = engine.compile(raw2);
  if (!cc.ok || !cc.rule) { console.log(`${label}: compile 失败`); return; }
  try {
    const d = (await engine.detail(cc.rule, { action: 'detail', id: JSON.stringify(item.payload ?? {}) }, ctx())) as {
      chapters?: unknown[]; hint?: string;
    };
    const chs = d.chapters ?? [];
    const head = chs.slice(0, 2).map((x) => JSON.stringify((x as { title?: string }).title));
    console.log(`${label}\n   → chapters=${chs.length} hint=${String(d.hint ?? '').slice(0, 90)} ${head.length ? '前2=' + head.join(',') : ''}`);
  } catch (e) {
    console.log(`${label}\n   → 抛错 ${String(e).slice(0, 160)}`);
  }
}

const orig = ((raw['ruleToc'] as Record<string, unknown>)['chapterList'] as string) ?? '';
console.log(`原始 chapterList（前 160 字）：${JSON.stringify(orig.slice(0, 160))}\n`);

await chaptersWith('A. 纯 JSONPath  $.data', '$.data');
await chaptersWith('B. <js>String(java.getString("$.data"))</js>', '<js>String(java.getString("$.data"));</js>');
await chaptersWith('C. <js>...replace(/arsadata/,"")</js>', '<js>String(java.getString("$.data")).replace(/arsadata/,"");</js>');
await chaptersWith('D. 源原始规则', null);
process.exit(0);
