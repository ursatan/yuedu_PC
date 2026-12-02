/**
 * `#918` TVBox 订阅链接地址簿（源管理 →「导入源」→ TVBox 站点源）。
 *
 * 与 `source-subscriptions.ts`（B21 Legado 远程订阅）**分文件存**：
 *  - 这里允许 `clan://` / `file://` 本地包地址，B21 那边只收 http(s)；
 *  - 混存会让「编辑一条本地地址」被 B21 的表单校验拒绝，所以独立成 `tvbox-subscriptions.json`。
 *
 * 本轮只做「订阅管理与导入列表」：地址入库、多仓拆成单仓、编辑/删除、按地址去重。
 * 启用、切换与清理留后续（NOT 本轮）。
 */
import fs from 'node:fs';
import path from 'node:path';

import {
  detectRepoScope,
  listRepoEntries,
  parseLocalUrl,
  resolveLocalPath,
  unwrapConfigShell,
} from '@yuedu/engine-tvbox';

export interface TvboxSubscription {
  id: string;
  name: string;
  url: string;
  /** 多仓展开出的子仓指回父清单地址；单仓/线路为空 */
  parentUrl?: string;
  createdAt: number;
  updatedAt: number;
}

export interface TvboxSubCandidate {
  name: string;
  url: string;
  parentUrl?: string;
}

/** 导入预览的三种判定（对齐「导入源」的既有语义） */
export type TvboxSubVerdict = 'new' | 'dup' | 'update';

export interface TvboxSubPreviewEntry extends TvboxSubCandidate {
  verdict: TvboxSubVerdict;
  /** 已存在时指回原条目（更新用） */
  existingId?: string;
}

export interface TvboxSubPreview {
  ok: true;
  kind: 'single' | 'multi';
  entries: TvboxSubPreviewEntry[];
  warnings: string[];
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

export interface TvboxSubsStore {
  file: string;
  list(): TvboxSubscription[];
  replace(input: unknown): TvboxSubscription[];
  /**
   * 确认导入：按地址合并候选。
   * - 不存在 ⇒ 新增；已存在且名称不同 ⇒ 更新；已存在且名称相同 ⇒ 跳过；
   * - `selected` 缺省 = 全选（下标对应候选数组），与「导入源」的勾选语义一致。
   */
  merge(
    candidates: TvboxSubCandidate[],
    selected?: number[],
  ): { items: TvboxSubscription[]; added: number; updated: number; skipped: number };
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

    merge(candidates: TvboxSubCandidate[], selected?: number[]) {
      const items = readLenient(file);
      const byUrl = new Map(items.map((s) => [s.url, s]));
      const picked = selected === undefined ? undefined : new Set(selected.filter((n) => Number.isInteger(n) && n >= 0));
      const now = Date.now();
      let added = 0;
      let updated = 0;
      let skipped = 0;
      for (const [i, c] of candidates.entries()) {
        if (picked && !picked.has(i)) {
          skipped += 1;
          continue;
        }
        const url = String(c?.url ?? '').trim();
        const name = String(c?.name ?? '').trim().slice(0, 80) || autoTvboxSubName(url);
        if (!isTvboxAddress(url)) {
          skipped += 1;
          continue;
        }
        const old = byUrl.get(url);
        if (!old) {
          const item: TvboxSubscription = {
            id: `tvbox-sub-${now.toString(36)}-${items.length + 1}`,
            name,
            url,
            ...(c.parentUrl ? { parentUrl: String(c.parentUrl).trim().slice(0, 500) } : {}),
            createdAt: now,
            updatedAt: now,
          };
          items.push(item);
          byUrl.set(url, item);
          added += 1;
          continue;
        }
        if (old.name !== name || (c.parentUrl ?? '') !== (old.parentUrl ?? '')) {
          old.name = name;
          if (c.parentUrl) old.parentUrl = String(c.parentUrl).trim().slice(0, 500);
          else delete old.parentUrl;
          old.updatedAt = now;
          updated += 1;
        } else {
          skipped += 1;
        }
      }
      if (added || updated) {
        fs.mkdirSync(dir, { recursive: true });
        writeAtomic(file, JSON.stringify(items, null, 2) + '\n');
      }
      return { items, added, updated, skipped };
    },
  };
}

/**
 * 预览候选：按地址与现有列表比对，逐项给出「新增 / 重复 / 更新」。
 * 更新 = 地址已存在但名称（或父仓）不同；重复 = 地址与名称都没变。
 */
