#!/usr/bin/env node
/**
 * `#632` **轮次索引 / 编号体检**（配合 `docs/rounds/` 的增量式记录策略）。
 *
 * 解决的问题：原来 `backlog.md` + `project-status.md` 是**一份会长大的表**，每轮都要
 * 手工压缩旧行才能过 `check:docs`（一次要花 20~30 分钟，且容易压丢信息）。
 * 现在改成：
 *   · 每轮一个文件 `docs/rounds/YYYY-MM-DD-NN-<slug>.md` —— **只追加、永不改、不限字数**；
 *   · `backlog.md` 只放**未完成**的编号；
 *   · 历史不再靠手抄索引 —— 本脚本从轮次文件的标题行现算。
 *
 * 用法：
 *   node scripts/rounds-index.mjs          # 列全部轮次 + 编号体检
 *   node scripts/rounds-index.mjs --next   # 只打印下一个可用编号（给 backlog 用）
 *   node scripts/rounds-index.mjs --open   # 只列 backlog 里仍未完成的编号
 *
 * 约定（脚本按此解析，别随意改）：
 *   · 文件名：`<YYYY-MM-DD>-<NN>-<slug>.md`，NN 是**当天第几轮**（从 01 起）；
 *   · 标题行：`# <日期>-<NN> · #<编号> <标题>`，可写多个编号（`#630`/`#631`）；
 *   · 编号只在标题行里数，正文里的引用不计入（避免把"顺带提到"当成新任务）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROUNDS = path.join(ROOT, 'docs', 'rounds');
const BACKLOG = path.join(ROOT, 'docs', 'live', 'backlog.md');
const LEGACY_LOGS = path.join(ROOT, 'docs', 'archive', 'logs');

const NAME_RE = /^(\d{4}-\d{2}-\d{2})-(\d{2})-(.+)\.md$/;

/** 读一个轮次文件：返回 {file, date, seq, ids, title} */
export function parseRound(file) {
  const name = path.basename(file);
  const m = NAME_RE.exec(name);
  if (!m) return { file: name, date: '', seq: 0, ids: [], title: '', bad: true };
  const first = fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .find((l) => l.startsWith('# ')) ?? '';
  const heading = first.replace(/^#\s*/, '');
  const ids = [...new Set([...heading.matchAll(/#(\d+)/g)].map((x) => Number(x[1])))];
  return { file: name, date: m[1], seq: Number(m[2]), ids, title: heading };
}

export function listRounds() {
  if (!fs.existsSync(ROUNDS)) return [];
  return fs
    .readdirSync(ROUNDS)
    .filter((f) => f.endsWith('.md') && f !== 'README.md')
    .map((f) => parseRound(path.join(ROUNDS, f)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
}

/**
 * backlog 里**仍未完成**的编号：表格行里状态列含 `⬜` / `🔄` / `◐` 的。
 * 不看"整行有没有 ✅"，因为一行里可能写「A ✅ / B ⬜」。
 */
export function openIds() {
  if (!fs.existsSync(BACKLOG)) return [];
  const out = new Set();
  for (const line of fs.readFileSync(BACKLOG, 'utf8').split(/\r?\n/)) {
    if (!line.startsWith('|')) continue;
    if (!/[⬜🔄◐]/.test(line)) continue;
    // 编号只取行首第一格里的（任务行），避免把正文里提到的编号算进来
    const firstCell = line.split('|')[1] ?? '';
    for (const m of firstCell.matchAll(/#(\d+)/g)) out.add(Number(m[1]));
  }
  return [...out].sort((a, b) => a - b);
}

/** 历史 changelog（`docs/archive/logs/agent-changelog-*.md`）也参与「编号已用过」的判断 */
export function legacyMaxId() {
  if (!fs.existsSync(LEGACY_LOGS)) return 0;
  let max = 0;
  for (const f of fs.readdirSync(LEGACY_LOGS)) {
    if (!/^agent-changelog-.*\.md$/.test(f)) continue;
    const head = fs.readFileSync(path.join(LEGACY_LOGS, f), 'utf8').slice(0, 400);
    for (const m of head.matchAll(/#(\d{2,})/g)) max = Math.max(max, Number(m[1]));
  }
  return max;
}

export function report() {
  const rounds = listRounds();
  const used = new Set();
  for (const r of rounds) for (const id of r.ids) used.add(id);
  const dupSeq = new Map();
  for (const r of rounds) {
    const k = `${r.date}-${r.seq}`;
    dupSeq.set(k, (dupSeq.get(k) ?? 0) + 1);
  }
  return { rounds, used, dupSeq, legacyMax: legacyMaxId(), open: openIds() };
}

// ---- CLI ----
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { rounds, used, dupSeq, legacyMax, open } = report();
  const flag = process.argv[2];
  // 「下一个可用号」必须同时避开：轮次里用过的、历史 changelog 用过的、**backlog 里还开着的**
  const allIds = [...used, legacyMax, ...open].filter((n) => n > 0);
  const next = Math.max(0, ...allIds) + 1;

  if (flag === '--next') {
    console.log(next);
    process.exit(0);
  }
  if (flag === '--open') {
    console.log(open.length ? open.map((n) => `#${n}`).join(' ') : '（无未完成项）');
    process.exit(0);
  }

  console.log('date        seq  ids                 file');
  console.log('----------  ---  ------------------  ----');
  for (const r of rounds) {
    const ids = r.ids.length ? r.ids.map((n) => `#${n}`).join(' ') : '(标题行没写编号)';
    console.log(`${r.date}  ${String(r.seq).padStart(3)}  ${ids.padEnd(18)}  ${r.file}`);
  }
  const dups = [...dupSeq.entries()].filter(([, n]) => n > 1);
  console.log(`\n轮次 ${rounds.length} 个 · 已用编号 ${used.size} 个 · 下一个可用 #${next}`);
  console.log(`未完成（backlog 里 ⬜/🔄/◐）：${open.length ? open.map((n) => `#${n}`).join(' ') : '无'}`);
  const missing = open.filter((n) => used.has(n));
  if (missing.length) console.log(`⚠️ 下列编号在 backlog 里仍标未完成，但已有轮次文件声称做完：${missing.map((n) => `#${n}`).join(' ')}`);
  if (dups.length) {
    console.log(`⚠️ 同日序号重复：${dups.map(([k, n]) => `${k}×${n}`).join(' · ')}（同一天多轮请递增 NN）`);
    process.exitCode = 1;
  }
}
