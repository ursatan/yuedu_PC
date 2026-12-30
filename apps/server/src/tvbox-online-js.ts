/**
 * `#1087` **在线 JS 蜘蛛**：导入期下载规则 → 本地缓存 → 注入 `_ruleText`
 *
 * ## 为什么是「导入即下载」而不是「运行时实时拉取」
 * TVBox 的 type 3 站点里，`api` 或 `ext` 常是一个 http(s) 的 `.js`：
 *   · **catvod 形态**：`api = https://x/js/cntv_open.js`（蜘蛛本体）；
 *   · **drpy 形态**：`api = https://x/lib/drpy2.min.js`（引擎），规则在 `ext`（`…/腾讯.js`）。
 * 本仓引擎只认随源保存的 `_ruleText`（`compile()` 里读 `raw._ruleText`）。
 * 三种做法里：
 *   · 运行时每次拉 ⇒ 远程随时换代码，且首屏每次多一次网络往返（不可接受）；
 *   · 只认本地导入 ⇒ 就是现在的痛点（在线源全显示「缺少规则原文」）；
 *   · **导入时下一次、落盘、随源存** ⇒ 只在用户动作时取一次，可审、可重放。选它。
 *
 * ## 边界（与 `docs/rounds/2026-12-14-59-1085-tvbox-online-js-and-bili.md` §4 一致）
 *   · 只收 **http(s)**（`clan://`/`file://` 由本地包链路负责）；
 *   · 单文件 **≤ 2MB**（规则文件实测多在 5–200KB，超过的多半是打错的 HTML/压缩包）；
 *   · 返回 HTML ⇒ 判失败（登录页/风控页，存下来只会得到「规则解析失败」这种二手续错误）；
 *   · **不自动随远端更新**：要更新得手动「刷新规则」（`refreshOnlineJsRule`）。
 *
 * ## 缓存布局
 * `<DATA_DIR>/spiders/<sha256>.js` —— 内容寻址，同一份规则被多个源引用只存一份。
 * 源的 raw 里记 `_ruleUrl` / `_ruleSha256` / `_ruleField` / `_ruleBytes` / `_ruleAt`，
 * 不写绝对路径（导出源文件时不会泄露本机目录）。
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { BROWSER_UA, importUa, looksLikeHtml } from './import-fetch';
// `#R36`：规则文件地址可能带签名参数 ⇒ `onLog` 输出前打码（响应里的 `failed[].url` 不动）
import { maskUrlQuery } from './proxy-failure-log';
import { createHttpClient, type HttpClient } from '@yuedu/core';

/** 单文件上限（字节） */
export const MAX_SPIDER_BYTES = 2 * 1024 * 1024;
/** 单次抓取超时 */
const FETCH_TIMEOUT_MS = 20_000;
/** R39：在线 JS 出口统一走 core `HttpClient`（测试注入 client） */
const onlineJsHttp = createHttpClient();

export interface OnlineJsRuleSource {
  url: string;
  /** 规则正文来自 `ext`（drpy）还是 `api`（catvod） */
  field: 'ext' | 'api';
}

export type FetchSpiderResult = { ok: true; text: string } | { ok: false; error: string };

export interface HydrateDeps {
  /** 缓存目录（建议 `<DATA_DIR>/spiders`） */
  dir: string;
  /** 传输实现；缺省走 `fetch`（TVBox UA → 浏览器 UA 各一次） */
  fetchText?: (url: string) => Promise<FetchSpiderResult>;
  /** 并发上限（默认 4：规则文件都很小，但一次性 2000 站全下载会挤住事件循环） */
  concurrency?: number;
  /** 只处理这些下标（导入页勾选的行；不传 = 全部） */
  onlyIndexes?: ReadonlySet<number>;
  onLog?: (msg: string) => void;
}

export interface HydrateRow {
  name?: string;
  kind: string;
  raw: unknown;
}

export interface HydrateFailure {
  name: string;
  url: string;
  error: string;
}

