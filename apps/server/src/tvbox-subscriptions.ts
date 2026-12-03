/**
 * `#918`/`#937` TVBox 订阅链接地址簿（源管理 →「导入源」→ TVBox 站点源）。
 *
 * 与 `source-subscriptions.ts`（B21 Legado 远程订阅）**分文件存**：
 *  - 这里允许 `clan://` / `file://` 本地包地址，B21 那边只收 http(s)；
 *  - 混存会让「编辑一条本地地址」被 B21 的表单校验拒绝，所以独立成 `tvbox-subscriptions.json`。
 *
 * ## `#937` 仓库结构口径（按结构判定，不靠文件名/线路数量猜）
 *
 *  · **多仓**：顶层 `storeHouse: [{sourceName, sourceUrl}]` —— 每个条目是一个**仓库**；
 *    `lib/ksck.json` 就是这种（3 个仓库，其中 1 个本地仓 + 2 个在线仓）。
 *  · **单仓**：顶层 `urls: [{url, name}]` —— 每个条目是该仓的一条**线路**；
 *    `本地仓库.json`、`dc.txt`、`tvboxqq/index.txt` 都是这种。
 *  · **单线路**：直接是 `sites` / `lives` / `spider` 的配置 —— 一个仓只有一条线路。
 *
 * 列表只存「单仓」：多仓导入时按 `storeHouse` 拆成多个单仓，单仓 / 单线路原样入列表。
 * 站源在**启用某个单仓时**才按线路展开入库（不在这里做）。
 */
import fs from 'node:fs';
import path from 'node:path';

import { parseLocalUrl, resolveLocalPath, unwrapConfigShell } from '@yuedu/engine-tvbox';

export interface TvboxSubscription {
  id: string;
  name: string;
  url: string;
  /** 旧版多仓展开留下的父清单地址（仅供兼容读取，新数据不再写入） */
  parentUrl?: string;
  createdAt: number;
  updatedAt: number;
}

export interface TvboxSubCandidate {
  name: string;
  url: string;
}

/** 仓库结构：多仓 / 单仓（urls 多线路）/ 单线路（直接 sites）/ 无法识别 */
export type TvboxRepoShape = 'multi' | 'single' | 'line' | 'unknown';

export interface TvboxRepoChild {
  name: string;
  url: string;
}

export type ResolveTvboxSubsResult =
  | { ok: true; kind: 'single' | 'multi'; entries: TvboxSubCandidate[]; warnings: string[] }
  | { ok: false; error: string };

export interface ResolveTvboxSubsDeps {
  /** 本地包根目录（默认 `<DATA_DIR>/TVBox`） */
  root: string;
  /** HTTP 抓取；server 侧复用导入链路的 TVBox UA 逻辑 */
  fetchText: (url: string) => Promise<{ ok: true; text: string } | { ok: false; error: string }>;
}

export type TvboxReadResult =
  | { ok: true; text: string; abs?: string }
  | { ok: false; error: string };

export interface TvboxSubsStore {
  file: string;
  list(): TvboxSubscription[];
  replace(input: unknown): TvboxSubscription[];
  /**
   * 直接导入单仓（多仓已在 `resolveTvboxSubscription` 里拆好）。
   * 地址已存在 ⇒ **整批拒绝**并抛错；不存在 ⇒ 全部追加。
   */
  add(candidates: TvboxSubCandidate[]): { items: TvboxSubscription[]; added: number };
}

const MAX_SUBS = 500;
const MAX_FILE_BYTES = 60 * 1024 * 1024;

/** 地址白名单：远程 http(s) + 本地包 clan:// / file:// */
export function isTvboxAddress(url: string): boolean {
  const s = String(url ?? '').trim();
  return /^https?:\/\//i.test(s) || /^(clan|file):\/\//i.test(s);
}

