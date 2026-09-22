/**
 * 点众阅读「发现页 → 首分类 → 第一本书 → 目录只有 ~10 章」核查。
 *
 * 假设：`BookInfo.tocUrl` = `buildRequestUrl(1304, {chapterNum: result.totalChapterNum})`
 * —— 若 explore 产出的 book 载荷里**没有** `totalChapterNum`，`chapterNum` 就是 undefined，
 * 站点按默认页长（≈10）返回 → 目录只有十来章。
 *
 * 用法：node tmp/probe-dz-explore.mjs
 */
const BASE = 'http://127.0.0.1:3000';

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

// ① 发现页 → 取第一个非 ERROR 分类
const home = await api({ sourceId: src.id, action: 'home' });
const f = (home.filters ?? [])[0];
console.log('filters:', (home.filters ?? []).map((x) => `${x.key}:${(x.options ?? []).length}`).join(', '));
// ⚠️ 源把「分组标题」也当选项推出来（url=null → value 为空）——必须跳过，取真实分类
const opts = (f?.options ?? []).filter((o) => String(o.value ?? '').trim() !== '' && !/^[༺♧]/.test(String(o.name ?? '')));
console.log('真实分类选项数:', opts.length, '| 前 5:', opts.slice(0, 5).map((o) => o.name).join(' / '));
const opt = opts[0];
console.log('首分类:', opt?.name, '| value=', String(opt?.value ?? '').slice(0, 90));

// ② 该分类的第一本书
//
// ⚠️ 必须用 `action: 'category'`（Web UI 就是这么做：discover.ts 里 `b.active ? 'category' : 'home'`）。
//    曾把这里写成 `action: 'home'` → 引擎**根本不会**请求分类 URL（服务端 [req] 留痕里查不到
//    `client/1110`）→ items=0 被误读成「发现页分类取不到内容」。**探针伪影**。
const cat = await api({ sourceId: src.id, action: 'category', filters: { [f.key]: opt.value ?? opt.name }, page: 1 });
if (cat.error) {
  console.log('\n★ 分类请求失败:', JSON.stringify(cat.error), '|', JSON.stringify(cat.detail ?? {}).slice(0, 500));
}
console.log('hint:', cat.hint ?? '(无)');
const book = (cat.items ?? [])[0];
console.log('\n分类首项 title=', book?.title);
console.log('payload 键:', Object.keys(book?.payload ?? {}).join(', '));
console.log('payload:', JSON.stringify(book?.payload ?? {}).slice(0, 220));

// ③ 打开它的详情/目录
if (book) {
  const d = await api({ sourceId: src.id, action: 'detail', id: JSON.stringify(book.payload ?? {}) });
  const chs = d.chapters ?? [];
  console.log('\n【发现页来源的书】目录数 =', chs.length, '| 首章 =', chs[0]?.title, '| 末章 =', chs[chs.length - 1]?.title);
  console.log('  detail 键:', Object.keys(d.detail ?? {}).join(','));
  console.log('  detail.meta:', JSON.stringify(d.detail?.meta ?? {}).slice(0, 200));
  console.log('  error:', d.error ? JSON.stringify(d.detail ?? {}).slice(0, 300) : '(无)');
}

// ④ 对照：搜索路径的书
const s = await api({ sourceId: src.id, action: 'search', keyword: '剑' });
const sb = (s.items ?? [])[0];
const sd = await api({ sourceId: src.id, action: 'detail', id: JSON.stringify(sb?.payload ?? {}) });
const schs = sd.chapters ?? [];
console.log('\n【搜索来源的书】title=', sb?.title, '| 目录数 =', schs.length);
