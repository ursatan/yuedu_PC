/**
 * #73 第二阶段：把「真实规则的两个关键步骤」的结果变成**可观察的章节标题**。
 * 手法：外层仍用 <js>+JSON 段（已证明可用），把待测表达式的返回值塞进 chapter_name。
 *
 *   K. java.getString("$.data") 的前 60 字符        —— 看 RPC 桥给了什么
 *   L. java.aesBase64DecodeToString(...) 的前 60 字符 —— 看 worker 里的 AES 桥
 *   M. 源原始两步（getString → replace → AES）的结果长度 —— 看真实链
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
    reqId: 'l', sourceId: 'l', signal: new AbortController().signal,
    http: realHttp, sandbox: pool, trace: createTraceSink(),
    variables: createVariableStore(), storage: createMemoryKeyValueStore(),
  };
}

const raw = JSON.parse(readFileSync(join(DIR, FILE), 'utf-8')) as Record<string, unknown>;
const engine = new LegadoEngine();
const c0 = engine.compile(raw);
if (!c0.ok || !c0.rule) { console.log('compile 失败'); process.exit(1); }

const payload = { bookUrl: 'https://api-cdn.kaimanhua.com/comic-api/v2/comic/getcomicdata?comic_id=86351&client-type=android&productname=qmmh&client-channel=xiaomi&platformname=android&client-version=1.4.8' };

/** 把待测 JS 表达式的字符串化结果塞进章节标题 */
function probeRule(expr: string): string {
  // 注意：整段必须是 <js>…</js>，返回值经 JSON.stringify 包成章节数组
  return [
    '<js>',
    'var __v;',
    'try { __v = ' + expr + '; } catch (e) { __v = "ERR:" + (e && e.message ? e.message : e); }',
    'JSON.stringify({chapters:[{chapter_name:String(__v).slice(0,120),chapter_urlid:"1"}]});',
    '</js>',
    '$.chapters[*]',
  ].join('\n');
}

async function run(label: string, chapterList: string): Promise<void> {
  const r2 = JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
  (r2['ruleToc'] as Record<string, unknown>)['chapterList'] = chapterList;
  const cc = engine.compile(r2);
  if (!cc.ok || !cc.rule) { console.log(`${label}\n   → compile 失败`); return; }
  try {
    const d = (await engine.detail(cc.rule, { action: 'detail', id: JSON.stringify(payload) }, ctx())) as {
      chapters?: Array<{ title?: string }>;
    };
    const chs = d.chapters ?? [];
    console.log(`${label}\n   → chapters=${chs.length} 观察值=${JSON.stringify(chs[0]?.title)}`);
  } catch (e) {
    console.log(`${label}\n   → 抛错 ${String(e).slice(0, 140)}`);
  }
}

await run('K. java.getString("$.data") 的前 120 字符', probeRule('java.getString("$.data")'));
await run('L. java.getString("@js:1+1") 之类简单 RPC 对照', probeRule('java.getString("$.status")'));
await run(
  'M. 真实两步：getString → replace → aesBase64DecodeToString 的长度',
  probeRule(
    'String(java.aesBase64DecodeToString(String(java.getString("$.data")).replace(/arsadata/,""),"4548ded8c9e02690","AES/CBC/PKCS5Padding","1992360ee9bc4f8f")).length',
  ),
);
await run(
  'N. 只做 replace（不 AES）的长度',
  probeRule('String(java.getString("$.data")).replace(/arsadata/,"").length'),
);
process.exit(0);