/** 默认名：URL 末段（去扩展名），本地地址取最后一段路径 */
export function autoTvboxSubName(url: string): string {
  const s = String(url ?? '').trim();
  try {
    if (/^https?:\/\//i.test(s)) {
      const u = new URL(s);
      const last = u.pathname.split('/').filter(Boolean).pop() || '';
      const base = last.replace(/\.(json|txt|html?)$/i, '');
      return (base || u.hostname).slice(0, 60) || '未命名订阅';
    }
  } catch {
    /* 落到下面按路径取 */
  }
  const m = /^(?:clan|file):\/\/(.*)$/i.exec(s);
  const rel = (m?.[1] ?? s).replace(/^localhost\/?/i, '').replace(/^\/+/, '');
  const last = rel.split('/').filter(Boolean).pop() || '';
  return last.replace(/\.(json|txt|html?)$/i, '').slice(0, 60) || '未命名订阅';
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

/**
 * 按顶层结构判定仓库形态。
 *
 * 优先级：`storeHouse` > `urls` > 直接配置。两者都有的配置很少见，但
 * `storeHouse` 是「仓的仓」，必须先拆，否则会把多仓误当成一个单仓。
 */
export function detectTvboxRepoShape(raw: unknown): TvboxRepoShape {
  const o = asRecord(raw);
  if (!o) return 'unknown';
  if (Array.isArray(o['storeHouse'])) return 'multi';
  if (Array.isArray(o['urls'])) return 'single';
  if (Array.isArray(o['sites']) || Array.isArray(o['lives']) || o['spider'] !== undefined) return 'line';
  return 'unknown';
}

/** 多仓清单（`storeHouse`）：兼容 `sourceName/sourceUrl` 与 `name/url` 两种写法 */
export function listStoreHouseEntries(raw: unknown): TvboxRepoChild[] {
  const o = asRecord(raw);
  const arr = o && Array.isArray(o['storeHouse']) ? o['storeHouse'] : [];
  const out: TvboxRepoChild[] = [];
  for (const item of arr) {
    if (typeof item === 'string') {
      const url = item.trim();
      if (url) out.push({ name: url, url });
      continue;
    }
    const e = asRecord(item);
    if (!e) continue;
    const url = String(e['sourceUrl'] ?? e['url'] ?? '').trim();
    if (!url) continue;
    out.push({ name: String(e['sourceName'] ?? e['name'] ?? '').trim() || url, url });
  }
  return out;
}

/** 单仓里的线路清单（`urls`） */
export function listUrlLines(raw: unknown): TvboxRepoChild[] {
  const o = asRecord(raw);
  const arr = o && Array.isArray(o['urls']) ? o['urls'] : [];
  const out: TvboxRepoChild[] = [];
  for (const item of arr) {
    if (typeof item === 'string') {
      const url = item.trim();
      if (url) out.push({ name: url, url });
      continue;
    }
    const e = asRecord(item);
    if (!e) continue;
    const url = String(e['url'] ?? '').trim();
    if (!url) continue;
    out.push({ name: String(e['name'] ?? '').trim() || url, url });
  }
  return out;
}

function writeAtomic(file: string, data: string): void {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, data, 'utf8');
  fs.renameSync(tmp, file);
}

/** 宽松读取：坏条目/重复地址跳过，不因一条坏数据让入口打不开 */
function readLenient(file: string): TvboxSubscription[] {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: TvboxSubscription[] = [];
  for (const item of raw) {
    const v = coerce(item, out.length);
    if (!v || seen.has(v.url)) continue;
    seen.add(v.url);
    out.push(v);
    if (out.length >= MAX_SUBS) break;
  }
  return out;
}

function coerce(raw: unknown, index: number): TvboxSubscription | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Partial<TvboxSubscription>;
  const url = typeof r.url === 'string' ? r.url.trim() : '';
  if (!isTvboxAddress(url)) return undefined;
  const now = Date.now();
  return {
    id: (typeof r.id === 'string' && r.id.trim()) || `tvbox-sub-${now.toString(36)}-${index + 1}`,
    name: (typeof r.name === 'string' ? r.name.trim() : '').slice(0, 80) || autoTvboxSubName(url),
    url,
    ...(typeof r.parentUrl === 'string' && r.parentUrl.trim()
      ? { parentUrl: r.parentUrl.trim().slice(0, 500) }
      : {}),
    createdAt: typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? r.createdAt : now,
    updatedAt: typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : 0,
  };
}

/** 严格校验（PUT 整体替换用）：任何一条非法/重复 ⇒ 整批拒绝，避免静默丢条目 */
function normalize(input: unknown): TvboxSubscription[] {
  if (!Array.isArray(input)) throw new Error('订阅列表必须是数组');
  if (input.length > MAX_SUBS) throw new Error(`最多 ${MAX_SUBS} 条订阅`);
  const seen = new Set<string>();
  const out: TvboxSubscription[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('订阅条目格式错误');
    const r = raw as Partial<TvboxSubscription>;
    const url = typeof r.url === 'string' ? r.url.trim() : '';
    if (!isTvboxAddress(url)) throw new Error(`订阅地址必须是 http(s) / clan:// / file://：${url || '(空)'}`);
    if (seen.has(url)) throw new Error(`订阅地址重复：${url}`);
    seen.add(url);
    out.push(coerce(raw, out.length) as TvboxSubscription);
  }
  return out;
}

