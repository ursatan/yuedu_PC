import fs from 'node:fs';
const APP = 'http://127.0.0.1:3819';
const ID = 'http___api.ffzyapi.com_api.php_provide_vod_';
const K = 'cms:cats:' + ID;
const read = () => { const kv = JSON.parse(fs.readFileSync('tmp/d655/kv.json', 'utf8')); return kv[K] ? JSON.parse(kv[K]) : null; };
const BLOCKED = ['电影片', '连续剧', '综艺片'];
const names = (j) => (j?.filters?.[0]?.options ?? []).map((o) => o.name);
const home = async (extra) => {
  const r = await fetch(APP + '/api/run', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId: ID, action: 'home', ...(extra ? { extra } : {}) }),
  });
  return r.json();
};

const a = names(await home());
console.log('① 进发现页（缓存）→', a.length, '个 | 命中屏蔽:', BLOCKED.filter((b) => a.includes(b)).join(',') || '(无)');

const b = names(await home({ refreshCategories: true }));
console.log('② 点「刷新分类」→', b.length, '个 | 命中屏蔽:', BLOCKED.filter((x) => b.includes(x)).join(',') || '(无)');
await new Promise((x) => setTimeout(x, 400));
const c = read();
console.log('③ 缓存现在存的是站点原样:', c.items.length, '个（含被屏蔽的:', c.items.some((i) => i.label === '电影片'), ')');

// ④ 取消屏蔽 → 命中缓存即可全部回来（不用等 TTL）
const delRes = await fetch(APP + '/api/sources/save', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ id: ID, raw: (await (await fetch(APP + '/api/sources/' + encodeURIComponent(ID))).json()).raw }),
});
console.log('④ 读源 HTTP', delRes.status, '（不改内容，仅确认接口通）');