export interface HydrateResult<T extends HydrateRow> {
  rows: T[];
  /** 成功注入规则的行数 */
  fetched: number;
  /** 因「已是本地规则 / 不是在线 JS」跳过的行数（不算失败） */
  skipped: number;
  failed: HydrateFailure[];
  /** 命中缓存的字节数合计（诊断用） */
  bytes: number;
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function isHttpJs(v: string): boolean {
  return /^https?:\/\//i.test(v) && /\.js(\?|$)/i.test(v);
}

/**
 * 判断一条站点 raw 的「规则正文」该从哪取。
 *
 * 顺序（与导入期包内注入的判据一致：`ext` 优先）：
 *  1. `ext` 是 http(s) `.js` ⇒ 取 `ext`（drpy 形态，规则文件在 ext）；
 *  2. `api` 是 drpy 引擎（`drpy`/`hipy`）且 ext 不是 JS ⇒ **返回 undefined**：
 *     把引擎本体当规则存下来只会得到「规则解析失败」，不如老实报「取不到规则」；
 *  3. `api` 是 http(s) `.js` ⇒ 取 `api`（catvod 形态，蜘蛛本体）。
 *
 * 只认 type 3/4：type 0/1 在导入期已投影成 maccms 源，不经过 JS 运行时。
 */
export function onlineJsRuleSource(raw: unknown): OnlineJsRuleSource | undefined {
  const o = asRecord(raw);
  if (!o) return undefined;
  const type = Number(o['type'] ?? 3);
  if (type !== 3 && type !== 4) return undefined;
  const api = String(o['api'] ?? '').trim();
  const ext = String(o['ext'] ?? '').trim();
  if (isHttpJs(ext)) return { url: ext, field: 'ext' };
  if (/drpy|hipy/i.test(api)) return undefined;
  if (isHttpJs(api)) return { url: api, field: 'api' };
  return undefined;
}

/** 单次抓取（TVBox UA 拿不到就换浏览器 UA 再试一次，与导入配置同一套语义） */
export async function defaultFetchText(
  url: string,
  client: HttpClient = onlineJsHttp,
): Promise<FetchSpiderResult> {
  let firstError = '';
  for (const ua of [importUa(), BROWSER_UA]) {
    try {
      const res = await client.request(url, {
        timeout: FETCH_TIMEOUT_MS,
        headers: { 'User-Agent': ua, Accept: 'application/javascript,text/javascript,text/plain,*/*' },
        responseType: 'arraybuffer',
        // 多读 1 字节，用于把「恰好 2MB」与「超过 2MB」分开（与改前 `buf.length > MAX` 同口径）
        maxBodyBytes: MAX_SPIDER_BYTES + 1,
      });
      const status = res.status;
      if (status < 200 || status >= 300) {
        firstError ||= describeHttpError(status);
        // 401/403 换 UA 有意义，其它 4xx 换 UA 也救不回来（404 就是地址没了）
        if (status === 404 || status === 410) return { ok: false, error: describeHttpError(status) };
        continue;
      }
      const declared = Number(res.headers['content-length'] ?? 0);
      if (declared > MAX_SPIDER_BYTES) {
        return { ok: false, error: `文件 ${Math.round(declared / 1024)}KB，超过 ${MAX_SPIDER_BYTES / 1024 / 1024}MB 上限` };
      }
      const buf = Buffer.from(res.body as ArrayBuffer);
      if (buf.length > MAX_SPIDER_BYTES) {
        return { ok: false, error: `文件 ${Math.round(buf.length / 1024)}KB，超过 ${MAX_SPIDER_BYTES / 1024 / 1024}MB 上限` };
      }
      const text = buf.toString('utf8');
      if (!text.trim()) return { ok: false, error: '文件为空' };
      if (looksLikeHtml(text)) {
        return { ok: false, error: `返回的是网页而不是脚本（可能是登录/风控页，${text.length} 字节）` };
      }
      return { ok: true, text };
    } catch (e) {
      firstError ||= `网络错误：${e instanceof Error ? e.message : String(e)}`;
    }
  }
  return { ok: false, error: firstError || '抓取失败' };
}

function describeHttpError(status: number): string {
  if (status === 401 || status === 403) return `HTTP ${status}（站点拒绝当前 UA/需要登录）`;
  if (status === 404 || status === 410) return `HTTP ${status}（地址已失效）`;
  if (status >= 500) return `HTTP ${status}（站点故障，稍后再试）`;
  return `HTTP ${status}`;
}

/** 进程内按 URL 去重（同一批导入里 drpy 引擎/规则常被多条源引用） */
const fetchMemo = new Map<string, FetchSpiderResult>();
const MEMO_MAX = 60;

function memoFetch(url: string, impl: (url: string) => Promise<FetchSpiderResult>): Promise<FetchSpiderResult> {
  const hit = fetchMemo.get(url);
  if (hit) return Promise.resolve(hit);
  return impl(url).then((r) => {
    if (r.ok) {
      if (fetchMemo.size >= MEMO_MAX) fetchMemo.delete(fetchMemo.keys().next().value as string);
      fetchMemo.set(url, r);
    }
    return r;
  });
}

function sha256Of(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** 落盘到内容寻址缓存；返回文件名（不含目录） */
function cacheSpider(dir: string, sha: string, text: string): string {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${sha}.js`);
  if (!existsSync(file)) writeFileSync(file, text, 'utf8');
  return `${sha}.js`;
}

/**
 * `#1018` **在线规则缓存回收**：`<DATA_DIR>/spiders/` 只增不删，长期会到几百 MB。
 *
 * 判据（两类都只删**没有任何源引用**的 sha —— 引用来自各源 raw 的 `_ruleSha256`）：
 *  1. 未被引用且超过 `keepDays` 天 ⇒ 删（用户换过仓库/刷新过规则后的旧版本）；
 *  2. 仍超 `maxFiles` / `maxBytes` ⇒ 按 mtime 从旧到新继续删未被引用的。
 *
 * 被引用的文件**永不删**（删了该源下次编译就找不到规则）；`_ruleText` 虽已随源入 raw，
 * 但缓存是「重放/审计」的唯一副本，不能当成一次性垃圾。
 */
export interface PruneSpiderCacheOptions {
  /** 未引用文件的保留天数（默认 7） */
  keepDays?: number;
  /** 文件数上限（默认 400） */
  maxFiles?: number;
  /** 总字节上限（默认 64MB） */
  maxBytes?: number;
  onLog?: (msg: string) => void;
}

export interface PruneSpiderCacheResult {
  /** 删掉的文件数 */
  deleted: number;
  /** 释放字节数 */
  freedBytes: number;
  /** 剩余文件数 / 字节数 */
  files: number;
  bytes: number;
}

export function pruneSpiderCache(
  dir: string,
  referenced: ReadonlySet<string>,
  opts: PruneSpiderCacheOptions = {},
): PruneSpiderCacheResult {
  const keepDays = opts.keepDays ?? 7;
  const maxFiles = opts.maxFiles ?? 400;
  const maxBytes = opts.maxBytes ?? 64 * 1024 * 1024;
  const out: PruneSpiderCacheResult = { deleted: 0, freedBytes: 0, files: 0, bytes: 0 };

  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.js'));
  } catch {
    return out; // 目录还没建（从没导入过在线规则）
  }

  const entries: Array<{ name: string; size: number; mtimeMs: number; sha: string }> = [];
  for (const name of names) {
    try {
      const st = statSync(path.join(dir, name));
      if (!st.isFile()) continue;
      entries.push({ name, size: st.size, mtimeMs: st.mtimeMs, sha: name.slice(0, -3) });
    } catch {
      /* 刚被别的进程删掉就算了 */
    }
  }

  const removable = entries
    .filter((e) => !referenced.has(e.sha))
    .sort((a, b) => a.mtimeMs - b.mtimeMs);
  const cutoff = Date.now() - keepDays * 24 * 3600_000;
  const drop = new Set<string>(removable.filter((e) => e.mtimeMs < cutoff).map((e) => e.name));

  let files = entries.length - drop.size;
  let bytes = entries.reduce((n, e) => (drop.has(e.name) ? n : n + e.size), 0);
  for (const e of removable) {
    if (files <= maxFiles && bytes <= maxBytes) break;
    if (drop.has(e.name)) continue;
    drop.add(e.name);
    files -= 1;
    bytes -= e.size;
  }

  for (const name of drop) {
    try {
      const size = statSync(path.join(dir, name)).size;
      rmSync(path.join(dir, name));
      out.deleted += 1;
      out.freedBytes += size;
    } catch {
      /* 删不掉（被占用/权限）不影响本次调用，下次再收 */
    }
  }
  out.files = files;
  out.bytes = bytes;
  if (out.deleted) {
    opts.onLog?.(
      `[spider] 缓存回收：删 ${out.deleted} 个（释放 ${Math.round(out.freedBytes / 1024)}KB），`
      + `剩余 ${out.files} 个 / ${Math.round(out.bytes / 1024)}KB（被引用 ${entries.length - removable.length} 个保留）`,
    );
  }
  return out;
}

/** 把规则正文与来源元数据写进 raw（不改入参） */
export function withRuleText(
  raw: unknown,
  rule: { url: string; field: 'ext' | 'api'; text: string },
): Record<string, unknown> {
  const o = { ...(asRecord(raw) ?? {}) };
  const sha = sha256Of(rule.text);
  o['_ruleText'] = rule.text;
  o['_ruleUrl'] = rule.url;
  o['_ruleField'] = rule.field;
  o['_ruleSha256'] = sha;
  o['_ruleBytes'] = Buffer.byteLength(rule.text, 'utf8');
  o['_ruleAt'] = Date.now();
  return o;
}

/** 简易并发池（保持结果顺序） */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i] as T);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * 批量注水：把导入行里「在线 JS 蜘蛛」的规则下载下来。
 *
 * **永不抛错**：某条下载失败只是那条源没有 `_ruleText`（引擎会给明确提示），
 * 其余源照常导入 —— 一条死链不该让整批 2000 站导入失败。
 */
