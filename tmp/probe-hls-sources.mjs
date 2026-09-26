/**
 * HLS 播放失败四源取证：把「播放列表经代理后长什么样」看清楚。
 *
 * ## 为什么要看这个（用户已指出这是**回归**）
 * 影院链原先用 `views/PlayerView.vue` —— 它是 `hls.loadSource(原始URL)`（**不经代理**）。
 * 浮窗化之后统一走 `components/MediaPlayer.vue`，而那里现在是「m3u8 播放列表一律走代理」。
 * 于是要回答的关键问题是：
 *   ① 播放列表**原样**长什么样（分片/子列表/key 是绝对还是相对）？
 *   ② 经代理后**被改写成什么**（`rewriteHlsPlaylist` 有没有生效）？
 *   ③ 如果保留相对地址，hls.js 会把它解析到**代理 URL** 下（`/api/proxy?u=…/seg.ts`）⇒
 *      请求必失败 —— 这正好能解释 `fragLoadTimeOut` / `fragParsingError` / `levelParsingError`。
 *
 * 用法：node tmp/probe-hls-sources.mjs [源名关键字...]
 */
const B = process.env.BASE ?? 'http://127.0.0.1:3399';
const KWS = process.argv.slice(2);
const targets = KWS.length ? KWS : ['红牛资源', '小鸡资源', '黄色仓库', '大地资源'];

const post = async (b, ms = 120000) => {
  const r = await fetch(`${B}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(b),
    signal: AbortSignal.timeout(ms),
  });
  return r.json();
};

const all = (await (await fetch(`${B}/api/sources`)).json()).sources;

for (const kw of targets) {
  const cands = all.filter((s) => (s.name ?? '').includes(kw));
  if (!cands.length) {
    console.log(`\n### ${kw}：没有匹配的源`);
    continue;
  }
  for (const s of cands) {
    console.log(`\n### ${s.name} | kind=${s.kind} | id=${s.id}`);
    try {
      // ① 拿一条可播的选集（CMS 走 search → detail → play）
      let payload = null;
      const sr = await post({ sourceId: s.id, action: 'search', keyword: '斗罗', page: 1 });
      const it = (sr.items ?? [])[0];
      if (it) payload = it.payload;
      if (!payload) {
        const ex = await post({ sourceId: s.id, action: 'category', id: JSON.stringify({ url: '', page: 1, filter: '' }) });
        payload = ((ex.items ?? [])[0] ?? {}).payload;
      }
      if (!payload) {
        console.log('  取不到条目（搜索 0 且分类 0）');
        continue;
      }
      const d = await post({ sourceId: s.id, action: 'detail', id: JSON.stringify(payload) });
      const eps = d.chapters ?? [];
      console.log(`  选集数：${eps.length}`);
      if (!eps.length) {
        console.log('  ❌ 没有选集 —— 与用户报的「大地资源：没有解析到选集」同类');
        continue;
      }
      const ep = eps[0];
      const p = ep.payload ?? {};
      const pr = await post({
        sourceId: s.id,
        action: 'play',
        id: JSON.stringify(ep.payload),
        extra: { playRaw: String(p['raw'] ?? ''), from: String(p['from'] ?? '') },
      });
      if (!pr.url) {
        console.log('  play 失败：', String(pr.error ?? '').slice(0, 90));
        continue;
      }
      console.log('  play 直链:', String(pr.url).slice(0, 130));
      console.log('  format:', pr.format, '| alternatives:', (pr.alternatives ?? []).length);

      // ② 原样抓播放列表（node 无同源策略，所以这里只能看**内容**，不能判定 CORS）
      const rawRes = await fetch(pr.url, { signal: AbortSignal.timeout(30000) }).catch((e) => ({ err: String(e?.message ?? e) }));
      if (rawRes.err) {
        console.log('  原样抓取失败:', rawRes.err.slice(0, 80));
      } else {
        const rawText = await rawRes.text();
        const rawLines = rawText.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
        const rel = rawLines.filter((l) => !/^https?:\/\//i.test(l));
        console.log(`  原样：HTTP ${rawRes.status} | type ${rawRes.headers.get('content-type')} | ${rawText.length} 字节`);
        console.log(`    地址行 ${rawLines.length} 条，其中**相对** ${rel.length} 条${rel.length ? '：' + rel.slice(0, 2).join(' , ') : ''}`);
        const keyLine = rawText.split('\n').find((l) => l.includes('EXT-X-KEY'));
        if (keyLine) console.log('    KEY:', keyLine.trim().slice(0, 120));
        const variant = rawLines.length && /EXT-X-STREAM-INF/.test(rawText);
        console.log(`    类型：${variant ? '**master（多码率，含子播放列表）**' : 'media（含分片）'}`);
      }

      // ③ 经代理抓（这是新的实际路径）
      const proxied = `${B}/api/proxy?u=${encodeURIComponent(pr.url)}&sid=${encodeURIComponent(s.id)}`;
      const proxyRes = await fetch(proxied, { signal: AbortSignal.timeout(60000) }).catch((e) => ({ err: String(e?.message ?? e) }));
      if (proxyRes.err) {
        console.log('  ❌ 经代理抓取失败:', proxyRes.err.slice(0, 90));
        continue;
      }
      const pText = await proxyRes.text();
      const pLines = pText.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
      const pRel = pLines.filter((l) => !/^https?:\/\//i.test(l));
      console.log(`  经代理：HTTP ${proxyRes.status} | type ${proxyRes.headers.get('content-type')} | ${pText.length} 字节`);
      console.log(`    地址行 ${pLines.length} 条，其中**相对** ${pRel.length} 条${pRel.length ? ' ⚠️ ' + pRel.slice(0, 2).join(' , ') : ' ✓'}`);
      const pKey = pText.split('\n').find((l) => l.includes('EXT-X-KEY'));
      if (pKey && pKey !== (rawRes.err ? '' : rawRes.text)) console.log('    KEY(经代理):', pKey.trim().slice(0, 120));
      if (pRel.length) {
        console.log('    ⚠️ 相对地址会被 hls.js 解析到代理路径下 ⇒ 必失败（这就是那三个 hls 报错的形状）');
      }
      // ④ 抽一条地址，看经代理与直连的差异（若是子播放列表，还能顺带发现 CORS 问题）
      const first = pLines[0];
      if (first) {
        const direct = await fetch(first, { signal: AbortSignal.timeout(30000) }).catch((e) => ({ err: String(e?.message ?? e) }));
        console.log(`    首个地址直连：${direct.err ? 'ERR ' + direct.err.slice(0, 50) : 'HTTP ' + direct.status + ' | type ' + direct.headers.get('content-type')}`);
      }
    } catch (e) {
      console.log('  异常:', String(e?.message ?? e).slice(0, 120));
    }
  }
}