export function createTvboxSubsStore(dir: string): TvboxSubsStore {
  const file = path.join(dir, 'tvbox-subscriptions.json');

  return {
    file,

    list() {
      return readLenient(file);
    },

    replace(input: unknown) {
      const items = normalize(input);
      fs.mkdirSync(dir, { recursive: true });
      writeAtomic(file, JSON.stringify(items, null, 2) + '\n');
      return items;
    },

    add(candidates: TvboxSubCandidate[]) {
      const items = readLenient(file);
      const seen = new Set(items.map((s) => s.url));
      const now = Date.now();
      const fresh: TvboxSubscription[] = [];
      for (const c of candidates) {
        const url = String(c?.url ?? '').trim();
        if (!isTvboxAddress(url)) throw new Error(`订阅地址必须是 http(s) / clan:// / file://：${url || '(空)'}`);
        if (seen.has(url)) throw new Error(`该仓已在列表中：${url}`);
        seen.add(url);
        const name = String(c?.name ?? '').trim().slice(0, 80) || autoTvboxSubName(url);
        fresh.push({
          id: `tvbox-sub-${now.toString(36)}-${items.length + fresh.length + 1}`,
          name,
          url,
          createdAt: now,
          updatedAt: now,
        });
      }
      if (!fresh.length) throw new Error('没有可导入的仓库');
      if (items.length + fresh.length > MAX_SUBS) throw new Error(`最多 ${MAX_SUBS} 条订阅`);
      items.push(...fresh);
      fs.mkdirSync(dir, { recursive: true });
      writeAtomic(file, JSON.stringify(items, null, 2) + '\n');
      return { items, added: fresh.length };
    },
  };
}

/**
 * 本地地址 → 磁盘文件。
 *
 * ★ 根目录是 `<DATA_DIR>/TVBox`，但地址里**还带一层 `TVBox`**（`file://TVBox/...`、
 * `clan://localhost/TVBox/...`）⇒ 解析相对路径时先剥掉这层，否则会拼成
 * `data/TVBox/TVBox/lib/x.json`。逐段大小写不敏感由 `resolveLocalPath` 保证。
 */
function resolveTvboxLocalFile(url: string, root: string): string | undefined {
  const parsed = parseLocalUrl(url);
  if (!parsed) return undefined;
  if ('absolute' in parsed) return fs.existsSync(parsed.absolute) ? parsed.absolute : undefined;
  const segs = parsed.rel.replace(/\\/g, '/').replace(/^\/+/, '').split('/').filter(Boolean);
  if (segs[0]?.toLowerCase() === 'tvbox') segs.shift();
  return resolveLocalPath(root, segs.join('/'));
}

/** 本地包地址 → 实际文件；目录/越界/不存在都如实报错 */
export function readLocalTvboxFile(
  url: string,
  root: string,
): { ok: true; text: string; abs: string } | { ok: false; error: string } {
  const abs = resolveTvboxLocalFile(url, root);
  if (!abs) return { ok: false, error: `本地地址没有在 ${root} 下找到对应文件：${url}` };
  try {
    if (fs.statSync(abs).isDirectory()) return { ok: false, error: `本地地址是目录，请指向具体配置文件：${url}` };
    if (fs.statSync(abs).size > MAX_FILE_BYTES) return { ok: false, error: '文件超过 60MB，已拒绝读取' };
    return { ok: true, text: fs.readFileSync(abs, 'utf8'), abs };
  } catch (e) {
    return { ok: false, error: `读取本地文件失败：${e instanceof Error ? e.message : String(e)}` };
  }
}

/** 读一条订阅/线路地址：本地包走 `data/TVBox`，远程走导入链路 */
export async function readTvboxAddress(url: string, deps: ResolveTvboxSubsDeps): Promise<TvboxReadResult> {
  if (/^(clan|file):\/\//i.test(url)) {
    const local = readLocalTvboxFile(url, deps.root);
    return local.ok ? { ok: true, text: local.text, abs: local.abs } : local;
  }
  const got = await deps.fetchText(url);
  return got.ok ? { ok: true, text: got.text } : got;
}

/** 把磁盘绝对路径转成可再次编辑的本地地址（根内用 clan://，根外用 file:///） */
function localAddressFor(abs: string, root: string): string {
  const rel = path.relative(root, abs);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return `clan://localhost/TVBox/${rel.split(path.sep).join('/')}`;
  }
  const posix = abs.replace(/\\/g, '/').replace(/^\/+/, '');
  return `file:///${posix}`;
}

/**
 * TVBox 手机端把本地包挂在 `http://127.0.0.1:9978/file/TVBox/...`。
 * 在 PC 服务端这个端口并不存在，但地址后面的路径就是本地包里的文件 ⇒ 映射回磁盘。
 */
