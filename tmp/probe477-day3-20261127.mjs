/**
 * `#477` 新轮第 3 天样本（2026-11-27）：正文阅读路径病态负载。
 *
 * 做法照旧轮 W1（`rounds/2026-11-07-08` §9）但**减到 3 轮**（本轮时间窗只剩今晚，如实标注轮数）：
 *   每轮 = 七猫详情（全量目录）+ 8 章顺序正文 + 4 章并发正文 + 40 次封面代理
 * 观测量 = **本实例自己那份** `stall-report.log` 里的 `[stall] stall` 行（不掺 3000 的日志）。
 *
 * 实例隔离：独立端口 3417 + `data/` 副本（不动 3000，也不污染 3000 的观察窗）。
 */
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 3417;
const BASE = `http://127.0.0.1:${PORT}`;
const SRC = process.env.SRC ?? 'https___api-bc.wtzw.com_____API';
const ROUNDS = Number(process.env.ROUNDS ?? 6);
const dataDir = mkdtempSync(join(tmpdir(), 'yuedu477d3-'));
/**
 * ⚠️ 只拷**必需的小文件**：`data/` 是 713MB（browser-profiles 602MB + cache 63MB），
 * 整目录 cpSync 会卡几分钟；更关键的是**不能带 `stall-report.log`** —— 那是历史 809 条，
 * 一并复制会让「本实例累计 stall」变成历史账（第一版就这么把 823 条算进来了）。
 * 不拷 `cache/`：本轮要的是**冷缓存**下的真实路径耗时。
 */
const NEED = ['yuedu.db', 'kv.json', 'cookies.json'];
for (const f of NEED) {
  const src = join('F:/yuedu_PC/data', f);
  if (existsSync(src)) cpSync(src, join(dataDir, f));
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** 观察起点（ISO，UTC）：stall 统计只认这之后的条目（日志里可能带历史） */
let runStartIso = new Date().toISOString().replace(/\.\d+Z$/, '');
const now = () => new Date().toLocaleTimeString('zh-CN', { hour12: false });

const proc = spawn(process.execPath, ['apps/desktop/server-bundle.mjs'], {
  cwd: 'F:/yuedu_PC',
  env: {
    ...process.env,
    PORT: String(PORT),
    YUEDU_DATA_DIR: dataDir,
    YUEDU_SERVER_DIR: 'F:/yuedu_PC/apps/desktop',
    YUEDU_COOKIES_FILE: 'F:/yuedu_PC/data/cookies.json',
    YUEDU_DOCTOR_PATROL: '0',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
proc.stdout.on('data', (d) => (log += String(d)));
proc.stderr.on('data', (d) => (log += String(d)));
const STOP = new Set();
const stopAll = () => {
  try {
    proc.kill();
  } catch {
    /* ignore */
  }
};
process.on('SIGINT', () => {
  stopAll();
  process.exit(130);
});

const post = async (path, body) => {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180_000),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
};

async function ready() {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`${BASE}/api/engines`, { signal: AbortSignal.timeout(800) });
      if (r.ok) return true;
    } catch {
      /* not yet */
    }
    await wait(500);
  }
  return false;
}

/** 本实例的 stall 统计（只看 stall/recover，slow 不计） */
function stallStats() {
  const f = join(dataDir, 'stall-report.log');
  if (!existsSync(f)) return { stalls: [], recovers: [] };
  const stalls = [];
  const recovers = [];
  const since = runStartIso;
  for (const line of readFileSync(f, 'utf-8').split(/\r?\n/)) {
    const m = /^\[([^\]]+)\]\s+\[stall\]\s+(stall|recover)\b(.*)$/.exec(line);
    if (!m) continue;
    const ms = /ms=(\d+)/.exec(m[3]);
    const inflight = /inflight=(.*?)\s+blocks=/.exec(m[3]);
    if (since && m[1] < since) continue;
    const rec = { ts: m[1], ms: ms ? Number(ms[1]) : null, inflight: inflight ? inflight[1].slice(0, 120) : '' };
    (m[2] === 'stall' ? stalls : recovers).push(rec);
  }
  return { stalls, recovers };
}

