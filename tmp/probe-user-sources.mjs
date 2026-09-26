/**
 * 用户报的 4 个音/视频源取证（API 层，先不启浏览器）：
 *   · 红牛资源：播放页一直未播放
 *   · 书音M：播放失败（地址无法播放 / 防盗链拦截）
 *   · 🔊潇社音乐：目录 0
 *   · 枫叶音乐盒：都是 30s（判断「本身就 30s」还是「被截断」）
 */
const B = process.env.BASE ?? 'http://127.0.0.1:3399';
const post = async (b, ms = 90000) => {
  const r = await fetch(`${B}/api/run`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(b), signal: AbortSignal.timeout(ms),
  });
  return r.json();
};
const all = (await (await fetch(`${B}/api/sources`)).json()).sources;

/** 量一个媒体地址的时长/体积（HEAD + Range 取头 200KB 看是否完整） */
async function probeMedia(label, url, sid) {
  const proxied = `${B}/api/proxy?u=${encodeURIComponent(url)}&sid=${encodeURIComponent(sid ?? '')}`;
  for (const [name, u] of [['直连', url], ['经代理', proxied]]) {
    try {
      const r = await fetch(u, { headers: { Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(30000) });
      const head = await r.arrayBuffer();
      const cr = r.headers.get('content-range') || r.headers.get('content-length') || '';
      console.log(`    ${name}: HTTP ${r.status} | type ${String(r.headers.get('content-type')).slice(0, 30)} | ${cr} | 前4字节 ${Buffer.from(head).slice(0, 4).toString('hex')}`);
    } catch (e) {
      console.log(`    ${name}: 失败 ${String(e?.message ?? e).slice(0, 60)}`);
    }
  }
}

const TARGETS = [
  { kw: '红牛资源', mode: 'cms', text: '斗罗' },
  { kw: '书音M', mode: 'legado', text: '三国' },
  { kw: '潇社音乐', mode: 'legado', text: '' },
  { kw: '枫叶音乐盒', mode: 'legado', text: '夜曲' },
];

for (const t of TARGETS) {
  console.log(`\n### ${t.kw}（${t.mode}）`);
  const cands = all.filter((s) => (s.name ?? '').includes(t.kw) && (t.mode === 'cms' ? s.kind === 'maccms' : s.kind === 'legado'));
  if (!cands.length) { console.log('  未找到源'); continue; }
  for (const s of cands.slice(0, 2)) {
    console.log(`  源: ${s.name} | id=${s.id}`);
    try {
      const sr = await post({ sourceId: s.id, action: 'search', keyword: t.text, page: 1 });
      const items = sr.items ?? [];
      console.log(`  搜索「${t.text}」→ ${items.length} 条${sr.error ? ' | err=' + String(sr.error).slice(0, 50) : ''}`);
      if (!items.length) continue;
      const it = items[0];
      console.log(`    首条: ${String(it.title).slice(0, 30)} | payload ${JSON.stringify(it.payload).slice(0, 90)}`);
      const d = await post({ sourceId: s.id, action: 'detail', id: JSON.stringify(it.payload) });
      const chs = d.chapters ?? [];
      console.log(`    目录: ${chs.length} 章 | kind=${d.kind}${d.error ? ' | err=' + String(d.error).slice(0, 50) : ''}`);
      if (!chs.length) continue;
      const ch = chs[0];
      const p = ch.payload ?? {};
      const c = t.mode === 'cms'
        ? await post({ sourceId: s.id, action: 'play', id: JSON.stringify(ch.payload), extra: { playRaw: String(p.raw ?? ''), from: String(p.from ?? '') } })
        : await post({ sourceId: s.id, action: 'content', id: JSON.stringify(ch.payload) });
      const url = t.mode === 'cms' ? c.url : c.media?.url;
      console.log(`    首章「${String(ch.title).slice(0, 20)}」→ ${url ? String(url).slice(0, 110) : '❌ 无地址'} | fmt ${t.mode === 'cms' ? c.format : c.media?.format}`);
      if (url) await probeMedia(t.kw, url, s.id);
    } catch (e) {
      console.log('    异常:', String(e?.message ?? e).slice(0, 90));
    }
  }
}