export async function hydrateOnlineJsRows<T extends HydrateRow>(
  rows: T[],
  deps: HydrateDeps,
): Promise<HydrateResult<T>> {
  const fetchImpl = deps.fetchText ?? defaultFetchText;
  const out: T[] = new Array(rows.length);
  let skipped = 0;
  let bytes = 0;
  const pending: Array<{ index: number; name: string; source: OnlineJsRuleSource }> = [];

  rows.forEach((row, index) => {
    out[index] = row;
    if (deps.onlyIndexes && !deps.onlyIndexes.has(index)) return;
    if (row.kind !== 'tvbox') return;
    const raw = asRecord(row.raw);
    if (!raw) return;
    const existing = typeof raw['_ruleText'] === 'string' ? raw['_ruleText'] : '';
    if (existing.trim()) {
      skipped += 1; // 本地包/资产导入时已注入，不重复下载
      return;
    }
    const source = onlineJsRuleSource(raw);
    if (!source) return;
    pending.push({ index, name: String(row.name ?? raw['name'] ?? row.kind), source });
  });

  const failed: HydrateFailure[] = [];
  let fetched = 0;
  await mapLimit(pending, deps.concurrency ?? 4, async (item) => {
    const got = await memoFetch(item.source.url, fetchImpl);
    if (!got.ok) {
      failed.push({ name: item.name, url: item.source.url, error: got.error });
      deps.onLog?.(`[spider] 下载失败 ${item.name}（${maskUrlQuery(item.source.url).slice(0, 120)}）：${got.error}`);
      return;
    }
    const raw = out[item.index]?.raw;
    const nextRaw = withRuleText(raw, { ...item.source, text: got.text });
    cacheSpider(deps.dir, String(nextRaw['_ruleSha256']), got.text);
    out[item.index] = { ...out[item.index], raw: nextRaw } as T;
    fetched += 1;
    bytes += Buffer.byteLength(got.text, 'utf8');
  });

  return { rows: out, fetched, skipped, failed, bytes };
}

