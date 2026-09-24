/**
 * 禁漫天堂「目录只剩一章」单源定性探针。
 *
 * 用法：node tmp/probe-jm-toc.mjs
 *
 * 为什么单独写：用户报「目录之前正常，现在只剩一章」，必须先把
 * 「explore 拿到的 bookUrl → detail 的 chapters」这条链跑通并打印**原始条目**，
 * 才能判断是「规则命中 1 个元素」还是「命中的是卷条目/占位条目」。
 * 记忆里的教训：报「正文 0 段」前先打印 payload，确认不是卷条目。
 */
const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const SID = process.env.SID ?? 'https___jmcomicui.net';

async function run(body, ms = 120_000) {
  const r = await fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ms),
  });
  const j = await r.json();
  return { status: r.status, j };
}

const clip = (s, n = 400) => {
  const t = String(s ?? '');
  return t.length > n ? `${t.slice(0, n)}…(${t.length})` : t;
};

console.log(`=== 探针目标 ${SID} ===\n`);

// ---- 1. 取一个真实 bookUrl ----
// 注意：legado 引擎的动作名是 `home` / `category`（**没有** `explore` —— 那是 UI 概念，
// 见 hub.run 的 `engine[action]` 直取）；`category` 需要 filters，先试 home 再试空 filters 的 category。
console.log('--- [1] home ---');
let ex = await run({ sourceId: SID, action: 'home', page: 1 });
console.log('HTTP', ex.status, '| keys:', Object.keys(ex.j ?? {}).join(','));
if (ex.j?.error) console.log('error:', clip(ex.j.error, 300));
let items = Array.isArray(ex.j?.items) ? ex.j.items : [];
if (!items.length) {
  console.log('--- [1b] category（空 filters） ---');
  ex = await run({ sourceId: SID, action: 'category', page: 1, filters: {} });
  console.log('HTTP', ex.status, '| keys:', Object.keys(ex.j ?? {}).join(','));
  if (ex.j?.error) console.log('error:', clip(ex.j.error, 300));
  items = Array.isArray(ex.j?.items) ? ex.j.items : [];
}
console.log('items:', items.length);
for (const it of items.slice(0, 3)) {
  console.log('  ·', clip(it.title, 40), '| payload=', clip(JSON.stringify(it.payload), 220));
}

// ---- 2. detail：目录规则命中（用户报的正是这里「只剩一章」）----
const target = items[0];
if (!target?.payload) {
  console.log('\n⚠️ explore 未取到条目，无法继续 detail。');
  process.exit(0);
}
console.log('\n--- [2] detail ---');
const payload = target.payload ?? {};
const d = await run({ sourceId: SID, action: 'detail', id: JSON.stringify(payload) });
console.log('HTTP', d.status);
if (d.j?.error) console.log('error:', clip(d.j.error, 300), '\ndetail:', clip(JSON.stringify(d.j.detail), 300));
const chs = Array.isArray(d.j?.chapters) ? d.j.chapters : [];
console.log('kind   :', d.j?.kind);
console.log('title  :', clip(d.j?.title, 60));
console.log('chapters:', chs.length);
for (const c of chs.slice(0, 8)) {
  console.log('  ·', JSON.stringify({ title: clip(c.title, 40), isVolume: c.isVolume, chapterUrl: clip(c.payload?.chapterUrl, 140) }));
}

// ---- 3. 正文首章：media / 图片（用户报「图片还是切条的，没有解密」）----
if (chs.length) {
  console.log('\n--- [3] content（第 1 章） ---');
  const c0 = chs[0];
  const c = await run({ sourceId: SID, action: 'content', id: JSON.stringify(c0.payload ?? {}) });
  console.log('HTTP', c.status);
  if (c.j?.error) console.log('error:', clip(c.j.error, 300), '\ndetail:', clip(JSON.stringify(c.j.detail), 400));
  const ps = Array.isArray(c.j?.paragraphs) ? c.j.paragraphs : [];
  console.log('paragraphs:', ps.length);
  console.log('media:', clip(JSON.stringify(c.j?.media), 200));
  console.log('imageDecode:', c.j?.imageDecode, '| imageStyle:', c.j?.imageStyle);
  for (const p of ps.slice(0, 3)) console.log('  ·', clip(p, 160));
}