function localFileForTvboxServerUrl(raw: string, root: string): string | undefined {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return undefined;
  }
  if (!/^https?:$/i.test(u.protocol)) return undefined;
  const host = u.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') return undefined;
  if (u.port !== '9978') return undefined;
  const m = /^\/file\/(.+)$/i.exec(u.pathname);
  if (!m) return undefined;
  let rel = m[1] ?? '';
  try {
    rel = decodeURIComponent(rel);
  } catch {
    /* 保留原串 */
  }
  const segs = rel.replace(/\\/g, '/').replace(/^\/+/, '').split('/').filter(Boolean);
  if (segs[0]?.toLowerCase() === 'tvbox') segs.shift();
  return resolveLocalPath(root, segs.join('/'));
}

export interface TvboxParentRef {
  /** 父配置地址（远程相对路径用它补全） */
  url: string;
  /** 父配置的本地绝对路径（本地相对路径用它补全） */
  abs?: string;
}

/**
 * 子地址解析：本地服务器地址映射回磁盘；相对路径按父配置的位置补全；
 * `clan://` / `file://` 校验本地根；http(s) 原样保留。
 */
export function resolveTvboxChildAddress(
  raw: string,
  parent: TvboxParentRef,
  root: string,
): string | undefined {
  const s = String(raw ?? '').trim();
  if (!s) return undefined;

  const mapped = localFileForTvboxServerUrl(s, root);
  if (mapped) return localAddressFor(mapped, root);

  if (/^[A-Za-z]:[\\/]/.test(s)) {
    const abs = path.normalize(s.replace(/\//g, path.sep));
    return fs.existsSync(abs) ? localAddressFor(abs, root) : undefined;
  }
  if (/^(clan|file):\/\//i.test(s)) return resolveTvboxLocalFile(s, root) ? s : undefined;
  if (/^https?:\/\//i.test(s)) return s;

  if (parent.abs) {
    const abs = path.resolve(path.dirname(parent.abs), s.replace(/\\/g, path.sep));
    return fs.existsSync(abs) ? localAddressFor(abs, root) : undefined;
  }
  try {
    const abs = new URL(s, parent.url).toString();
    return /^https?:\/\//i.test(abs) ? abs : undefined;
  } catch {
    return /^https?:\/\//i.test(s) ? s : undefined;
  }
}

/**
 * 解析一条 TVBox 订阅地址：
 *  - `storeHouse`（多仓）⇒ 按仓库条目拆成多条单仓；
 *  - `urls`（单仓多线路）/ 直接配置（单线路）⇒ 原样作为一条单仓；
 *  - 识别不出结构 ⇒ 明确报错，不猜。
 */
export async function resolveTvboxSubscription(
  input: { name?: string; url: string },
  deps: ResolveTvboxSubsDeps,
): Promise<ResolveTvboxSubsResult> {
  const url = String(input?.url ?? '').trim();
  if (!url) return { ok: false, error: '请填写订阅地址' };
  if (!isTvboxAddress(url)) return { ok: false, error: '地址需以 http(s)://、clan:// 或 file:// 开头' };

  const got = await readTvboxAddress(url, deps);
  if (!got.ok) return got;

  const shell = unwrapConfigShell(got.text);
  if (!shell.ok || shell.json === undefined) {
    return { ok: false, error: shell.reason ?? '不是可识别的 TVBox 配置 JSON' };
  }

  const shape = detectTvboxRepoShape(shell.json);
  if (shape === 'multi') {
    const entries: TvboxSubCandidate[] = [];
    const warnings: string[] = [];
    const seen = new Set<string>();
    for (const child of listStoreHouseEntries(shell.json)) {
      const resolved = resolveTvboxChildAddress(child.url, { url, abs: got.abs }, deps.root);
      if (!resolved) {
        warnings.push(`跳过无法解析的子仓：${child.url}`);
        continue;
      }
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      entries.push({
        name: (child.name && child.name !== child.url ? child.name : autoTvboxSubName(resolved)).slice(0, 80),
        url: resolved,
      });
    }
    if (!entries.length) return { ok: false, error: '多仓清单里没有可导入的子仓地址' };
    return { ok: true, kind: 'multi', entries, warnings };
  }

  if (shape === 'single' || shape === 'line') {
    const name = String(input?.name ?? '').trim().slice(0, 80) || autoTvboxSubName(url);
    return { ok: true, kind: 'single', entries: [{ name, url }], warnings: [] };
  }

  return { ok: false, error: '无法识别的配置结构（需要 storeHouse / urls / sites / lives / spider）' };
}
