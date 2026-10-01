import { createTraceSink, createVariableStore, createMemoryKeyValueStore, type EngineContext, type HttpClient, type JsSandboxPool } from '@yuedu/core';
import { LegadoEngine } from './src/engine';
const noop: JsSandboxPool = { async eval() { throw new Error('x'); } };
const HTML = `<html><body><ul id="list"><li><a href="/c/1">第1话</a></li><li><a href="/c/2">第2话</a></li></ul></body></html>`;
const http: HttpClient = { async request(url: string) { return { status: 200, headers: {}, body: HTML, url }; } };
function ctx(): EngineContext { return { reqId: 't', sourceId: 's', signal: new AbortController().signal, http, sandbox: noop, trace: createTraceSink(), variables: createVariableStore(), storage: createMemoryKeyValueStore() }; }
const engine = new LegadoEngine();
for (const cn of [
  'a@text@js:result==="第2话" ? notExistValue.x : result',
  'a@text\n@js:result==="第2话" ? notExistValue.x : result',
  '@css:a@text@js:result==="第2话" ? notExistValue.x : result',
]) {
  const r = engine.compile({ bookSourceUrl: 'https://t.test/', bookSourceName: 'x', ruleBookInfo: { name: 'h1@text' }, ruleToc: { chapterList: '#list li', chapterName: cn, chapterUrl: 'a@href' } } as never);
  if (!r.ok || !r.rule) { console.log('compile fail', cn); continue; }
  try {
    const d = await engine.detail(r.rule, { action: 'detail', id: JSON.stringify({ bookUrl: 'https://t.test/book/1' }) } as never, ctx());
    console.log('OK   ', JSON.stringify(cn), '=>', (d.chapters ?? []).map((c: { title: string }) => c.title), 'tocError=', d.tocError);
  } catch (e) {
    console.log('THROW', JSON.stringify(cn), '=>', String((e as Error).message).slice(0, 120));
  }
}
