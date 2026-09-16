import { compileBookSource } from '../packages/engine-legado/src/model/book-source.js';
import { migrateLegacySource, isLegacyFlatSource } from '../packages/engine-legado/src/legacy/migrate.js';
import { LegadoEngine } from '../packages/engine-legado/src/engine.js';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '../packages/core/src/index.js';

const BASE = 'https://fid.test';

// ── ⑧ 旧格式迁移 ──
const legacy = {
  bookSourceUrl: BASE, bookSourceName: '旧格式源', bookSourceType: '0',
  ruleSearchUrl: '/s?q=searchKey&page=searchPage',
  ruleSearchList: '.item', ruleSearchName: 'a@text', ruleSearchNoteUrl: 'a@href',
  ruleChapterList: '#list li', ruleChapterName: 'a@text', ruleContentUrl: 'a@href',
  ruleBookContent: '.con@html',
};
console.log('isLegacy:', isLegacyFlatSource(legacy));
const migrated = migrateLegacySource(legacy);
console.log('迁移后 keys:', Object.keys(migrated).join(','));
console.log('  searchUrl:', migrated.searchUrl, '| ruleSearch:', JSON.stringify(migrated.ruleSearch));
console.log('  ruleToc:', JSON.stringify(migrated.ruleToc), '| ruleContent:', JSON.stringify(migrated.ruleContent));
const out = compileBookSource(legacy);
console.log('compile ok:', out.ok, '| issues:', JSON.stringify(out.issues));

// ── ⑤ preUpdateJs 改写 bookUrl ──
const rule = compileBookSource({
  bookSourceUrl: BASE, bookSourceName: '保真测试源', bookSourceType: 0,
  searchUrl: BASE + '/s?q={{key}}',
  ruleSearch: { bookList: '.item', name: 'a@text', bookUrl: 'a@href' },
  ruleBookInfo: { name: 'h1@text', tocUrl: '{{baseUrl}}' },
  ruleToc: {
    chapterList: '#list li', chapterName: 'a@text', chapterUrl: 'a@href',
    preUpdateJs: `if (java.refreshTocUrl()==='' && String(source.bookSourceUrl).includes('fid.test')) { book.bookUrl = '${BASE}/book/9/'; }`,
  },
  ruleContent: { content: '.con@html' },
}).rule;
const pages = {
  [BASE + '/book/1/']: '<html><body><h1>旧页</h1></body></html>',
  [BASE + '/book/9/']: '<html><body><h1>新页</h1><ul id="list"><li><a href="/c/1.html">第1章</a></li></ul></body></html>',
  '*': '<html><body><h1>书</h1><ul id="list"></ul></body></html>',
};
const ctx = {
  reqId: 'x', sourceId: 't', signal: new AbortController().signal,
  http: {
    async request(url) {
      const body = pages[url] ?? pages['*'];
      console.log('  [http]', url, '->', body.includes('新页') ? '新页' : body.includes('旧页') ? '旧页' : '其他');
      return { status: 200, headers: {}, body, url };
    },
  },
  sandbox: { async eval() { return ''; } },
  trace: createTraceSink(), variables: createVariableStore(), storage: createMemoryKeyValueStore(),
};
const d = await new LegadoEngine().detail(rule, { action: 'detail', id: JSON.stringify({ bookUrl: BASE + '/book/1/' }) }, ctx);
console.log('章节数:', d.chapters?.length, '| 首章:', d.chapters?.[0]?.title);
