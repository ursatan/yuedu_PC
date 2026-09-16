import { LegadoEngine } from '../packages/engine-legado/src/engine.js';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source.js';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '../packages/core/src/index.js';
const DETAIL_HTML = '<html><body><h1>t</h1><div class="ch"><a href="/ch/1">c</a></div></body></html>';
const raw = { bookSourceUrl: 'https://media.test', bookSourceName: 'm', bookSourceType: 1, searchUrl: 'https://media.test/s', ruleSearch: { bookList: '.item', name: 'a@text', bookUrl: 'a@href' }, ruleBookInfo: { name: 'h1@text', tocUrl: '{{baseUrl}}' }, ruleToc: { chapterList: '.ch', chapterName: 'a@text', chapterUrl: 'a@href' }, ruleContent: { content: 'https://cdn.media.test/a1.mp3' } };
const out = compileBookSource(raw);
const engine = new LegadoEngine();
const ctx = { reqId: 'x', sourceId: 't', signal: new AbortController().signal, http: { async request(url) { return { status: 200, headers: {}, body: DETAIL_HTML, url }; } }, sandbox: undefined, trace: createTraceSink(), variables: createVariableStore(), storage: createMemoryKeyValueStore() };
const d = await engine.detail(out.rule, { action: 'detail', id: JSON.stringify({ bookUrl: 'https://media.test/book/1' }) }, ctx);
console.log('chapters:', d.chapters?.length);
try {
  const c = await engine.content(out.rule, { action: 'content', id: JSON.stringify(d.chapters[0].payload) }, ctx);
  console.log('media:', c.media);
} catch (e) { console.log('ERR:', String(e?.message)); console.log('input:', String(e?.detail?.input).slice(0, 200)); }
