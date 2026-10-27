const APP = 'http://127.0.0.1:3818';
const j = await (await fetch(APP + '/api/sources')).json();
const target = j.sources.find((s) => String(s.name || '') === '速读谷');
console.log('目标源:', target.id, target.name);

// ① 编辑：加一行备注
const cur = await (await fetch(APP + '/api/sources/' + encodeURIComponent(target.id))).json();
const raw = { ...cur.raw, bookSourceComment: '//651 持久化验证' };
const r1 = await fetch(APP + '/api/sources/save', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ id: target.id, raw }),
});
console.log('① 保存:', r1.status, (await r1.text()).slice(0, 80));

// ② 立即读回
const back = await (await fetch(APP + '/api/sources/' + encodeURIComponent(target.id))).json();
console.log('② 读回含标记:', String(back.raw?.bookSourceComment || '').includes('651 持久化验证'));

// ③ 开关：关掉它
const r3 = await fetch(APP + '/api/sources/' + encodeURIComponent(target.id) + '/state', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ enabled: false }),
});
console.log('③ 关闭开关:', r3.status, (await r3.text()).slice(0, 60));
