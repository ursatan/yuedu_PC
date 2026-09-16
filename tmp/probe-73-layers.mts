/**
 * #73 分层定位：chapterList 的「<js> 段 → 紧随其后的 JSON 段」这条链在哪一层断。
 *
 * 对照组（保持其余规则不变，只换 chapterList）：
 *   G. `<js>"[...]"</js>`            —— 纯 JS 返回 JSON 数组字面量（不依赖任何 RPC）
 *   H. `<js>JSON.stringify({...})</js>` + `$.chapters[*]` —— 纯 JS → JSON 段
 *   I. `<js>String(java.getString("$.data"))</js>` + `$.chapters[*]` —— 引入 java RPC
 *   J. 源原始规则（含 AES）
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
    reqId: 'cl2', sourceId: 'cl2', signal: new AbortController().signal,
    http: realHttp, sandbox: pool, trace: createTraceSink(),
    variables: createVariableStore(), storage: createMemoryKeyValueStore(),
  };
}

const raw = JSON.parse(readFileSync(join(DIR, FILE), 'utf-8')) as Record<string, unknown>;
const engine = new LegadoEngine();
const c0 = engine.compile(raw);
if (!c0.ok || !c0.rule) { console.log('compile 失败'); process.exit(1); }

// 直接用固定 payload（避免 search 依赖）
const payload = { bookUrl: 'https://api-cdn.kaimanhua.com/comic-api/v2/comic/getcomicdata?comic_id=86351&client-type=android&productname=qmmh&client-channel=xiaomi&platformname=android&client-version=1.4.8' };

async function run(label: string, chapterList: string | null): Promise<void> {
  const r2 = JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
  if (chapterList !== null) (r2['ruleToc'] as Record<string, unknown>)['chapterList'] = chapterList;
  const cc = engine.compile(r2);
  if (!cc.ok || !cc.rule) { console.log(`${label}\n   → compile 失败：${cc.issues?.map((i) => i.message).join(';')}`); return; }
  try {
    const d = (await engine.detail(cc.rule, { action: 'detail', id: JSON.stringify(payload) }, ctx())) as {
      chapters?: Array<{ title?: string }>; hint?: string;
    };
    const chs = d.chapters ?? [];
    const names = chs.slice(0, 3).map((x) => JSON.stringify(x.title));
    console.log(`${label}\n   → chapters=${chs.length} ${names.length ? '前3=' + names.join(',') : ''} hint=${String(d.hint ?? '').slice(0, 60)}`);
  } catch (e) {
    console.log(`${label}\n   → 抛错 ${String(e).slice(0, 130)}`);
  }
}

await run('G. <js>JSON 数组字面量</js> + $.chapters[*]（纯 JS，无 RPC）',
  '<js>"[{\\"chapter_name\\":\\"甲\\",\\"chapter_urlid\\":\\"1\\"},{\\"chapter_name\\":\\"乙\\",\\"chapter_urlid\\":\\"2\\"}]"</js>\n$.chapters[*]');
await run('H. <js>JSON.stringify(对象)</js> + $.chapters[*]（纯 JS，无 RPC）',
  '<js>JSON.stringify({chapters:[{chapter_name:"丙",chapter_urlid:"3"}]});</js>\n$.chapters[*]');
await run('I. <js>JSON.parse(java.ajax(bookUrl)) ...</js> + $.chapters[*]（含 java.ajax RPC）',
  '<js>var o=JSON.parse(java.ajax(bookUrl));JSON.stringify({chapters:[{chapter_name:"丁",chapter_urlid:"4"}]});</js>\n$.chapters[*]');
await run('J. 源原始规则（含 java.getString + AES）', null);
process.exit(0);
