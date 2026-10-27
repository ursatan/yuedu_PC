/**
 * `#307` RSS 完整链路（分类）+ 源图标 —— 真语料端到端冒烟
 *
 * 做的事（全自动：备料 → 起临时实例 → 打 API → 断言 → 收摊）：
 *  1. 从真实语料 `data/seed/rssSource.json` 挑几个**多分类**源，写成种子 JSON（`#651` 起源库为唯一存储）；
 *  2. 起**临时实例**（换端口 3407 + 独立 `YUEDU_DATA_DIR`/`YUEDU_KV_FILE`/`YUEDU_BOOK_DIR`/`YUEDU_CMS_DIR`）；
 *  3. `POST /api/run` 打 `home`：断言分类条 = **源规则解析出的真分类**（与离线解析逐条比），
 *     且**不再出现**旧版注入的 `{name:'最新', value:'feed'}`；
 *  4. `POST /api/run` 打 `category`（带 `filters.explore`）：打印真站返回条数（网络不可控，只打印不判死）；
 *  5. `GET /api/sources`：断言 `icon` 字段按 `sourceIcon` 透出（`#307` 图标通路）。
 *
 * 为什么 L1（分类）必须是硬断言：它是本次修复的**因果链**——
 * 旧实现把整段多行 `sortUrl` 当 URL 打出去，请求必然打空 ⇒ 列表恒 0 条。
 * 分类解析本身**不依赖网络**（非 JS 型 sortUrl 纯切分），所以这条判据可离线复核。
 *
 * 用法：node scripts/probe-307-rss-link.mjs
 * ⚠️ 会起一个临时实例（端口 3407）。不会碰 3000 的数据目录。
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const REPO = 'F:/yuedu_PC';
const PORT = 3407;
const APP = `http://127.0.0.1:${PORT}`;
const RUN_TAG = `yuedu-307-${Date.now() % 100000}`;
const CMS_DIR = path.join(tmpdir(), RUN_TAG + '-cms');
const DATA_DIR = path.join(tmpdir(), RUN_TAG + '-data');
const KV = path.join(DATA_DIR, 'kv.json');

const WANT = ['半月谈', 'COSPLAY ZIP', 'xkorean', '秀人集v19'];
const MAX_SOURCES = 4;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (ok, msg, extra = '') => {
  if (ok) { pass++; console.log('  ✅', msg, extra); }
  else { fail++; console.log('  ❌', msg, extra); }
};

// ---------- 离线解析（与 packages/engine-rss/src/sorts.ts 同一套判据，供硬断言对照） ----------
function offlineSorts(sortUrl) {
  const s = String(sortUrl ?? '');
  if (!s.trim()) return [{ name: '', url: '' }]; // 空 ⇒ 回落（url 用 sourceUrl，比较时另行处理）
  const out = [];
  for (const item of s.split(/(?:&&|\r?\n)+/)) {
    const i = item.indexOf('::');
    const url = (i < 0 ? '' : item.slice(i + 2)).trim();
    if (!url) continue;
    out.push({ name: (i < 0 ? item : item.slice(0, i)).trim(), url });
  }
  return out.length ? out : [{ name: '', url: s.trim() }];
}

// ---------- 备料：挑多分类真实源 ----------
/**
   * `#651` 语料只剩 `data/seed/rssSource.json`（单数组；原 `tests/fixtures/sources/rss/` 已删除）。
   * 同时：服务端已改为「源库（SQLite）为唯一存储」⇒ 不再拷单文件进源目录，
   * 而是写一份**选好的 JSON 数组**当种子（`YUEDU_SOURCE_SEED`），让临时实例自己铺底。
   */
  const CORPUS = path.join(REPO, 'data', 'seed', 'rssSource.json');
  const corpus = JSON.parse(readFileSync(CORPUS, 'utf8'));
  const parsed = (Array.isArray(corpus) ? corpus : [corpus])
    .filter((one) => one && typeof one.sourceUrl === 'string' && one.sourceUrl)
    .map((one, i) => ({ f: String(i), o: one }));
const picked = [];
for (const w of WANT) {
  const hit = parsed.find((p) => String(p.o.sourceName ?? '').includes(w) && !/^\s*(@js:|<js>)/i.test(String(p.o.sortUrl ?? '')));
  if (hit) picked.push(hit);
}
// 不够就从「多分类且非 JS」的源里补（保证至少 2 个可离线判分类）
for (const p of parsed) {
  if (picked.length >= MAX_SOURCES) break;
  const s = String(p.o.sortUrl ?? '');
  if (!s.trim() || /^\s*(@js:|<js>)/i.test(s)) continue;
  if (picked.some((x) => x.f === p.f)) continue;
  picked.push(p);
}

