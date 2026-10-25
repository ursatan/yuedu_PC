/**
 * `#617` 真书源**命中率对照**探针（真网络，离线不可替代）。
 *
 * 目的：`#617` 的验收判据是「书源开启 `bookUrlPattern` 时按精确匹配走；**命中率有对照数据**」。
 * 本探针把 482 源语料里带 `bookUrlPattern` 的源逐个**真跑一次搜索**，记录：
 *   · 编译是否通过 / 有没有 searchUrl（可跑性）
 *   · **搜索响应的实际 URL**（引擎留痕 `YUEDU_DEBUG_BOOKURLPATTERN=1`）
 *   · 该 URL 是否命中 pattern（引擎同一份判定：`^(?:pattern)$` 整串匹配）
 *   · 命中后出了几条（1 = 直出成功；0 = 命中但解不出书名）
 *   · 未命中时原列表规则出几条（说明两边互补、没互相吞掉）
 *
 * 运行：
 *   npx tsx tmp/probe-617-hitrate.mts                 # 全量（带并发）
 *   npx tsx tmp/probe-617-hitrate.mts --limit 10      # 冒烟
 *   npx tsx tmp/probe-617-hitrate.mts --only 飞卢      # 单个源（单发复核用，符合 #491 纪律）
 *
 * ⚠️ 度量口径的坑（第一版本踩过）：**不能用「首个请求的响应 URL」代替搜索响应 URL** ——
 *    源脚本常先取登录页/首页（实测 `⚡📂清风小说网` 首个请求是 `/login.html`），
 *    会让命中率系统性偏低。必须用引擎内部的 `[bup]` 留痕。
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createHttpClient, createVariableStore, createTraceSink } from '../packages/core/src/index';

const DIR = 'data/sources/book-482';
const CONC = Number(process.env['CONC'] ?? 6);
const TIMEOUT_MS = Number(process.env['TIMEOUT_MS'] ?? 20000);
const args = process.argv.slice(2);
const argOf = (k: string): string | undefined => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const LIMIT = argOf('limit') ? Number(argOf('limit')) : Infinity;
const ONLY = argOf('only');

/** 从源名里剥掉装饰 emoji，作为关键词兜底（多数源 checkKeyWord 已足够） */
function cleanName(s: string): string {
  return String(s ?? '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '');
}

type Row = {
  file: string;
  name: string;
  type: number;
  pat: string;
  state: 'hit' | 'miss' | 'invalid' | 'none' | 'nolog';
  respUrl: string;
  items: number;
  first: string;
  note: string;
};

const engine = new LegadoEngine();
const baseHttp = createHttpClient();

/** 引擎留痕捕获：`[bup] <sourceId> <state> pattern=… resp=<实际响应 URL>` */
process.env['YUEDU_DEBUG_BOOKURLPATTERN'] = '1';
const bup: string[] = [];
const origLog = console.log;
console.log = (...a: unknown[]): void => {
  const s = a.map(String).join(' ');
  if (s.startsWith('[bup] ')) bup.push(s);
  else origLog(...a);
};

async function runOne(file: string): Promise<Row | undefined> {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(readFileSync(path.join(DIR, file), 'utf8')) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const pat = raw['bookUrlPattern'] ?? raw['ruleBookUrlPattern'];
  if (typeof pat !== 'string' || !pat.trim() || pat.trim() === 'NONE') return undefined;

  const name = String(raw['bookSourceName'] ?? file);
  const type = Number(raw['bookSourceType'] ?? 0);
  const row: Row = { file, name, type, pat: pat.trim(), state: 'none', respUrl: '', items: 0, first: '', note: '' };

  const out = compileBookSource(raw);
  if (!out.ok || !out.rule) {
    row.note = 'compile-fail';
    return row;
  }
  const rule = out.rule;
  const searchUrl = String((rule as Record<string, unknown>)['searchUrl'] ?? '');
  if (!searchUrl.trim()) {
    row.note = '无 searchUrl';
    return row;
  }

  const kw = String(raw['checkKeyWord'] ?? '').trim() || cleanName(name).slice(0, 6) || '诡秘之主';

  const store = new Map<string, string>();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  const ctx = {
    reqId: 'p617',
    sourceId: file,
    signal: ac.signal,
    http: baseHttp,
    sandbox: {
      async eval() {
        return undefined;
      },
    },
    trace: createTraceSink(),
    variables: createVariableStore(),
    storage: {
      get: async (k: string) => store.get(k) ?? null,
      set: async (k: string, v: string) => void store.set(k, v),
      delete: async (k: string) => void store.delete(k),
    },
    toastSink: [],
  } as unknown;

  try {
    const r = await engine.search(rule, { action: 'search', keyword: kw, page: 1 } as never, ctx as never);
    row.items = r.items.length;
    row.first = String(r.items[0]?.title ?? '');
    row.note = `kw=${kw}`;
  } catch (e) {
    row.note = `ERR ${(e as { code?: string; message?: string }).code ?? ''} ${String((e as Error).message ?? e).slice(0, 50)}`;
  } finally {
    clearTimeout(timer);
  }

  // 取本次的 pattern 判定 + 实际响应 URL（只认自己的 sourceId 行）
  const line = bup.filter((l) => l.startsWith(`[bup] ${file} `)).pop();
  const m = line ? /^\[bup\] \S+ (\S+) pattern=\S* resp=(.*)$/.exec(line) : null;
  if (m) {
    row.state = (m[1] as Row['state']) ?? 'none';
    row.respUrl = m[2] ?? '';
  } else if (!row.note.startsWith('ERR')) {
    // 走到 search 分支但没留痕 = 未进入搜索响应判定（理论上不该发生）
    row.state = 'nolog';
  }
  return row;
}

async function main() {
  let files = readdirSync(DIR).filter((f) => f.endsWith('.json'));
  if (ONLY) files = files.filter((f) => f.includes(ONLY) || f.includes(encodeURIComponent(ONLY)));

  const rows: Row[] = [];
  let i = 0;
  const workers = Array.from({ length: Math.max(1, CONC) }, async () => {
    while (i < files.length && rows.length < LIMIT) {
      const f = files[i++]!;
      const r = await runOne(f);
      if (r) {
        rows.push(r);
        const mark =
          r.state === 'hit' ? 'HIT ' : r.state === 'miss' ? 'miss' : r.state === 'invalid' ? 'BAD ' : r.state === 'nolog' ? '??? ' : '--  ';
        origLog(`${mark} ${String(r.items).padStart(3)}  ${r.name.slice(0, 16).padEnd(16)} ${r.note}  ${r.respUrl.slice(0, 70)}`);
      }
    }
  });
  await Promise.all(workers);

  console.log = origLog;
  const withPat = rows.length;
  const compiled = rows.filter((r) => r.note !== 'compile-fail' && r.note !== '无 searchUrl').length;
  const ran = rows.filter((r) => !r.note.startsWith('ERR')).length;
  const hit = rows.filter((r) => r.state === 'hit');
  const hitOk = hit.filter((r) => r.items > 0).length;
  const invalid = rows.filter((r) => r.state === 'invalid');
  const missListed = rows.filter((r) => r.state === 'miss' && r.items > 0).length;

  const lines: string[] = [];
  lines.push(`#617 命中率对照（${new Date().toISOString()}）`);
  lines.push(`带 bookUrlPattern 的源：${withPat}`);
  lines.push(`可编译且带 searchUrl：${compiled}`);
  lines.push(`真跑未抛错：${ran}`);
  lines.push(`响应 URL **命中** pattern：${hit.length}（出 1 本=${hitOk}，命中但 0 条=${hit.length - hitOk}）`);
  lines.push(`未命中且原列表规则出结果：${missListed}`);
  lines.push(`pattern 非法：${invalid.length}${invalid.length ? ' → ' + invalid.map((r) => r.name).join(' / ') : ''}`);
  lines.push(`无留痕（判定未执行）：${rows.filter((r) => r.state === 'nolog').length}`);
  if (compiled) lines.push(`命中率（命中/可编译）= ${((hit.length / compiled) * 100).toFixed(1)}%`);
  lines.push('');
  lines.push('## 命中清单');
  for (const r of hit) lines.push(`- ${r.name} | items=${r.items} | ${r.first} | ${r.respUrl.slice(0, 90)}`);

  const text = lines.join('\n');
  origLog('\n' + text);
  mkdirSync('tmp', { recursive: true });
  writeFileSync('tmp/probe-617-hitrate.txt', text + '\n');
  writeFileSync('tmp/probe-617-hitrate.json', JSON.stringify(rows, null, 1));
}

await main();
