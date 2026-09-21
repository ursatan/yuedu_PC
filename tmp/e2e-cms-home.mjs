/**
 * 端到端验证：CMS（maccms）分类列表兼容（2026-09-21）。
 *
 * 现场：`api.xjzyapi.com`（小鸡资源）标准 maccms 语义 —— 分类在 `ac=list` 里（class 38 条 + 短 list），
 * 而 `ac=class` 返回的是**视频列表**（没有 class）。旧逻辑判「有 list 就算有内容」→ 不降级 → 分类空。
 *
 * 本脚本走服务端 HTTP（真实引擎 + 真实站点），验证：
 *   ① 小鸡资源 home 能拿到分类（应为 38 项）且带推荐位；
 *   ② category（t=15, pg=2）与 search 正常（这两条路径本来就用 ac=videolist/list）；
 *   ③ 抽查其它 maccms 源 home，确认标准站点没被改坏。
 */
const BASE = 'http://127.0.0.1:3000';

const all = (await (await fetch(BASE + '/api/sources')).json()).sources.filter((s) => s.kind === 'maccms');
const run = async (id, body) => {
  const r = await fetch(BASE + '/api/run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(Object.assign({ sourceId: id }, body)),
  });
  return r.json();
};

const target = all.find((s) => String(s.name || '').includes('小鸡'));
console.log('maccms 源数:', all.length, '| 目标:', target && target.name, target && target.id);

console.log('\n=== 小鸡资源 home（分类 + 推荐）===');
const h = await run(target.id, { action: 'home' });
const f = h.filters && h.filters[0];
if (f) {
  const head = f.options.slice(0, 5).map((o) => o.value + ':' + o.name).join(' / ');
  console.log('  filters: ' + f.name + '(' + f.key + ') ' + f.options.length + ' 项 → 前 5: ' + head);
} else {
  console.log('  filters: （无分类 ❌）');
}
console.log('  items: ' + (h.items || []).length + ' | 首条: ' + JSON.stringify((h.items || [])[0] || {}).slice(0, 100));
console.log('  error: ' + (h.error || '(无)'));

console.log('\n=== 小鸡资源 category（t=15, pg=2）===');
const c = await run(target.id, { action: 'category', filters: { t: '15' }, page: 2 });
console.log('  items: ' + (c.items || []).length + ' | page: ' + JSON.stringify(c.page) + ' | error: ' + (c.error || '(无)'));
console.log('  首条: ' + JSON.stringify((c.items || [])[0] || {}).slice(0, 110));

console.log('\n=== 小鸡资源 search（李）===');
const s = await run(target.id, { action: 'search', keyword: '李' });
console.log('  items: ' + (s.items || []).length + ' | error: ' + (s.error || '(无)'));
console.log('  首条: ' + JSON.stringify((s.items || [])[0] || {}).slice(0, 110));

console.log('\n=== 其他 maccms 源 home 抽查（确认标准站点没被改坏）===');
for (const src of all.filter((x) => x.id !== target.id).slice(0, 5)) {
  try {
    const r = await run(src.id, { action: 'home' });
    const ff = r.filters && r.filters[0];
    console.log(
      '  ' + String(src.name || '').slice(0, 16).padEnd(18) +
        ' filters=' + (ff ? ff.options.length : '无') +
        ' items=' + (r.items || []).length +
        (r.error ? ' err=' + String(r.error).slice(0, 40) : ''),
    );
  } catch (e) {
    console.log('  ' + String(src.name || '').slice(0, 16).padEnd(18) + ' 异常 ' + String(e.message).slice(0, 40));
  }
}
