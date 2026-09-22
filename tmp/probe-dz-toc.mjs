/**
 * 点众阅读目录数量核查：`$.chapterList` 到底匹配到了什么。
 *
 * 用户判据：「发现页首分类第一本书只有 10 章左右」，而我们显示 13096 章 ⇒ 目录肯定错了。
 * 这里把「详情文档结构 → chapterList 长度 → 首尾章节名」逐项打出来，判断
 *   (a) 站点确实给了 13096 章（那就是另一回事），还是
 *   (b) 我们的 JSONPath / 文档替换把**别的数组**当成了章节列表。
 *
 * 用法：node tmp/probe-dz-toc.mjs
 */
const BASE = 'http://127.0.0.1:3000';
const KW = process.env.KW ?? '剑';

const api = async (body) => {
  const r = await fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
  return r.json();
};

const all = (await (await fetch(`${BASE}/api/sources?kind=legado`)).json()).sources;
const src = all.find((s) => (s.name ?? '').includes('点众'));
if (!src) throw new Error('找不到点众阅读');

const s = await api({ sourceId: src.id, action: 'search', keyword: KW });
const first = (s.items ?? [])[0];
console.log('搜索首条:', first?.title, '| payload=', JSON.stringify(first?.payload ?? {}).slice(0, 200));

const d = await api({ sourceId: src.id, action: 'detail', id: JSON.stringify(first?.payload ?? {}) });
const chs = d.chapters ?? [];
console.log(`\n章节数: ${chs.length}`);
console.log('前 3 :', chs.slice(0, 3).map((c) => c.title).join(' | '));
console.log('中 3 :', chs.slice(Math.floor(chs.length / 2), Math.floor(chs.length / 2) + 3).map((c) => c.title).join(' | '));
console.log('后 3 :', chs.slice(-3).map((c) => c.title).join(' | '));
console.log('URL 样例:', JSON.stringify(chs.slice(0, 2).map((c) => c.payload?.chapterUrl)));

const raw = d.raw;
// ★ 决定性对照：详情文档自报的 totalChapterNum / lastChapterName 与目录是否一致
if (raw && typeof raw === 'object') {
  console.log('\nraw.totalChapterNum =', raw.totalChapterNum, '| lastChapterId =', raw.lastChapterId, '| lastChapterName =', raw.lastChapterName);
  console.log('目录数 vs totalChapterNum:', chs.length, 'vs', raw.totalChapterNum, chs.length === Number(raw.totalChapterNum) ? '一致' : '★不一致★');
  console.log('末章名 vs lastChapterName:', JSON.stringify(chs[chs.length - 1]?.title), 'vs', JSON.stringify(raw.lastChapterName));
}
console.log('\nraw 类型:', Array.isArray(raw) ? 'array' : typeof raw);
if (raw && typeof raw === 'object') {
  console.log('raw 顶层键:', Object.keys(raw).slice(0, 30).join(', '));
  const cl = raw.chapterList ?? raw['chapterList'];
  if (Array.isArray(cl)) {
    console.log('raw.chapterList 长度:', cl.length, '| 首项键:', Object.keys(cl[0] ?? {}).join(','), '| 首项:', JSON.stringify(cl[0] ?? {}).slice(0, 200));
    console.log('raw.chapterList 末项:', JSON.stringify(cl[cl.length - 1] ?? {}).slice(0, 200));
  } else {
    console.log('raw.chapterList 不是数组:', typeof cl);
  }
}
if (d.detail) console.log('\ndetail 键:', Object.keys(d.detail).join(','));
