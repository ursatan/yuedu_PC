/**
 * #82 回归护栏：482 源批量基线 + 「由通过变失败」差异检测。
 *
 * 为什么需要它：用户反复反馈「修复是修复问题，不是把好的修成坏的」。
 * 靠人工实测发现回归不可持续 → 把「四段链路」变成可 diff 的**结构化快照**：
 * 每源每段只记「判定 + 数量 + 错误类别」，不记原文（体积可控、可长期留存）。
 *
 * 用法：
 *   node scripts/baseline.mjs                     跑全量 → data/baseline/YYYY-MM-DD.json
 *   node scripts/baseline.mjs --limit 30          只跑前 30 个（冒烟）
 *   node scripts/baseline.mjs --only 腾讯漫画      只跑名称匹配的源
 *   node scripts/baseline.mjs --concurrency 3     并发（默认 3；站点抖动大时降到 2）
 *   node scripts/baseline.mjs --diff <旧.json> [新.json]   只列「由通过变失败」的源
 *
 * 判定口径（与 tmp/diag-sources.mjs 一致，避免两套标准）：
 *   搜索 ok = items > 0；详情 ok = 拿到 title；目录 ok = chapters > 0；正文 ok = paragraphs > 0 或 media
 * 关键词优先用源自己的 `checkKeyWord`（否则会把「站点确无此书」误判成失败）。
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const args = process.argv.slice(2);
const flag = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def;
};
const has = (name) => args.includes(`--${name}`);

/* ── diff 模式：只报「由通过变失败」 ─────────────────────────────────── */
if (has('diff')) {
  const [oldFile, newFile] = args.filter((a) => a.endsWith('.json'));
  const oldB = JSON.parse(readFileSync(oldFile, 'utf8'));
  const newB = JSON.parse(readFileSync(newFile ?? newestBaseline(), 'utf8'));
  const stages = ['search', 'detail', 'toc', 'content'];
  const key = (b) => new Map(b.sources.map((s) => [s.id, s]));
  const o = key(oldB);
  const n = key(newB);
  let regress = 0;
  let fixed = 0;
  for (const [id, ns] of n) {
    const os = o.get(id);
    if (!os) continue;
    for (const st of stages) {
      if (!ns[st]) continue; // 前一段失败 → 该段没跑（不是回归）
      if (os[st]?.ok && !ns[st].ok) {
        regress++;
        console.log(`🔴 回归 ${ns.name} [${st}] ${os[st].n} → 失败(${ns[st].err ?? '?'})`);
      } else if (!os[st]?.ok && ns[st].ok) {
        fixed++;
      }
    }
  }
  console.log(`\n回归 ${regress} 处 / 转好 ${fixed} 处（对比 ${oldFile} ⇄ ${newFile ?? newestBaseline()}）`);
  console.log(regress === 0 ? '✅ 无「由通过变失败」——可以提交' : '❌ 存在回归，先解释再提交');
  process.exit(regress === 0 ? 0 : 1);
}

function newestBaseline() {
  const dir = 'data/baseline';
  if (!existsSync(dir)) throw new Error('还没有基线文件');
  const fs = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  if (!fs.length) throw new Error('还没有基线文件');
  return join(dir, fs[fs.length - 1]);
}

/* ── 取源清单 + 关键词 ─────────────────────────────────────────────── */
const all = (await (await fetch(`${BASE}/api/sources`)).json()).sources;

/** 源 id → checkKeyWord（文件源从语料读；导入源从 overlay 读） */
function keywordMap() {
  const m = new Map();
  const dir = 'data/sources/book-482';
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const j = JSON.parse(readFileSync(join(dir, f), 'utf8'));
        const kw = j?.ruleSearch?.checkKeyWord;
        if (typeof kw === 'string' && kw) m.set(f.replace(/\.json$/, ''), kw);
      } catch {
        /* 跳过坏文件 */
      }
    }
  }
  try {
    const ov = JSON.parse(readFileSync('data/imported-sources.json', 'utf8'));
    for (const s of ov.sources ?? []) {
      const kw = s?.raw?.ruleSearch?.checkKeyWord;
      if (s?.id && typeof kw === 'string' && kw) m.set(s.id, kw);
    }
  } catch {
    /* 无 overlay */
  }
  return m;
}
const KW = keywordMap();

let targets = all.filter((s) => s.engine === 'legado' || !s.engine);
const only = flag('only');
if (only) {
  // 支持逗号分隔的多片段（复跑一组回归候选时用；单个片段行为不变）
  const frags = only.split(',').map((x) => x.trim()).filter(Boolean);
  targets = targets.filter((s) => frags.some((f) => s.id === f || (s.name ?? '').includes(f)));
}
const limit = Number(flag('limit', 0));
if (limit > 0) targets = targets.slice(0, limit);
const CONC = Number(flag('concurrency', 3));

