/**
 * `#643` 批量取证：走**真实服务端链路**（`/api/run`，每次独立请求 ⇒ 跨阶段变量也会被验到）。
 *
 * 用法：
 *   node tmp/probe-run-643.mjs <sourceId> home
 *   node tmp/probe-run-643.mjs <sourceId> category [key=value]
 *   node tmp/probe-run-643.mjs <sourceId> detail <bookUrl>
 *   node tmp/probe-run-643.mjs <sourceId> toc <bookUrl>
 *   node tmp/probe-run-643.mjs <sourceId> content <chapterUrl>
 *   node tmp/probe-run-643.mjs <sourceId> full            # home→category→detail→toc→content 全链
 *
 * BASE 可覆盖：BASE=http://127.0.0.1:3000
 */
const BASE = (process.env.BASE ?? 'http://127.0.0.1:3000') + '/api';
const [sourceId, action, ...rest] = process.argv.slice(2);
if (!sourceId || !action) {
  console.error('用法: node tmp/probe-run-643.mjs <sourceId> <action> [arg]');
  process.exit(1);
}

const clip = (s, n = 300) => {
  const t = typeof s === 'string' ? s : JSON.stringify(s);
  return t == null ? String(t) : t.length > n ? `${t.slice(0, n)}…(${t.length})` : t;
};

