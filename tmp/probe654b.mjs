const APP = 'http://127.0.0.1:3819';
const get = async (p) => (await fetch(APP + p)).json();
/** ⚠️ refresh 是 **POST**：用 GET 会落到 SPA 兜底，返回 index.html（我第一次就踩了） */
const refresh = async (id) => {
  const r = await fetch(`${APP}/api/sources/${encodeURIComponent(id)}/categories/refresh`, { method: 'POST' });
  const t = await r.text();
  try { return JSON.parse(t); } catch { return { error: `${r.status} ${t.slice(0, 60)}` }; }
};
const save = async (id, raw) => {
  const r = await fetch(APP + '/api/sources/save', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id, raw }),
  });
  return r.status;
};

const j = await get('/api/sources');
const cms = j.sources.filter((s) => s.kind === 'maccms');
const target = cms.find((x) => /非凡/i.test(String(x.name || ''))) ?? cms[0];
const origRaw = (await get('/api/sources/' + encodeURIComponent(target.id))).raw;

const before = await refresh(target.id);
console.log('① 目标:', target.name, '| 分类数:', before.count, '| 前 5:', (before.items ?? []).slice(0, 5).map((x) => x.label).join(','));

const first = (before.items ?? [])[0];
if (first) {
  const patched = { ...origRaw, cms: { ...(origRaw.cms ?? {}), blacklist: [first.label] } };
  console.log('② 保存屏蔽分类「' + first.label + '」→ HTTP', await save(target.id, patched));
  const after = await refresh(target.id);
  const stillHas = (after.items ?? []).some((x) => x.label === first.label);
  console.log('   屏蔽后分类数:', after.count, '| 仍含该分类:', stillHas, '→', stillHas ? '❌ 未生效' : '✅ 已屏蔽');
}

const withHeader = { ...origRaw, header: 'User-Agent: YueduProbe/1.0\nX-Probe: 654' };
console.log('③ 保存 header → HTTP', await save(target.id, withHeader));
const h = await refresh(target.id);
console.log('   带 header 后分类数:', h.count ?? h.error, '（能取到数=请求头没把请求搞坏）');
console.log('④ 还原 → HTTP', await save(target.id, origRaw));
const back = await refresh(target.id);
console.log('   还原后分类数:', back.count, '（应等于 ① 的数）');
