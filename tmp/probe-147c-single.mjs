/**
 * #147 第 3 步（决定性）：单篇端点到底还认不认 id。
 *
 * 前一步已知：搜索/收藏端点正常（返回大量 novels），但某篇的
 * `GET api.linpx.ink/pixiv/novel/<id>/cache` 恒返回 `{"error":true}`（换 UA / 加头都一样）。
 * 现在从**能用的端点**取新鲜 id，再逐个打单篇端点：
 *   · 若新鲜 id **能拿到正文** ⇒ 单篇端点没坏，是「那些旧 id 已失效」⇒ 源侧数据/缓存问题
 *   · 若新鲜 id **也全 error** ⇒ 单篇端点本身变了 ⇒ 站点侧接口变更（源侧过期）
 *
 * 用法：node tmp/probe-147c-single.mjs
 */
const UA = 'Mozilla/5.0 (Linux; Android 14)';
const H = { 'User-Agent': UA, Accept: 'application/json' };

async function getJson(url) {
  const r = await fetch(url, { headers: H, signal: AbortSignal.timeout(30000) });
  const body = await r.text();
  let j = null;
  try { j = JSON.parse(body); } catch { /* 保留原文 */ }
  return { status: r.status, len: body.length, j, body };
}

const brief = (j, body) =>
  j === null ? `非 JSON：${JSON.stringify(body.slice(0, 60))}`
    : Array.isArray(j) ? `数组 长度=${j.length}`
      : j.error ? `**error=true**（键：${Object.keys(j).join(',')}）`
        : `对象 键=${Object.keys(j).slice(0, 10).join(',')} content=${
          typeof j.content === 'string' ? j.content.length + ' 字' : String(typeof j.content)}`;

async function main() {
  /* 从两个「正常」端点各取 3 个新鲜 id */
  const search = await getJson('https://api.linpx.ink/pixiv/search/novel/%E5%89%91/cache?page=1');
  const searchIds = (search.j?.novels ?? []).slice(0, 3).map((n) => String(n.id));
  const fav = await getJson('https://api.linpx.ink/fav/user/cache');
  const favIds = (Array.isArray(fav.j) ? fav.j : []).slice(0, 3).map((n) => String(n.id));

  console.log(`搜索端点新鲜 id：${searchIds.join(', ') || '(空)'}`);
  console.log(`收藏端点新鲜 id：${favIds.join(', ') || '(空)'}`);
  const ids = [...new Set([...searchIds, ...favIds, '29192468'])];
  console.log(`合计待测：${ids.join(', ')}\n`);

  console.log('【单篇端点 /pixiv/novel/<id>/cache】');
  let ok = 0;
  for (const id of ids) {
    const r = await getJson(`https://api.linpx.ink/pixiv/novel/${id}/cache`);
    if (r.j && !r.j.error) ok++;
    console.log(`   id=${id.padEnd(9)} HTTP ${r.status} len=${String(r.len).padEnd(7)} ${brief(r.j, r.body)}`);
  }

  console.log('\n【批量端点 /pixiv/novels/cache?ids[]= 同批】');
  const q = ids.map((v) => `ids[]=${v}`).join('&');
  const rb = await getJson(`https://api.linpx.ink/pixiv/novels/cache?${q}`);
  console.log(`   HTTP ${rb.status} len=${rb.len} → ${Array.isArray(rb.j) ? `${rb.j.length} 条可用` : brief(rb.j, rb.body)}`);
  if (Array.isArray(rb.j) && rb.j.length) {
    for (const n of rb.j.slice(0, 3)) {
      console.log(`     id=${n.id} title=${JSON.stringify(String(n.title ?? '').slice(0, 30))} content=${typeof n.content === 'string' ? n.content.length + ' 字' : typeof n.content}`);
    }
  }

  console.log(`\n===== 结论口径：单篇端点可用 ${ok}/${ids.length} =====`);
  console.log(ok === 0
    ? '⇒ **全不可用** ⇒ 单篇端点本身变了（站点侧接口变更，源侧过期）'
    : '⇒ **有可用的** ⇒ 单篇端点没问题，是**那批旧 id 已失效**（源侧数据问题）');
}

main().catch((e) => { console.error('异常：', e); process.exit(1); });