export function previewTvboxSubscriptions(
  candidates: TvboxSubCandidate[],
  existing: TvboxSubscription[],
): TvboxSubPreviewEntry[] {
  const byUrl = new Map(existing.map((s) => [s.url, s]));
  const seen = new Set<string>();
  const out: TvboxSubPreviewEntry[] = [];
  for (const c of candidates) {
    const url = String(c?.url ?? '').trim();
    const name = String(c?.name ?? '').trim().slice(0, 80) || autoTvboxSubName(url);
    if (!isTvboxAddress(url) || seen.has(url)) continue;
    seen.add(url);
    const old = byUrl.get(url);
    const parentUrl = c.parentUrl ? String(c.parentUrl).trim().slice(0, 500) : undefined;
    if (!old) {
      out.push({ name, url, ...(parentUrl ? { parentUrl } : {}), verdict: 'new' });
      continue;
    }
    const changed = old.name !== name || (old.parentUrl ?? '') !== (parentUrl ?? '');
    out.push({
      name,
      url,
      ...(parentUrl ? { parentUrl } : {}),
      verdict: changed ? 'update' : 'dup',
      existingId: old.id,
    });
  }
  return out;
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

/** 把磁盘绝对路径转成可再次编辑的本地地址（根内用 clan://，根外用 file:///） */
function localAddressFor(abs: string, root: string): string {
  const rel = path.relative(root, abs);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return `clan://localhost/TVBox/${rel.split(path.sep).join('/')}`;
  }
  const posix = abs.replace(/\\/g, '/').replace(/^\/+/, '');
  return `file:///${posix}`;
}

/** 父清单是本机文件时，子仓可能是相对路径或另一个本地地址 */
function resolveLocalChild(raw: string, parentAbs: string, root: string): string | undefined {
  const s = String(raw ?? '').trim();
  if (!s) return undefined;
  if (/^https?:\/\//i.test(s)) return s;
  if (/^(clan|file):\/\//i.test(s)) return resolveTvboxLocalFile(s, root) ? s : undefined;
  const abs = path.resolve(path.dirname(parentAbs), s.replace(/\\/g, path.sep));
  if (!fs.existsSync(abs)) return undefined;
  return localAddressFor(abs, root);
}

/** 父清单是远程地址时，相对子仓按父地址补全；本地子仓按本地根校验 */
function resolveRemoteChild(raw: string, parentUrl: string, root: string): string | undefined {
  const s = String(raw ?? '').trim();
  if (!s) return undefined;
  if (/^(clan|file):\/\//i.test(s)) return resolveTvboxLocalFile(s, root) ? s : undefined;
  try {
    const abs = new URL(s, parentUrl).toString();
    return /^https?:\/\//i.test(abs) ? abs : undefined;
  } catch {
    return /^https?:\/\//i.test(s) ? s : undefined;
  }
}

/**
 * 解析一条 TVBox 订阅地址：能读到的多仓自动拆成多条单仓（名称取子仓名，忽略输入名称），
 * 单仓/线路则用输入名称（空则按地址自动取名）。
 */
export async function resolveTvboxSubscription(
  input: { name?: string; url: string },
  deps: ResolveTvboxSubsDeps,
): Promise<ResolveTvboxSubsResult> {
  const url = String(input?.url ?? '').trim();
  if (!url) return { ok: false, error: '请填写订阅地址' };
  if (!isTvboxAddress(url)) return { ok: false, error: '地址需以 http(s)://、clan:// 或 file:// 开头' };

  let text: string;
  let localAbs: string | undefined;
  if (/^(clan|file):\/\//i.test(url)) {
    const local = readLocalTvboxFile(url, deps.root);
    if (!local.ok) return local;
    text = local.text;
    localAbs = local.abs;
  } else {
    const got = await deps.fetchText(url);
    if (!got.ok) return { ok: false, error: got.error };
    text = got.text;
  }

  const shell = unwrapConfigShell(text);
  const scope = shell.ok && shell.json !== undefined ? detectRepoScope(shell.json) : undefined;

  if (scope === 'multi') {
    const entries: TvboxSubCandidate[] = [];
    const warnings: string[] = [];
    const seen = new Set<string>();
    for (const child of listRepoEntries(shell.json)) {
      const resolved = localAbs
        ? resolveLocalChild(child.url, localAbs, deps.root)
        : resolveRemoteChild(child.url, url, deps.root);
      if (!resolved) {
        warnings.push(`跳过无法解析的子仓：${child.url}`);
        continue;
      }
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      entries.push({
        name: (child.name && child.name !== child.url ? child.name : autoTvboxSubName(resolved)).slice(0, 80),
        url: resolved,
        parentUrl: url,
      });
    }
    if (!entries.length) return { ok: false, error: '多仓清单里没有可导入的子仓地址' };
    return { ok: true, kind: 'multi', entries, warnings };
  }

  const name = String(input?.name ?? '').trim().slice(0, 80) || autoTvboxSubName(url);
  return { ok: true, kind: 'single', entries: [{ name, url }], warnings: [] };
}
