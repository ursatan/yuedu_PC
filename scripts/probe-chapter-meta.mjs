/** 验证章节元数据（isVolume / updateTime / isVip / formatJs / ContentRule.title）在真实源上的落地情况 */
const API = 'http://127.0.0.1:3000';

async function run(sourceId, action, body = {}) {
  const r = await fetch(`${API}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId, action, ...body }),
    signal: AbortSignal.timeout(45_000),
  }).then((x) => x.json());
  return r;
}

const NAMES = process.argv.slice(2);
(async () => {
  const j = await (await fetch(`${API}/api/sources`)).json();
  for (const nm of NAMES) {
    const s = j.sources.find((x) => (x.name || '').includes(nm));
    if (!s) {
      console.log('═══', nm, '未找到');
      continue;
    }
    try {
      const sr = await run(s.id, 'search', { keyword: '我' });
      if (sr.error || !sr.items?.length) {
        console.log('═══', s.name, '| 搜索', sr.error ? String(sr.error).slice(0, 40) : '0 条');
        continue;
      }
      const d = await run(s.id, 'detail', { id: JSON.stringify(sr.items[0].payload) });
      if (d.error) {
        console.log('═══', s.name, '| 详情', String(d.error).slice(0, 50));
        continue;
      }
      const chs = d.chapters ?? [];
      const vol = chs.filter((c) => c.isVolume);
      const vip = chs.filter((c) => c.isVip);
      const pay = chs.filter((c) => c.isPay);
      const tagged = chs.filter((c) => c.tag);
      console.log(
        '═══', s.name, '| 章节', chs.length,
        '| 卷', vol.length, '| VIP', vip.length, '| 付费', pay.length, '| 带备注', tagged.length,
      );
      if (vol[0]) console.log('   卷样本:', vol[0].title, '| url:', String(vol[0].payload?.chapterUrl).slice(0, 40));
      if (tagged[0]) console.log('   备注样本:', tagged[0].title, '=>', tagged[0].tag.slice(0, 40));
      if (chs[0]) console.log('   首章标题:', chs[0].title.slice(0, 40));
      // 正文标题修正（ContentRule.title）
      const first = chs.find((c) => !c.isVolume);
      if (first) {
        const c = await run(s.id, 'content', { id: JSON.stringify(first.payload) });
        console.log('   正文:', c.error ? 'ERR ' + String(c.error).slice(0, 40) : `${c.paragraphs?.length ?? 0} 段` + (c.title ? ` | 标题规则修正→${String(c.title).slice(0, 30)}` : '') + (c.subContent ? ` | 副文 ${String(c.subContent).length} 字` : ''));
      }
    } catch (e) {
      console.log('═══', nm, '| EXC', String(e).slice(0, 60));
    }
  }
})();
