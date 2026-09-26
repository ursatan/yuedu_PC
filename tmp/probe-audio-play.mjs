/**
 * ② 音频源「发现页 → 目录 → 播放失败」归因探针（书音M / 潇社音乐）
 *
 * 走完整链路：home/category → detail → content → 看 media.url / alternatives / headers，
 * 再对拿到的地址直接取一次头（status / content-type / 头 200 字节），
 * 用于区分：直链失效 / 防盗链 / 格式不支持 / 相对地址未补全。
 *
 * 用法：node tmp/probe-audio-play.mjs [sourceId...]
 */
const BASE = 'http://127.0.0.1:3000/api';

const SRC = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['https___m.shuyinfm.com', 'http___fuciyuanbang.ciyuans.com_'];

async function run(sourceId, action, opts = {}) {
  const r = await fetch(`${BASE}/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId, action, ...opts }),
    signal: AbortSignal.timeout(60000),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j;
}

function pickFirstUrlOption(filters) {
  const g = filters?.[0];
  const o = g?.options?.find((x) => x.value && !x.header && (!x.kind || x.kind === 'url'));
  return o ? { key: g.key, value: o.value, name: o.name } : null;
}

async function head(url) {
  try {
    const r = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(30000),
      headers: { range: 'bytes=0-255' },
    });
    const buf = Buffer.from(await r.arrayBuffer());
    return {
      status: r.status,
      type: r.headers.get('content-type'),
      len: r.headers.get('content-length'),
      acceptRanges: r.headers.get('accept-ranges'),
      head: buf.toString('utf8').replace(/[^\x20-\x7e\n]/g, '.').slice(0, 220),
    };
  } catch (e) {
    return { error: String(e instanceof Error ? e.message : e) };
  }
}

for (const sourceId of SRC) {
  console.log(`\n================ ${sourceId} ================`);
  try {
    let r = await run(sourceId, 'home');
    console.log(`[home] items=${r.items?.length ?? 0} filters=${r.filters?.length ?? 0} hint=${r.hint ?? ''}`);
    if (!r.items?.length) {
      const first = pickFirstUrlOption(r.filters);
      console.log('[home] 空 → 试第一个分类', first);
      if (!first) { console.log('[home] 没有可点分类，停'); continue; }
      r = await run(sourceId, 'category', { filters: { [first.key]: first.value } });
      console.log(`[category ${first.name}] items=${r.items?.length ?? 0} hint=${r.hint ?? ''}`);
    }
    const item = r.items?.[0];
    if (!item) { console.log('[!] 没有内容卡片，停'); continue; }
    console.log(`[item] kind=${item.kind} title=${item.title} payload=${JSON.stringify(item.payload)}`);

    const d = await run(sourceId, 'detail', { id: JSON.stringify(item.payload ?? {}) });
    const chs = d.chapters ?? [];
    console.log(`[detail] title=${d.title} chapters=${chs.length} 前3=${JSON.stringify(chs.slice(0, 3).map((c) => ({ t: c.title, v: c.isVolume, p: c.payload })))}`);
    const ch = chs.find((c) => !c.isVolume);
    if (!ch) { console.log('[!] 没有正文/音频章节，停'); continue; }

    const c = await run(sourceId, 'content', { id: JSON.stringify(ch.payload ?? {}) });
    console.log(`[content] title=${c.title} paragraphs=${c.paragraphs?.length ?? 0}`);
    console.log(`[content] media=${JSON.stringify(c.media)}`);
    console.log(`[content] subContent=${String(c.subContent ?? '').slice(0, 200)}`);

    const urls = [c.media?.url, ...(c.media?.alternatives ?? [])].filter(Boolean);
    for (const u of urls) {
      console.log(`  ── 直连 HEAD ${u}`);
      console.log('    ', JSON.stringify(await head(u)));
    }
  } catch (e) {
    console.log('[EXC]', String(e instanceof Error ? e.message : e));
  }
}
