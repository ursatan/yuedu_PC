/**
 * 整链探针：发现 → 详情 → 目录 → 正文（四段全跑，**不修一处就停**）。
 *
 * 用法：SRC=<sourceId> [BOOK=<bookUrl>] [CH=<章节序号>] node scripts/chain-full.mjs
 * 输出每段的耗时 / 条数 / 错误码，最后一行给「最先失败的那一段」。
 */
const BASE = process.env['BASE'] ?? 'http://127.0.0.1:3411/api';
const SRC = process.env['SRC'] ?? '';
const BOOK = process.env['BOOK'] ?? '';
const CH = Number(process.env['CH'] ?? '0');

const post = async (body, t = 300_000) => {
  const t0 = Date.now();
  const r = await fetch(`${BASE}/run`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(t),
  });
  const j = await r.json().catch(() => ({}));
  return { j, ms: Date.now() - t0 };
};
const brief = (s, n = 160) => String(s ?? '').replace(/\s+/g, ' ').slice(0, n);
const urlOf = (i) => String(i?.url ?? i?.bookUrl ?? i?.payload?.bookUrl ?? '');
const chapUrlOf = (c) => String(c?.payload?.chapterUrl ?? c?.payload?.url ?? c?.url ?? '');

const rows = [];
const fail = [];

// ① 发现（home：分类列表）
const home = await post({ sourceId: SRC, action: 'home' });
const groups = home.j.filters ?? [];
const opts = (groups[0]?.options ?? []).filter((o) => o.value && !o.header);
rows.push(['home', `${home.ms}ms`, `分类 ${opts.length} 个${groups[0]?.options?.length ? ` / 选项 ${groups[0].options.length}` : ''}`, brief(home.j.error)]);
if (home.j.error || opts.length === 0) fail.push(`home: ${brief(home.j.error) || '无可选分类'}`);

// ② 发现（category：内容卡片）
let items = [];
if (opts.length) {
  const cat = await post({ sourceId: SRC, action: 'category', filters: { explore: opts[0].value } });
  items = cat.j.items ?? [];
  rows.push(['category', `${cat.ms}ms`, `卡片 ${items.length} 条`, brief(cat.j.error)]);
  if (items.length === 0) fail.push(`category: ${brief(cat.j.error) || '0 卡片'}`);
}

// ③ 详情 + 目录
const bookUrl = BOOK || urlOf(items[0]);
let chapters = [];
if (bookUrl) {
  const det = await post({ sourceId: SRC, action: 'detail', id: bookUrl });
  chapters = (det.j.chapters ?? []).filter((c) => !c.isVolume);
  const fields = ['title', 'author', 'coverUrl', 'intro', 'kind', 'lastChapter']
    .filter((k) => det.j[k]).join(',');
  rows.push(['detail', `${det.ms}ms`, `字段 ${fields || '（全空）'} · 目录 ${chapters.length} 章`, brief(det.j.error || det.j.tocError)]);
  if (det.j.error) fail.push(`detail: ${brief(det.j.error)}`);
  else if (chapters.length === 0) fail.push(`toc: ${brief(det.j.tocError) || '0 章'}`);
} else {
  rows.push(['detail', '-', '无 bookUrl（上游已失败）', '']);
}

// ④ 正文（默认首章 + 再取一章，看是否只有第一章能出）
const picks = [CH, CH + 1].filter((i) => chapters[i]);
for (const idx of picks) {
  const c = chapters[idx];
  const ct = await post({ sourceId: SRC, action: 'content', id: chapUrlOf(c) });
  const ps = ct.j.paragraphs ?? [];
  const chars = ps.join('').length;
  const media = ct.j.media?.url ? 'media✓' : '';
  const html = ct.j.html ? `html ${String(ct.j.html).length}B` : '';
  rows.push([
    `content[${idx}]`,
    `${ct.ms}ms`,
    `段落 ${ps.length} · ${chars} 字 ${media} ${html}`.trim(),
    brief(ct.j.error),
  ]);
  if (!ps.length && !ct.j.html && !ct.j.media?.url) {
    fail.push(`content[${idx}]: ${brief(ct.j.error) || '正文空'}`);
  }
}

console.log(`\n### ${SRC}（book=${brief(bookUrl, 70)}）`);
for (const [stage, ms, note, err] of rows) {
  console.log(`  ${stage.padEnd(13)} ${ms.padEnd(9)} ${note}${err ? `  ⟵ ${err}` : ''}`);
}
console.log(fail.length ? `  ✗ 失败段：${fail.join(' ｜ ')}` : '  ✓ 四段全通');
process.exit(fail.length ? 1 : 0);
