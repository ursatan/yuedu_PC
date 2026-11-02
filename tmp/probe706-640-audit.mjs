import fs from 'node:fs';
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
const db = new DatabaseSync('data/yuedu.db', { readOnly: true });
const rows = db.prepare('SELECT id, identity, name, kind, raw FROM sources').all();

console.log('=== id 全下划线 / 短折叠形态 ===');
const underscore = rows.filter((r) => /^_+$/.test(r.id) || /^_+-\w+$/.test(r.id));
console.log('count', underscore.length);
for (const r of underscore) console.log(JSON.stringify({ id: r.id, identity: r.identity, name: r.name }));

console.log('\n=== 同 identity 多行（碰撞） ===');
const byIdentity = new Map();
for (const r of rows) if (r.identity) {
  const arr = byIdentity.get(r.identity) ?? [];
  arr.push(r);
  byIdentity.set(r.identity, arr);
}
let dup = 0;
for (const [idn, arr] of byIdentity) if (arr.length > 1) {
  dup++;
  console.log(idn, '=>', arr.map((r) => r.id));
}
console.log('dup identity groups', dup);

console.log('\n=== 同 name 多行 ===');
const byName = new Map();
for (const r of rows) if (r.name) {
  const arr = byName.get(r.name) ?? [];
  arr.push(r);
  byName.set(r.name, arr);
}
let dupName = 0;
for (const [n, arr] of byName) if (arr.length > 1) {
  dupName++;
  console.log(n, '=>', arr.map((r) => r.id));
}
console.log('dup name groups', dupName);

const target = rows.find((r) => r.id === '____');
if (target) {
  const raw = JSON.parse(target.raw);
  console.log('\n=== id="____" ===');
  console.log('identity', target.identity, 'name', target.name);
  console.log('ruleBookInfo', JSON.stringify(raw.ruleBookInfo ?? null).slice(0, 500));
  console.log('hasIntro key', raw.ruleBookInfo && Object.prototype.hasOwnProperty.call(raw.ruleBookInfo, 'intro'));
}