/* ── 单源四段 ──────────────────────────────────────────────────────── */
const clip = (s, n = 120) => {
  const t = String(s ?? '').replace(/\s+/g, ' ');
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/** 错误 → 类别（把长尾错误归一，便于统计与 diff） */
function errClass(d) {
  if (!d) return 'NO_RESPONSE';
  if (d.error) {
    const det = d.detail ?? {};
    const input = String(det.input ?? '');
    if (/is not a function/.test(input)) return `RULE_PARSE:NOT_A_FUNCTION:${clip(input.match(/[\w.$]+ is not a function/)?.[0] ?? '', 40)}`;
    if (/Maximum call stack/.test(input)) return 'RULE_PARSE:STACK_OVERFLOW';
    if (/Unexpected token '<'/.test(input)) return 'RULE_PARSE:HTML_AS_JSON';
    if (/Unexpected end of JSON/.test(input)) return 'RULE_PARSE:EMPTY_BODY';
    if (/is not defined/.test(input)) return `RULE_PARSE:NOT_DEFINED:${clip(input.match(/[\w.]+ is not defined/)?.[0] ?? '', 40)}`;
    if (/Cannot read propert/.test(input)) return 'RULE_PARSE:NULL_DEREF';
    return `${d.error}:${clip(input, 60)}`;
  }
  return null;
}

async function api(body, ms = 30_000) {
  try {
    const r = await fetch(`${BASE}/api/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ms),
    });
    return await r.json();
  } catch (e) {
    const err = e;
    return { error: err.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK', detail: { input: err.message } };
  }
}

async function probe(src) {
  const rec = { id: src.id, name: src.name, search: null, detail: null, toc: null, content: null };
  const t0 = Date.now();
  const kw = KW.get(src.id) ?? '剑';
  const s = await api({ sourceId: src.id, action: 'search', keyword: kw }, 40_000);
  const items = s?.items ?? [];
  rec.search = { ok: items.length > 0, n: items.length, ms: Date.now() - t0 };
  const ec = errClass(s);
  if (ec) rec.search.err = ec;
  if (s?.hint) rec.search.hint = clip(s.hint, 80);
  if (!items.length) {
    rec.totalMs = Date.now() - t0;
    return rec;
  }

  const t1 = Date.now();
  const d = await api({ sourceId: src.id, action: 'detail', id: JSON.stringify(items[0].payload ?? {}) }, 45_000);
  const chs = d?.chapters ?? [];
  rec.detail = { ok: !!d?.title, n: chs.length, ms: Date.now() - t1, title: clip(d?.title, 40) };
  const ec2 = errClass(d);
  if (ec2) rec.detail.err = ec2;
  if (!chs.length) {
    rec.totalMs = Date.now() - t0;
    return rec;
  }

  rec.toc = { ok: true, n: chs.length };
  if (!rec.detail.ok) rec.toc.partial = true;

  const t2 = Date.now();
  const c = await api({ sourceId: src.id, action: 'content', id: JSON.stringify(chs[0].payload ?? {}) }, 60_000);
  const paras = c?.paragraphs ?? [];
  rec.content = { ok: paras.length > 0 || !!c?.media, n: paras.length, ms: Date.now() - t2, media: !!c?.media };
  const ec3 = errClass(c);
  if (ec3) rec.content.err = ec3;
  rec.totalMs = Date.now() - t0;
  return rec;
}

/* ── 并发执行（低并发 + 进度输出） ─────────────────────────────────── */
const results = [];
let done = 0;
const queue = [...targets];
async function worker() {
  while (queue.length) {
    const src = queue.shift();
    if (!src) break;
    let rec;
    try {
      rec = await probe(src);
    } catch (e) {
      rec = { id: src.id, name: src.name, search: { ok: false, n: 0, err: `PROBE_THROW:${String(e).slice(0, 60)}` } };
    }
    results.push(rec);
    done++;
    const mark = ['search', 'detail', 'toc', 'content'].map((k) => (rec[k]?.ok ? '●' : '○')).join('');
    console.log(`[${String(done).padStart(3)}/${targets.length}] ${mark} ${clip(rec.name, 24)} ${rec.totalMs ?? ''}ms${rec.search?.err ? ` ${rec.search.err.slice(0, 50)}` : ''}`);
  }
}
const T0 = Date.now();
await Promise.all(Array.from({ length: Math.max(1, CONC) }, () => worker()));

/* ── 落盘 + 汇总 ──────────────────────────────────────────────────── */
mkdirSync('data/baseline', { recursive: true });
const stamp = flag('tag') ?? new Date().toISOString().slice(0, 10);
const out = {
  base: BASE,
  date: stamp,
  total: results.length,
  concurrency: CONC,
  elapsedMs: Date.now() - T0,
  sources: results.sort((a, b) => (a.id < b.id ? -1 : 1)),
};
const file = `data/baseline/${stamp}.json`;
writeFileSync(file, JSON.stringify(out, null, 1));

const stages = ['search', 'detail', 'toc', 'content'];
console.log('\n===== 分段通过率 =====');
for (const st of stages) {
  const pool = results.filter((r) => r[st]);
  const ok = pool.filter((r) => r[st].ok).length;
  console.log(`  ${st.padEnd(8)} ${String(ok).padStart(3)}/${String(pool.length).padEnd(3)} ${pool.length ? Math.round((ok / pool.length) * 100) : 0}%`);
}
const errs = new Map();
for (const r of results) {
  for (const st of stages) {
    const e = r[st]?.err;
    if (e) errs.set(e, (errs.get(e) ?? 0) + 1);
  }
}
console.log('\n===== 错误类别 Top 20 =====');
[...errs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).forEach(([e, n]) => console.log(`  ${String(n).padStart(3)}  ${e}`));
console.log(`\n基线已写入 ${file}（${Math.round(out.elapsedMs / 1000)}s）`);
console.log('对比回归：node scripts/baseline.mjs --diff data/baseline/<旧>.json');
