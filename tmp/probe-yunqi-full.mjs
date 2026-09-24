/**
 * #115 修复后的**真实链路验收**：对 8015 章那本《惊天剑帝》（目录页 6.19MB / 16124 个 `<a>`）
 * 跑 detail → 目录 → **正文第一章**，并全程读服务端堆峰值。
 *
 * 验收口径（用户指定）：目录能正常获取 + 正文第一章能正确匹配到即可，不必跑完全部章节。
 * 对照：修复前这一步会让服务端堆冲到 4135MB 并 `FATAL ERROR: Reached heap limit`。
 *
 * 用法（服务端须在跑）：
 *   node tmp/probe-yunqi-full.mjs
 */
const BASE = 'http://127.0.0.1:3000';
const SID = 'https___yunqi.qq.com';
const TARGET_BOOK = 'https://yunqi.qq.com/detail/20504143';

async function diag(tag) {
  try {
    const d = await (await fetch(`${BASE}/api/diag`)).json();
    return `peak ${d.mem?.peakHeapUsedMB}MB / now ${d.mem?.heapUsedMB}MB`;
  } catch {
    return `DIAG_FAIL(${tag}) —— 服务端可能已崩`;
  }
}
async function run(body, ms = 120_000) {
  const r = await fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ms),
  });
  return await r.json();
}

console.log(`起点堆：${await diag('start')}`);
console.log('─'.repeat(96));

/* 1) search：找目标书（8015 章那本） */
const t0 = Date.now();
const s = await run({ sourceId: SID, action: 'search', keyword: '剑' });
const items = s.items ?? [];
console.log(`search  items=${items.length} ${Date.now() - t0}ms | ${await diag('search')}`);
for (const it of items.slice(0, 6)) {
  console.log(`   · ${String(it.title).slice(0, 26).padEnd(28)} ${JSON.stringify(it.payload).slice(0, 60)}`);
}
const hit = items.find((it) => String(it.payload?.bookUrl ?? '').includes('20504143')) ?? items[0];
if (!hit) {
  console.log('★ search 没有结果，无法继续');
  process.exit(0);
}
console.log(`选中：${hit.title} | bookUrl=${TARGET_BOOK}（若 search 未命中该书则用第一条）`);

/* 2) detail（含目录阶段）—— 修复前就在这一步 OOM */
const t1 = Date.now();
const d = await run({ sourceId: SID, action: 'detail', id: JSON.stringify({ ...hit.payload, bookUrl: TARGET_BOOK }) });
const chapters = d.chapters ?? [];
console.log('─'.repeat(96));
console.log(
  `detail  title=${JSON.stringify(d.title)} | 目录章数=${chapters.length} | ${Date.now() - t1}ms | ${await diag('detail')}`,
);
console.log(`  封面=${String(d.cover ?? '').slice(0, 60)} | 作者=${JSON.stringify(d.author)}`);

/* 3) content：只取第一章（用户指定的验收口径） */
if (chapters.length) {
  const c0 = chapters[0];
  const t2 = Date.now();
  const c = await run({ sourceId: SID, action: 'content', id: JSON.stringify(c0.payload ?? {}) });
  const paras = c.paragraphs ?? [];
  console.log('─'.repeat(96));
  console.log(`content 首章=${JSON.stringify(c0.title)} | 正文段数=${paras.length} | media=${!!c.media} | ${Date.now() - t2}ms | ${await diag('content')}`);
  console.log(`  首段：${String(paras[0] ?? '(空)').slice(0, 100)}`);
  console.log('─'.repeat(96));
  const okToc = chapters.length > 0;
  const okBody = paras.length > 0 || !!c.media;
  console.log(
    okToc && okBody
      ? `✅ 验收通过：目录 ${chapters.length} 章 + 正文首章 ${paras.length} 段`
      : `❌ 未通过：目录=${chapters.length} 正文段=${paras.length}`,
  );
}
