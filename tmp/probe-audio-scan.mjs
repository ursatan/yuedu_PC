/**
 * 音频源 media 形态扫描（③ 音乐播放失败的取证）。
 *
 * 目的：确认 `bookSourceType=1` 的源产出的媒体直链**格式分布** ——
 * 特别是「是不是有 m3u8」。
 *
 * 为什么关键：前端音频播放器用的是 `new Audio()`（HTMLAudioElement）。
 * **Chromium 的 `<audio>` 不原生支持 HLS（.m3u8）** —— 拿到 m3u8 会立刻
 * 报 `The element has no supported sources` / `no supported source was found`，
 * 而错误信息完全看不出「其实是格式不支持」。这就是要拿数据的地方。
 */
const B = process.env.BASE ?? 'http://127.0.0.1:3399';

const post = async (b, ms = 90000) => {
  const r = await fetch(`${B}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(b),
    signal: AbortSignal.timeout(ms),
  });
  return { s: r.status, j: await r.json() };
};

/** 从 URL 猜实际扩展名（含 query 里的 .m3u8 形态） */
function extOf(u) {
  const clean = String(u).split('?')[0];
  const m = /\.([a-z0-9]{2,5})$/i.exec(clean);
  return m ? m[1].toLowerCase() : '(无扩展名)';
}

const srcs = (await (await fetch(`${B}/api/sources?kind=legado`)).json()).sources;
const audio = srcs.filter((s) => s.kind === 'audio' || /^🔊/.test(s.name ?? ''));
console.log(`音频源 ${audio.length} 个\n`);

const tally = {};
for (const s of audio) {
  const line = [];
  try {
    // 搜索词：优先用源名里能识别的关键词（音乐源搜「夜曲」，听书源搜「三国」）
    const kw = /歌曲|音乐|唱/.test(s.name) ? '夜曲' : '三国';
    let it = null;
    const sr = await post({ sourceId: s.id, action: 'search', keyword: kw, page: 1 });
    it = (sr.j.items ?? [])[0] ?? null;
    if (!it) {
      line.push(`搜索「${kw}」0 条`);
    } else {
      const d = await post({ sourceId: s.id, action: 'detail', id: JSON.stringify(it.payload) });
      const ch = (d.j.chapters ?? [])[0];
      if (!ch) line.push(`目录 0 章`);
      else {
        const c = await post({ sourceId: s.id, action: 'content', id: JSON.stringify(ch.payload) });
        const media = c.j.media ?? null;
        if (!media?.url) line.push(`media 为空（paragraphs ${(c.j.paragraphs ?? []).length}）`);
        else {
          const e = extOf(media.url);
          tally[e] = (tally[e] ?? 0) + 1;
          line.push(`media=${media.format ?? '?'} ext=${e}`);
        }
      }
    }
  } catch (e) {
    line.push(`异常 ${String(e?.message ?? e).slice(0, 50)}`);
  }
  console.log(String(s.name ?? '?').slice(0, 20).padEnd(22), line.join(' | '));
}

console.log('\n=== 扩展名汇总 ===');
for (const [k, v] of Object.entries(tally).sort((a, c) => c[1] - a[1])) console.log(`  ${k.padEnd(12)} ${v}`);