mkdirSync(CMS_DIR, { recursive: true });
mkdirSync(DATA_DIR, { recursive: true });
const SEED = path.join(DATA_DIR, 'seed.json');
writeFileSync(SEED, JSON.stringify(picked.map((x) => x.o), null, 1), 'utf8');
console.log(`备料：${picked.length} 个真实 RSS 源 → ${SEED}`);
console.log(`  ${picked.map((p) => p.o.sourceName).join(' · ')}\n`);

// ---------- 起临时实例 ----------
const srv = spawn(
  process.execPath,
  [path.join(REPO, 'apps/desktop/server-bundle.mjs')],
  {
    cwd: REPO,
    env: {
      ...process.env,
      PORT: String(PORT),
      YUEDU_DATA_DIR: DATA_DIR,
      YUEDU_KV_FILE: KV,
      YUEDU_SOURCE_DB: path.join(DATA_DIR, 'yuedu.db'),
      YUEDU_SOURCE_SEED: SEED,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);
let srvLog = '';
srv.stdout.on('data', (d) => { srvLog += String(d); });
srv.stderr.on('data', (d) => { srvLog += String(d); });

async function waitReady() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${APP}/api/engines`);
      if (r.ok) return true;
    } catch { /* 还没起来 */ }
    await sleep(500);
  }
  return false;
}

const post = async (body) => {
  const r = await fetch(`${APP}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, j };
};

try {
  if (!(await waitReady())) throw new Error('临时实例没起来：\n' + srvLog.slice(-1500));
  console.log('临时实例已就绪\n');

  const list = await fetch(`${APP}/api/sources`).then((r) => r.json());
  // ⚠️ 服务端**总会**注册一个内置演示源（index.ts 的 `hub.importSource({kind:'demo'})`）——
  // 它不算「源目录加载出来的源」，断言里必须排除，否则永远是「多 1 个」的假失败。
  const sources = (list.sources ?? []).filter((s) => s.kind !== 'demo');
  check(sources.length === picked.length, `源目录加载 ${picked.length} 个源（不含内置演示源）`, `实际 ${sources.length}`);

  // ---- 图标通路 ----
  for (const p of picked) {
    const want = String(p.o.sourceIcon ?? '').trim();
    const got = sources.find((s) => s.name === p.o.sourceName);
    if (!want) continue;
    check(got?.icon === want, `图标透出：${p.o.sourceName}`, `icon=${JSON.stringify(got?.icon ?? null)}`);
  }

  // ---- home：分类条 = 源规则 ----
  for (const p of picked) {
    const s = sources.find((x) => x.name === p.o.sourceName);
    if (!s) { check(false, `找不到源 ${p.o.sourceName}`); continue; }
    const home = await post({ sourceId: s.id, action: 'home' });
    const opts = home.j?.filters?.[0]?.options ?? [];
    const expect = offlineSorts(p.o.sortUrl).map((x) => x.url);
    const gotUrls = opts.map((o) => String(o.value));
    check(
      JSON.stringify(gotUrls) === JSON.stringify(expect),
      `home 分类 = 源规则（${p.o.sourceName}，${expect.length} 条）`,
      `got=${JSON.stringify(gotUrls.slice(0, 3))}…`,
    );
    check(!opts.some((o) => o.value === 'feed'), `不再注入假「最新」（${p.o.sourceName}）`);

    // ---- category：用选中的分类真的去请求 ----
    if (opts.length) {
      const cat = await post({ sourceId: s.id, action: 'category', page: 1, filters: { explore: String(opts[0].value) } });
      const n = (cat.j?.items ?? []).length;
      const info = cat.ok ? `items=${n}` : `err=${String(cat.j?.error?.code ?? cat.j?.message ?? cat.status).slice(0, 80)}`;
      console.log(`  ℹ️  ${p.o.sourceName} · 分类「${opts[0].name}」→ ${info}（网络依赖，不作判死）`);
    }
  }
} catch (e) {
  check(false, '冒烟异常', String(e?.stack ?? e).slice(0, 600));
} finally {
  try { srv.kill(); } catch { /* ignore */ }
}

console.log(`\n=== #307 冒烟 ${pass}/${pass + fail} 过 ===`);
console.log(`（临时目录：${RUN_TAG}*；实例已停）`);
if (fail) process.exit(1);
