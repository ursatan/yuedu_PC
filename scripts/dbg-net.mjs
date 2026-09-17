/**
 * 网络失败归因：把 `NETWORK@request: fetch failed` 落到**具体原因**
 * （DNS / TLS / 连接被拒 / 超时 / 代理），避免继续停在「站点侧不可控」。
 *
 * 用法：
 *   node scripts/dbg-net.mjs --class fetchfailed        从最新基线里取该类源
 *   node scripts/dbg-net.mjs --class timeout            取超时类源
 *   node scripts/dbg-net.mjs <host或URL> [...]           直接测指定主机
 *   CONC=4 node scripts/dbg-net.mjs --class fetchfailed  并发
 *
 * 判定口径：走**与引擎同一条传输**（undici fetch，不使用 HTTP_PROXY），
 * 另附 `dns.lookup` 结果；原因取 `error.cause.code`。
 */
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { lookup } from 'node:dns/promises';

const args = process.argv.slice(2);
const classArg = (() => {
  const i = args.indexOf('--class');
  return i >= 0 ? args[i + 1] : null;
})();
const limit = Number(process.env.LIMIT ?? 15);
const CONC = Number(process.env.CONC ?? 3);

/* ── 取目标 host 列表 ─────────────────────────────────────────────── */
/** 源 id → bookSourceUrl（文件语料 + 导入 overlay） */
function rawById() {
  const m = new Map();
  const dir = 'data/sources/book-482';
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const j = JSON.parse(readFileSync(join(dir, f), 'utf8'));
        const url = String(j?.bookSourceUrl ?? '');
        if (url) m.set(f.replace(/\.json$/, ''), { name: j?.bookSourceName ?? f, url });
      } catch {
        /* 坏文件跳过 */
      }
    }
  }
  try {
    const ov = JSON.parse(readFileSync('data/imported-sources.json', 'utf8'));
    for (const s of ov.sources ?? []) {
      const url = String(s?.raw?.bookSourceUrl ?? '');
      if (s?.id && url) m.set(s.id, { url, name: s.name ?? s.id });
    }
  } catch {
    /* 无 overlay */
  }
  return m;
}

function targetsFromBaseline(cls) {
  const explicit = args.includes('--baseline') ? args[args.indexOf('--baseline') + 1] : null;
  let file = explicit;
  if (!file) {
    const dir = 'data/baseline';
    // ⚠️ 按**修改时间**取最新，不能按文件名字典序（`smoke.json` 会排在 `2026-…json` 之后）
    const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
    if (!files.length) throw new Error('data/baseline 下没有基线文件');
    const newest = files
      .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t)[0];
    file = join(dir, newest.f);
  }
  const b = JSON.parse(readFileSync(file, 'utf8'));
  console.log(`基线：${file}（${b.total} 源 / tag=${b.date}）`);
  const re = cls === 'timeout' ? /TIMEOUT/ : /fetch failed/;
  const byId = rawById();
  return b.sources
    .filter((s) => ['search', 'detail', 'toc', 'content'].some((k) => re.test(s[k]?.err ?? '')))
    .map((s) => ({ name: s.name, url: byId.get(s.id)?.url ?? '' }))
    .filter((x) => x.url)
    .slice(0, limit);
}

const list = classArg ? targetsFromBaseline(classArg) : args.filter((a) => !a.startsWith('--')).map((u) => ({ name: u, url: u }));

/* ── 逐个探测 ─────────────────────────────────────────────────────── */
async function probe(name, url) {
  let host;
  try {
    host = new URL(/^https?:/.test(url) ? url : `https://${url}`).host;
  } catch {
    return `  ${name} | 无法解析 URL：${url.slice(0, 60)}`;
  }
  let dns = 'ok';
  try {
    const r = await lookup(host);
    dns = r.address;
  } catch (e) {
    dns = `DNS失败:${e.code ?? e.message}`;
  }
  let net = 'ok';
  const t0 = Date.now();
  try {
    const res = await fetch(`https://${host}/`, { method: 'GET', signal: AbortSignal.timeout(12_000) });
    net = `HTTP ${res.status}`;
  } catch (e) {
    const cause = e.cause ?? {};
    net = `${e.name}:${cause.code ?? cause.message ?? e.message}`;
  }
  const ms = Date.now() - t0;
  return `  ${name.slice(0, 26).padEnd(28)} dns=${String(dns).padEnd(18)} net=${net.padEnd(34)} ${ms}ms`;
}

console.log(`共 ${list.length} 个目标（transport=undici/direct，与引擎一致）\n`);
const queue = [...list];
await Promise.all(
  Array.from({ length: CONC }, async () => {
    while (queue.length) {
      const t = queue.shift();
      if (!t) break;
      console.log(await probe(t.name, t.url));
    }
  }),
);
