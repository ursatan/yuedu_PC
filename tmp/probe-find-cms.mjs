/**
 * 找一条能端到端跑通的**影院（CMS/AppleCMS）**链路，供 UI 探针使用：
 * explore → detail（选集）→ play（直链）。
 *
 * 为什么要先探：CMS 源的 `play` 需要选集 payload 里的 `raw`/`from`，且不同源可用性差别很大；
 * 直接写死一个源会让探针随站点波动而误报。
 */
const B = process.env.BASE ?? 'http://127.0.0.1:3399';

const post = async (b, ms = 90000) => {
  const r = await fetch(`${B}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(b),
    signal: AbortSignal.timeout(ms),
  });
  return { s: r.status, j: await r.json() };
};

const all = (await (await fetch(`${B}/api/sources`)).json()).sources;
const cms = all.filter((s) => s.kind === 'maccms');
console.log(`CMS 源 ${cms.length} 个：${cms.map((s) => s.name).join(' | ')}\n`);

for (const s of cms.slice(0, 8)) {
  const line = [];
  let item = null;
  try {
    // ① 搜索（CMS 的搜索通常比发现页更稳）
    const sr = await post({ sourceId: s.id, action: 'search', keyword: process.env.KW ?? '斗罗', page: 1 });
    item = (sr.j.items ?? [])[0] ?? null;
    if (!item) {
      // ② 退而求其次：发现页
      const ex = await post({ sourceId: s.id, action: 'category', id: JSON.stringify({ url: '', page: 1, filter: '' }) });
      item = (ex.j.items ?? [])[0] ?? null;
      line.push('搜索 0 条，改用分类');
    }
    if (!item) {
      console.log(String(s.name).slice(0, 16).padEnd(18), '无条目');
      continue;
    }
    const d = await post({ sourceId: s.id, action: 'detail', id: JSON.stringify(item.payload) });
    const eps = d.j.chapters ?? [];
    if (!eps.length) {
      console.log(String(s.name).slice(0, 16).padEnd(18), `条目「${String(item.title).slice(0, 14)}」选集 0`);
      continue;
    }
    const ep = eps[0];
    const p = ep.payload ?? {};
    const pr = await post({ sourceId: s.id, action: 'play', id: JSON.stringify(ep.payload), extra: { playRaw: String(p['raw'] ?? ''), from: String(p['from'] ?? '') } });
    const ok = !!pr.j.url;
    console.log(
      String(s.name).slice(0, 16).padEnd(18),
      `条目「${String(item.title).slice(0, 12)}」| 选集 ${eps.length} | play ${ok ? '✅ ' + String(pr.j.format ?? '') : '❌ ' + String(pr.j.error ?? '').slice(0, 50)}`,
    );
    if (ok) {
      console.log('\n★ 可用源:');
      console.log('  sourceId =', JSON.stringify(s.id));
      console.log('  title    =', JSON.stringify(String(item.title)));
      console.log('  payload  =', JSON.stringify(item.payload));
      break;
    }
  } catch (e) {
    console.log(String(s.name).slice(0, 16).padEnd(18), '异常', String(e?.message ?? e).slice(0, 50));
  }
}