try {
  const t0Spawn = Date.now();
  if (!(await ready())) throw new Error('实例未就绪');
  console.log(`${now()} 实例就绪（${Math.round((Date.now() - t0Spawn) / 1000)}s）· 端口 ${PORT} · data=${dataDir}`);

  // —— 冷启动预热窗：首个 /api/run 成功返回为止，单列 ——
  const tWarm = Date.now();
  const sr = await post('/api/run', { sourceId: SRC, action: 'search', keyword: '剑来' });
  const item = sr.json?.items?.[0];
  if (!item) throw new Error(`搜索无结果：${JSON.stringify(sr.json)?.slice(0, 200)}`);
  const firstDetail = await post('/api/run', { sourceId: SRC, action: 'detail', id: JSON.stringify(item.payload) });
  const warmMs = Date.now() - tWarm;
  console.log(`${now()} 预热窗结束（首个 run→detail 返回 ${warmMs}ms）· 目录 ${firstDetail.json?.chapters?.length ?? 0} 章`);

  const rounds = [];
  for (let i = 1; i <= ROUNDS; i++) {
    const t = Date.now();
    const before = stallStats();
    // ① 详情（全量目录）
    const d = await post('/api/run', { sourceId: SRC, action: 'detail', id: JSON.stringify(item.payload) });
    const chapters = d.json?.chapters ?? [];
    const tocMs = Date.now() - t;
    // ② 8 章顺序正文
    const seq = [];
    for (const ch of chapters.slice(0, 8)) {
      const c = await post('/api/run', { sourceId: SRC, action: 'content', id: JSON.stringify(ch.payload) });
      seq.push((c.json?.paragraphs ?? []).length);
    }
    // ③ 4 章并发正文
    const conc = await Promise.all(
      chapters.slice(8, 12).map((ch) =>
        post('/api/run', { sourceId: SRC, action: 'content', id: JSON.stringify(ch.payload) }).then(
          (r) => (r.json?.paragraphs ?? []).length,
        ),
      ),
    );
    // ④ 40 次封面代理
    const covers = [];
    /**
     * 七猫的章节 payload 里**没有封面**（第一版就按章节取 ⇒ 0/0，白跑）。
     * 用搜索结果里各书的 `coverUrl` 轮流打 40 次，等价 W1 的「40 封面洪峰」。
     */
    const coverPool = (sr.json?.items ?? []).map((x) => x.cover).filter(Boolean);
    if (item.coverUrl) coverPool.unshift(item.coverUrl);
    for (let ci = 0; ci < 40; ci++) {
      const url = coverPool[ci % Math.max(1, coverPool.length)];
      if (!url) break;
      covers.push(
        fetch(`${BASE}/api/proxy?cover=1&u=${encodeURIComponent(url)}&sid=${encodeURIComponent(SRC)}`, {
          signal: AbortSignal.timeout(20_000),
        })
          .then((r) => r.status)
          .catch(() => 0),
      );
    }
    const coverCodes = await Promise.all(covers);
    const after = stallStats();
    rounds.push({
      round: i,
      tocMs,
      chapters: chapters.length,
      seqManifest: seq.join('/'),
      seqOk: seq.filter((n) => n > 0).length,
      concOk: conc.filter((n) => n > 0).length,
      coverSent: coverCodes.length,
      coverOk: coverCodes.filter((c) => c === 200).length,
      ms: Date.now() - t,
      stallDelta: after.stalls.length - before.stalls.length,
    });
    console.log(`${now()} r${i}: toc ${tocMs}ms / ${chapters.length} 章 · 顺序 ${seq.filter((n) => n > 0).length}/8（${seq.join('/')}）· 并发 ${conc.filter((n) => n > 0).length}/4 · 封面 ${coverCodes.filter((c) => c === 200).length}/${coverCodes.length} · 轮 ${(Date.now() - t) / 1000}s · 本轮新 stall ${rounds.at(-1).stallDelta}`);
    await wait(3000);
  }

  const s = stallStats();
  const total = s.stalls.reduce((n, x) => n + (x.ms ?? 0), 0);
  console.log(`\n=== 本实例累计 stall=${s.stalls.length} / recover=${s.recovers.length} · 合计 ${total}ms ===`);
  for (const x of s.stalls) console.log(`  ${x.ts} ms=${x.ms} inflight=${x.inflight}`);
  console.log(`\nROUNDS=${JSON.stringify(rounds)}`);
  console.log(`WARM=${warmMs}ms`);
  console.log(`DATA=${dataDir}`);
} catch (e) {
  console.error('探针异常：', e?.message ?? e);
  console.error(log.slice(-1500));
} finally {
  stopAll();
  await wait(400);
  process.exit(0);
}
