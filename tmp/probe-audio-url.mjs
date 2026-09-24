/**
 * 音频源：拿到一条**真实音频直链**，并验证 `/api/proxy` 的 Range 行为。
 *
 * 为什么需要：音频浮窗要能拖进度，前提是「上游支持 Range 且我们透传」。
 * 图片 CDN 实测不支持（返回 200 全量），所以必须换**音频直链**再测一次 —— 不能靠猜。
 *
 * 用法：BASE=http://127.0.0.1:3399 SID=https___higequ.com KW=夜曲 node tmp/probe-audio-url.mjs
 */
const BASE = process.env.BASE ?? 'http://127.0.0.1:3399';
const SID = process.env.SID ?? 'https___higequ.com';
const KW = process.env.KW ?? '';

async function run(body, ms = 120_000) {
  const r = await fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ms),
  });
  return { status: r.status, j: await r.json() };
}
const clip = (s, n = 200) => {
  const t = String(s ?? '');
  return t.length > n ? `${t.slice(0, n)}…(${t.length})` : t;
};

console.log(`=== 音频直链探针 ${SID} kw=${KW} ===`);

// 1) 搜索
const s = await run({ sourceId: SID, action: 'search', keyword: KW, page: 1 });
if (s.j?.error) {
  console.log('search error:', clip(s.j.error, 300), clip(JSON.stringify(s.j.detail), 300));
  process.exit(0);
}
const items = s.j?.items ?? [];
console.log('search items:', items.length);
items.slice(0, 3).forEach((it) => console.log('  ·', clip(it.title, 40), '|', clip(JSON.stringify(it.payload), 160)));
if (!items.length) process.exit(0);

// 2) 详情（目录）
const d = await run({ sourceId: SID, action: 'detail', id: JSON.stringify(items[0].payload ?? {}) });
if (d.j?.error) {
  console.log('detail error:', clip(d.j.error, 300));
  process.exit(0);
}
const chs = d.j?.chapters ?? [];
console.log('detail kind:', d.j?.kind, '| chapters:', chs.length);
// ⚠️ 取第一个**非卷**章节（卷条目没有正文/media，历史教训）
const ch = chs.find((c) => !c.isVolume) ?? chs[0];
if (!ch) {
  console.log('无章节');
  process.exit(0);
}
console.log('取章:', clip(ch.title, 40), '| isVolume=', ch.isVolume);

// 3) 正文 → media
const c = await run({ sourceId: SID, action: 'content', id: JSON.stringify(ch.payload ?? {}) });
if (c.j?.error) {
  console.log('content error:', clip(c.j.error, 300), clip(JSON.stringify(c.j.detail), 300));
  process.exit(0);
}
const url = c.j?.media?.url ?? '';
console.log('media.url:', clip(url, 160));
console.log('media.headers:', clip(JSON.stringify(c.j?.media?.headers), 160));
console.log('paragraphs:', (c.j?.paragraphs ?? []).length, '| 首段:', clip((c.j?.paragraphs ?? [])[0], 120));
if (!url) process.exit(0);

// 4) 直连 vs 代理 的 Range 行为
const proxied = `${BASE}/api/proxy?u=${encodeURIComponent(url)}&sid=${encodeURIComponent(SID)}`;
console.log('\n--- Range 行为 ---');
const direct = await fetch(url, { headers: { Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(40_000) }).catch((e) => ({ status: 0, headers: new Map(), arrayBuffer: async () => new ArrayBuffer(0), _e: e }));
console.log(`上游直连 + Range → HTTP ${direct.status} len=${(await direct.arrayBuffer()).byteLength} accept-ranges=${direct.headers.get?.('accept-ranges')} content-range=${direct.headers.get?.('content-range')}`);
const viaProxy = await fetch(proxied, { headers: { Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(60_000) });
const pb = Buffer.from(await viaProxy.arrayBuffer());
console.log(`经代理 + Range → HTTP ${viaProxy.status} len=${pb.length} accept-ranges=${viaProxy.headers.get('accept-ranges')} content-range=${viaProxy.headers.get('content-range')}`);
console.log(viaProxy.status === 206 ? '✅ 代理正确透传了区段（音频可拖进度）' : '⚠️ 上游不支持区段 → 代理返回整包（播放器 seek 会退化为全量重取）');
