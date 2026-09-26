/**
 * 「大地资源」选集为空 —— 找它的集地址到底在哪个端点。
 *
 * 已取证：`https://dadiapi.com/feifei2/` **不是 AppleCMS**，它返回的是自定义 JSON：
 *   { status, page, data:[{ vod_id, vod_name, vod_play:"dadim3u8", list_name }], list:[分类…] }
 * 即 **detail 里根本没有集列表**（`vod_play` 只是线路名标记），所以引擎按
 * `vod_play_from`/`vod_play_url` 解析必然得到 0 章。这里枚举常见端点变体，
 * 找出到底哪个端点会给出播放地址（含 .m3u8/.mp4）。
 */
const BASE = process.argv[2] ?? 'https://dadiapi.com/feifei2/';
const ID = process.argv[3] ?? '250796';

const cands = [
  '?ac=videolist&wd=%E6%96%97%E7%BD%97&pg=1',
  `?ac=detail&ids=${ID}&play=1`,
  `?ac=detail&ids=${ID}&full=1`,
  `?ac=detail&ids=${ID}&player=1`,
  `?ac=play&ids=${ID}`,
  `?ac=play&id=${ID}`,
  `?ac=url&ids=${ID}`,
  `?ac=vod&ids=${ID}`,
  `?ac=detail&id=${ID}`,
  `?ac=detail&ids=${ID}&pg=1&wd=`,
];

const M3U8 = /\.(m3u8|mp4|flv)/i;

for (const q of cands) {
  const url = BASE + q;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
    const t = await r.text();
    let keys = '';
    try {
      const j = JSON.parse(t);
      const d0 = j.data?.[0] ?? j.list?.[0] ?? {};
      keys = Object.keys(d0).slice(0, 12).join(',');
    } catch {
      keys = '(非 JSON)';
    }
    const has = M3U8.test(t);
    console.log(q.padEnd(42), '→', r.status, String(t.length).padStart(6), '| 含播放地址', has ? '✅' : ' —', '| 首项键:', keys.slice(0, 90));
    if (has) {
      const m = M3U8.exec(t);
      const i = Math.max(0, (m?.index ?? 0) - 60);
      console.log('    片段:', t.slice(i, i + 260).replace(/\s+/g, ' '));
    }
  } catch (e) {
    console.log(q.padEnd(42), '失败:', String(e?.message ?? e).slice(0, 60));
  }
}
