import { LegadoEngine } from '../packages/engine-legado/src/engine.js';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source.js';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '../packages/core/src/index.js';

const BASE = 'https://toc.test';
function makeCtx(pages) {
  return {
    reqId: 'x', sourceId: 'test', signal: new AbortController().signal,
    http: { async request(url) { const body = pages[url] ?? pages['*'] ?? ''; console.log('  [http]', url, '->', body.length, 'B'); return { status: 200, headers: {}, body, url }; } },
    sandbox: { async eval() { return ''; } },
    trace: createTraceSink(), variables: createVariableStore(), storage: createMemoryKeyValueStore(),
  };
}
const page = (nums) => '<html><body><ul id="list">' + nums.map((n) => '<li><a href="/c/' + n + '.html">第' + n + '章</a></li>').join('') + '</ul></body></html>';

const audio = 'https://cdn.test/a1.mp3,{"headers":{"Referer":"https://toc.test/"}}';
const raw = {
  bookSourceUrl: BASE, bookSourceName: 'm', bookSourceType: 1,
  searchUrl: BASE + '/s?q={{key}}',
  ruleSearch: { bookList: '.item', name: 'a@text', bookUrl: 'a@href' },
  ruleBookInfo: { name: 'h1@text', tocUrl: '/book/1/' },
  ruleToc: { chapterList: '#list li', chapterName: 'a@text', chapterUrl: 'a@href' },
  ruleContent: { content: '.con@html', subContent: '<js>' + BASE + '/lyric.txt</js>' },
};
const rule = compileBookSource(raw).rule;
const ctx = makeCtx({
  '*': '<html><body><h1>书</h1></body></html>',
  [BASE + '/book/1/']: page([1]),
  [BASE + '/c/1.html']: '<html><body><audio src="' + audio + '"></audio><div class="con"></div></body></html>',
  [BASE + '/lyric.txt']: '[00:01]第一句\n[00:05]第二句',
});
const engine = new LegadoEngine();
const d = await engine.detail(rule, { action: 'detail', id: JSON.stringify({ bookUrl: BASE + '/book/1/' }) }, ctx);
console.log('chapters:', d.chapters.map((c) => ({ t: c.title, u: c.payload?.chapterUrl })));
const c = await engine.content(rule, { action: 'content', id: JSON.stringify(d.chapters[0].payload) }, ctx);
console.log('content:', JSON.stringify(c));

// volume 兜底
const raw2 = {
  bookSourceUrl: BASE, bookSourceName: 'm2', bookSourceType: 0,
  searchUrl: BASE + '/s?q={{key}}',
  ruleSearch: { bookList: '.item', name: 'a@text', bookUrl: 'a@href' },
  ruleBookInfo: { name: 'h1@text', tocUrl: '/book/1/' },
  ruleToc: { chapterList: '#list li', chapterName: 'a@text', chapterUrl: 'a@href', isVolume: '@class', updateTime: 'span.t@text' },
  ruleContent: { content: '.con@html' },
};
const rule2 = compileBookSource(raw2).rule;
const html2 = '<html><body><ul id="list"><li class="vol"><a>第一卷 风起</a><span class="t">2020-01-01</span></li><li><a href="/c/1.html">第1章</a><span class="t">2万字</span></li></ul></body></html>';
const ctx2 = makeCtx({ '*': '<html><body><h1>书</h1></body></html>', [BASE + '/book/1/']: html2 });
const d2 = await engine.detail(rule2, { action: 'detail', id: JSON.stringify({ bookUrl: BASE + '/book/1/' }) }, ctx2);
console.log('vol chapters:', JSON.stringify(d2.chapters, null, 1));