async function run(act, extra = {}, label = act) {
  const t0 = Date.now();
  const body = { sourceId, action: act, ...extra };
  let j = {};
  let status = 0;
  try {
    const r = await fetch(`${BASE}/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(180_000),
    });
    status = r.status;
    j = await r.json().catch(() => ({}));
  } catch (e) {
    console.log(`\n### ${label}  ✗ 请求异常 ${e?.message ?? e}`);
    return null;
  }
  const ms = Date.now() - t0;
  const items = j.items ?? [];
  console.log(`\n### ${label}  status=${status} ${ms}ms`);
  if (j.error) console.log(`  error = ${clip(j.error, 400)}`);
  if (j.detail?.cause) console.log(`  cause = ${clip(j.detail.cause, 400)}`);
  if (j.netChallenge) console.log(`  netChallenge = ${clip(j.netChallenge, 200)}`);
  if (j.hint) console.log(`  hint = ${clip(j.hint, 300)}`);
  if (j.tocEmptyHint) console.log(`  tocEmptyHint = ${clip(j.tocEmptyHint, 200)}`);
  // detail 不是列表：打印它自己的关键字段（教训：别拿 items 去看 detail）
  if (Array.isArray(j.chapters)) {
    console.log(`  detail.title = ${clip(j.title, 80)}`);
    console.log(`  detail.kind  = ${clip(j.kind, 20)}  wordCount=${clip(j.wordCount, 20)}`);
    console.log(`  detail.tocUrl= ${clip(j.tocUrl, 110)}`);
    console.log(`  chapters     = ${j.chapters.length}${j.tocError ? `  tocError=${clip(j.tocError, 260)}` : ''}`);
    if (j.chapters.length) console.log(`    ch[0] = ${clip(j.chapters[0], 220)}`);
    if (j.mediaKind) console.log(`  mediaKind = ${clip(j.mediaKind, 40)}`);
    if (j.tocEmptyHint) console.log(`  tocEmptyHint = ${clip(j.tocEmptyHint, 200)}`);
  }
  console.log(`  items = ${items.length}`);
  if (items.length) console.log(`  item[0] = ${clip(items[0], 400)}`);
  for (const it of items.slice(0, 3)) {
    const u = it.url ?? it.bookUrl ?? it.href ?? it.payload?.url ?? it.payload?.bookUrl ?? '';
    console.log(`    - ${clip(it.title ?? it.name ?? '', 50)} | u=${clip(u, 90)}`);
  }
  if (action === undefined) return j;
  return j;
}

const PICK = process.env.PICK ?? '';
function firstFilter(filters) {
  const ok = (o) => o?.value && !o.header && (!o.kind || o.kind === 'url');
  if (PICK) {
    for (const g of filters ?? []) {
      for (const o of g.options ?? []) {
        if (ok(o) && String(o.name ?? '').includes(PICK)) return { key: g.key, value: o.value, title: g.title, opt: o.name };
      }
    }
    console.log(`  ⚠️ PICK=${PICK} 未命中，回落第一个`);
  }
  for (const g of filters ?? []) {
    for (const o of g.options ?? []) {
      if (ok(o)) return { key: g.key, value: o.value, title: g.title, opt: o.name };
    }
  }
  return null;
}

if (action === 'full') {
  const home = await run('home');
  const filters = home?.filters ?? [];
  console.log(`  filters = ${filters.length} 组`);
  for (const g of filters.slice(0, 8)) {
    console.log(`    [${g.key}] ${clip(g.title, 30)} → ${(g.options ?? []).length} 项: ${(g.options ?? []).slice(0, 4).map((o) => `${o.name}=${clip(o.value, 40)}`).join(' | ')}`);
  }
  const pick = firstFilter(filters);
  let cat = null;
  if (pick) {
    console.log(`\n--- 点分类 [${pick.title}] ${pick.opt} = ${clip(pick.value, 80)}`);
    cat = await run('category', { filters: { [pick.key]: pick.value } }, 'category');
  }
  const listItems = cat?.items?.length ? cat.items : home?.items ?? [];
  const urlOf = (i) => i?.url ?? i?.bookUrl ?? i?.href ?? i?.payload?.url ?? i?.payload?.bookUrl ?? i?.payload?.chapterUrl ?? i?.chapterUrl ?? '';
  const book = listItems.find((i) => urlOf(i));
  if (!book) { console.log('\n(无可用 bookUrl，链路到此为止)'); process.exit(0); }
  console.log(`\n--- 详情 bookUrl = ${clip(urlOf(book), 100)}`);
  const det = await run('detail', { id: String(urlOf(book)) }, 'detail');
  const chapters = Array.isArray(det?.chapters) ? det.chapters : [];
  /**
   * ⚠️ 必须跳过 `isVolume` 卷条目：书旗听书/七猫这类源的目录里第一条常是
   * `{"title":"🏮〖正文〗🏮","isVolume":true,"payload":{...}}`（卷标题，**没有正文**）。
   * 直接取 `chapters[0]` 会得到 `NETWORK@request: 正文页 HTTP 404` 的**假故障**。
   * （这是 MEMORY 里 #113 挂过两轮的老坑，探针侧再记一次。）
   */
  const ch = chapters.find((c) => !c.isVolume && urlOf(c)) ?? chapters.find((c) => urlOf(c));
  const realChs = chapters.filter((c) => !c.isVolume);
  console.log(`  非卷章节 = ${realChs.length} / ${chapters.length}`);
  if (!ch) { console.log('\n(无章节可看正文)'); process.exit(0); }
  console.log(`\n--- 正文 chapter = ${clip(ch.title, 40)} url=${clip(urlOf(ch), 100)}`);
  const con = await run('content', { id: String(urlOf(ch)) }, 'content');
  const paras = con?.paragraphs ?? con?.content?.paragraphs ?? [];
  console.log(`  paragraphs = ${paras.length}`);
  if (paras.length) {
    const joined = paras.join('\n');
    console.log(`  总字数 = ${joined.length}`);
    console.log(`  含 &nbsp; = ${(joined.match(/&nbsp;/g) ?? []).length} 处`);
    console.log(`  前 200 字 = ${clip(joined, 200)}`);
  }
  if (con?.media) console.log(`  media = ${clip(con.media, 300)}`);
  if (con?.kind) console.log(`  kind = ${con.kind}`);
  process.exit(0);
}

const arg = rest[0];
const extra = {};
if (action === 'category') {
  if (arg?.includes('=')) {
    /**
     * ⚠️ **必须用 indexOf 切第一个 `=`**：`String.split('=')` 会把值里自带的 `=` 一起切碎
     * （aff 的 `…/browse?page={{page}}` 就这么被截成 `…/browse?page`，于是「带 webView 选项」
     * 的对照组其实发的是**裸 URL**，测的根本不是同一条路 —— 2026-10-26 踩过）。
     */
    const i = arg.indexOf('=');
    extra.filters = { [arg.slice(0, i)]: arg.slice(i + 1) };
  } else extra.filters = {};
} else if (arg) extra.id = arg;
const r = await run(action, extra);
process.exit(0);
