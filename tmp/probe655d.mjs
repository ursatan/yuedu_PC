const APP = 'http://127.0.0.1:3819';
const ID = 'http___api.ffzyapi.com_api.php_provide_vod_';
const BLOCKED = ['电影片', '连续剧', '综艺片'];
const names = (j) => (j?.filters?.[0]?.options ?? []).map((o) => o.name);
const cur = await (await fetch(APP + '/api/sources/' + encodeURIComponent(ID))).json();

const strip = { ...cur.raw, cms: { ...(cur.raw.cms ?? {}) } };
delete strip.cms.blacklist;   // 取消屏蔽
const save = await fetch(APP + '/api/sources/save', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: ID, raw: strip }),
});
console.log('取消屏蔽 → HTTP', save.status);

const r = await fetch(APP + '/api/run', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ sourceId: ID, action: 'home', extra: { categoriesOnly: true } }),
});
const j = await r.json();
const n = names(j);
console.log('取消屏蔽后（命中缓存，不打站点）→', n.length, '个 | 那三个回来了:', BLOCKED.filter((b) => n.includes(b)).join(',') || '(没回来)');

// 还原
const back = await fetch(APP + '/api/sources/save', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: ID, raw: cur.raw }),
});
const r2 = await (await fetch(APP + '/api/run', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ sourceId: ID, action: 'home', extra: { categoriesOnly: true } }),
})).json();
console.log('还原黑名单 → HTTP', back.status, '| 分类数', names(r2).length);
