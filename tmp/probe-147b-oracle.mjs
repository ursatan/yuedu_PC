/**
 * #147 第 2 步：判定 `api.linpx.ink` 的 `{"error":true}` 是「接口变了」还是「单篇没了」。
 *
 * 判据（4 组对照，缺一组都不能定案）：
 *   ① 多个 novelId × 默认 UA        —— 全 error ⇒ 不是单篇问题
 *   ② 同 id × 带 `X-Requested-With: XMLHttpRequest`（源 jsLib 里更新检查用的头）
 *   ③ 同 id × 源里 `header` 字段声明的头
 *   ④ 同 id × 网页版 `linpx.ink/pixiv/novel/<id>`（看小说本身还在不在）
 *   ⑤ 批量端点 `api.linpx.ink/pixiv/novels/cache?ids[]=`（另一条路，若它正常⇒只有单篇端点变）
 *
 * 用法：node tmp/probe-147b-oracle.mjs 29192468 <id2> <id3> ...
 */
const IDS = process.argv.slice(2).filter((x) => /^\d+$/.test(x));
if (!IDS.length) { console.log('用法：node tmp/probe-147b-oracle.mjs <id> [id...]'); process.exit(1); }

const UA_ANDROID = 'Mozilla/5.0 (Linux; Android 14)';
const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

async function get(url, headers = {}) {
  try {
    const r = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(30000) });
    const body = await r.text();
    return { status: r.status, ct: r.headers.get('content-type') ?? '', len: body.length, body };
  } catch (e) {
    return { status: 0, ct: '', len: 0, body: '', err: `${e.message}${e.cause ? ' / ' + (e.cause.code ?? e.cause.message) : ''}` };
  }
}

const brief = (r) => (r.err ? `ERR ${r.err}` : `HTTP ${r.status} len=${r.len} ${JSON.stringify(r.body.slice(0, 70))}`);

async function main() {
  console.log(`对照样本：${IDS.join(', ')}\n`);

  console.log('【①】单篇端点 × 默认（Android UA），逐 id');
  for (const id of IDS) {
    const r = await get(`https://api.linpx.ink/pixiv/novel/${id}/cache`, { 'User-Agent': UA_ANDROID, Accept: 'application/json' });
    console.log(`   id=${id}  ${brief(r)}`);
  }

  console.log('\n【②】同 id × 带 X-Requested-With: XMLHttpRequest');
  for (const id of IDS.slice(0, 2)) {
    const r = await get(`https://api.linpx.ink/pixiv/novel/${id}/cache`, {
      'User-Agent': UA_ANDROID, Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest',
    });
    console.log(`   id=${id}  ${brief(r)}`);
  }

  console.log('\n【③】同 id × 桌面 Chrome UA');
  for (const id of IDS.slice(0, 2)) {
    const r = await get(`https://api.linpx.ink/pixiv/novel/${id}/cache`, { 'User-Agent': UA_DESKTOP, Accept: 'application/json' });
    console.log(`   id=${id}  ${brief(r)}`);
  }

  console.log('\n【④】网页版（小说本体还在不在）');
  for (const id of IDS.slice(0, 3)) {
    const r = await get(`https://linpx.ink/pixiv/novel/${id}`, { 'User-Agent': UA_DESKTOP });
    const title = /<title>([^<]*)<\/title>/i.exec(r.body)?.[1] ?? '';
    console.log(`   id=${id}  ${brief(r)}  title=${JSON.stringify(title.slice(0, 60))}`);
  }

  console.log('\n【⑤】批量端点 novels/cache?ids[]=');
  const q = IDS.slice(0, 3).map((v) => `ids[]=${v}`).join('&');
  const rb = await get(`https://api.linpx.ink/pixiv/novels/cache?${q}`, { 'User-Agent': UA_ANDROID, Accept: 'application/json' });
  console.log(`   ${brief(rb)}`);

  console.log('\n【⑥】搜索/收藏端点（对照组：它们在引擎里是正常的）');
  for (const u of [
    'https://api.linpx.ink/fav/user/cache', // 源 searchUrl 实际用的（urlUserFavorite）
    'https://api.linpx.ink/pixiv/search/novel/%E5%89%91/cache?page=1', // urlSearchNovel
  ]) {
    const r = await get(u, { 'User-Agent': UA_ANDROID, Accept: 'application/json' });
    console.log(`   ${u}\n     ${brief(r)}`);
  }
}

main().catch((e) => { console.error('异常：', e); process.exit(1); });
