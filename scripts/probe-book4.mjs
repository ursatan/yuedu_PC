/** detail 探针：定位 book4.cc RULE_PARSE 确切抛点 */
import { readFileSync } from 'node:fs';
import { EngineHub } from '../packages/facade/src/index.js';
import { LegadoEngine } from '../packages/engine-legado/src/engine.js';

const raw = JSON.parse(readFileSync('data/sources/book-482/https___book4.cc.json', 'utf-8'));
const src = Array.isArray(raw) ? raw.find((s) => s.bookSourceUrl?.includes('book4.cc')) : raw;

const httpLog = {
  async request(url, opts = {}) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), opts.timeout ?? 15000);
    try {
      const res = await fetch(url, { method: opts.method ?? 'GET', headers: opts.headers, body: opts.body, redirect: 'follow', signal: ac.signal });
      const text = await res.text();
      console.log('[http]', res.status, 'len', text.length, '| html_b:', text.includes('html_b'), '|', url.slice(0, 110));
      return { status: res.status, headers: Object.fromEntries(res.headers), body: text, url: res.url || url };
    } finally {
      clearTimeout(timer);
    }
  },
};

const hub = new EngineHub({ timeoutMs: 15000, httpFactory: () => httpLog });
hub.registerEngine(new LegadoEngine());
hub.importSource(src, { id: 'book4-probe' });

try {
  const out = await hub.run('search', 'book4-probe', { action: 'search', keyword: '我的', page: 1 });
  console.log('search items:', out.items.length);
  const first = out.items[0];
  try {
    const d = await hub.run('detail', 'book4-probe', { action: 'detail', id: JSON.stringify(first.payload) });
    console.log('detail OK:', d.title, '|', d.subtitle, '| 章节数:', d.chapters?.length, '| 首章:', d.chapters?.[0]?.title);
    try {
      const c = await hub.run('content', 'book4-probe', { action: 'content', id: JSON.stringify(d.chapters[0].payload ?? d.chapters[0]) });
      console.log('content OK: 段落数', c.paragraphs?.length, '| 首段:', String(c.paragraphs?.[0] ?? '').slice(0, 40));
    } catch (e) {
      console.log('CONTENT ERR:', String(e?.message ?? e).slice(0, 150), '| INPUT:', String(e?.detail?.input ?? '').slice(0, 150));
    }
  } catch (e) {
    console.log('DETAIL ERR:', String(e?.message ?? e).slice(0, 200)); console.log('INPUT:', String(e?.detail?.input ?? '').slice(0, 250)); console.log('RULE:', String(e?.detail?.rule ?? '').slice(0, 150));
    console.log('STACK:', String(e?.stack ?? '').split('\n').slice(0, 6).join('\n'));
  }
} catch (e) {
  console.log('SEARCH ERR:', String(e?.message ?? e).slice(0, 300));
}