/**
 * 单源刷新（源管理「刷新规则」）。
 *
 * 重新按**当前** `api`/`ext` 定位规则地址并下载：用户可能刚把源改到新域名，
 * 所以不盲目复用旧的 `_ruleUrl`。`changed` 用于提示「远端规则已更新」。
 */
export async function refreshOnlineJsRule(
  raw: unknown,
  deps: Omit<HydrateDeps, 'concurrency'>,
): Promise<{ ok: true; raw: Record<string, unknown>; url: string; changed: boolean; bytes: number } | { ok: false; error: string }> {
  const source = onlineJsRuleSource(raw);
  if (!source) {
    return { ok: false, error: '该源不是在线的 JS 蜘蛛（api/ext 里没有 http(s) 的 .js 地址）' };
  }
  const fetchImpl = deps.fetchText ?? defaultFetchText;
  const got = await fetchImpl(source.url);
  if (!got.ok) return { ok: false, error: got.error };
  const before = asRecord(raw)?.['_ruleSha256'];
  const next = withRuleText(raw, { ...source, text: got.text });
  cacheSpider(deps.dir, String(next['_ruleSha256']), got.text);
  return {
    ok: true,
    raw: next,
    url: source.url,
    changed: typeof before === 'string' ? before !== next['_ruleSha256'] : true,
    bytes: Buffer.byteLength(got.text, 'utf8'),
  };
}

/** 测试用：清空进程内 URL 记忆（避免用例之间互相污染） */
export function __clearFetchMemo(): void {
  fetchMemo.clear();
}
