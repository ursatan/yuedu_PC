/**
 * B 的验证前置：找一个「详情里有多集（≥4）」的 CMS 源 + 分类，供浏览器探针直达。
 * 用法：node tmp/find-series.mjs
 */
const B = 'http://127.0.0.1:3404/api';
const post = async (b) => (await (await fetch(B + '/run', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify(b), signal: AbortSignal.timeout(90000),
})).json());

const all = (await (await fetch(B + '/sources?kind=maccms')).json()).sources
  .filter((s) => s.state.enabled && s.state.exploreEnabled && s.hasExplore !== false);
console.log('可选 CMS 源 =', all.length);

const out = [];
outer:
for (const s of all.slice(0, 6)) {
  let h;
  try { h = await post({ sourceId: s.id, action: 'home' }); } catch { continue; }
  const g = h.filters?.[0];
  if (!g) continue;
  const opts = (g.options ?? []).filter((o) => o.value && !o.header && (!o.kind || o.kind === 'url'));
  console.log('---', s.name, '| 分类数=', opts.length, '| 首类=', JSON.stringify(opts[0]?.name));
  for (const o of opts.slice(0, 8)) {
    let c; try { c = await post({ sourceId: s.id, action: 'category', filters: { [g.key]: o.value } }); } catch { continue; }
    const items = c.items ?? [];
    if (!items.length) continue;
    const it = items[0];
    let d; try { d = await post({ sourceId: s.id, action: 'detail', id: JSON.stringify(it.payload) }); } catch { continue; }
    const eps = (d.chapters ?? []).length;
    const lineNames = (d.chapters ?? []).slice(0, 2).map((x) => x.payload?.lineName ?? x.payload?.line ?? null);
    console.log('    ' + String(o.name).slice(0, 12) + ' → ' + String(it.title).slice(0, 16) + ' | 集数=' + eps + ' | 线路=' + JSON.stringify(lineNames));
    if (eps >= 4) {
      out.push({ sourceName: s.name, sourceId: s.id, groupKey: g.key, catName: o.name, catValue: o.value, title: it.title, eps });
      break outer;
    }
  }
}
console.log('\n命中:', JSON.stringify(out, null, 1));
