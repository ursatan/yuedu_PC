/**
 * `#964` **资源资产缓存（manifest + TTL + 离线优先 + stale-while-revalidate）**。
 *
 * 背景：jar / 远程 js / dex2jar 产物 / wexguard 脱壳产物原本散落在四个目录，
 * 各自「命中即用、永不过期」，既没有清理入口，也没有「过期重拉、失败留旧」的语义。
 *
 * 这里只做**索引与策略**，不搬运字节：调用方仍把文件写在原目录，只在拿到/使用时
 * 往 manifest 里登记一条。这样迁移成本最低，也便于按类型统计与清理。
 *
 * 策略（用户 2026-12-05 定）：
 *  · 默认 TTL **7 天**（可配 3/7/30/永久）；
 *  · **离线优先**：本地有就直接用，不打网络；
 *  · 超 TTL ⇒ **stale-while-revalidate**：先返回旧值，后台重拉；
 *  · 重拉成功 → 原子替换 + 删旧；失败但旧值可用 → 保留并标 `stale`；
 *    旧值本身坏（调用方校验失败）→ 标 `broken` → 下次强制重拉。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

export type AssetKind = 'jar' | 'js' | 'dex' | 'guard' | 'payload' | 'other';
export type AssetState = 'ok' | 'stale' | 'broken';

export interface AssetEntry {
  kind: AssetKind;
  /** 相对 manifest 根目录的路径（统一用 `/` 分隔，便于跨平台） */
  path: string;
  url?: string;
  sha256?: string;
  size: number;
  /** 下载成功时间（ms） */
  fetchedAt: number;
  /** 最近一次被使用的时间（ms）——LRU 依据 */
  lastUsedAt: number;
  etag?: string;
  state: AssetState;
  /** 连续刷新失败次数（失败留旧的判据之一） */
  failCount?: number;
  /** 最近一次失败原因（诊断用，不参与判定） */
  lastError?: string;
}

export interface AssetStoreOptions {
  /** 资产根目录（例如 `data`；manifest 落在 `<root>/assets/manifest.json`） */
  root: string;
  /** 默认 TTL；`0` = 永久（不主动刷新） */
  defaultTtlMs?: number;
  /** 总容量上限（字节）；超出按 lastUsedAt LRU 淘汰 */
  maxBytes?: number;
  now?: () => number;
}

export interface AssetStats {
  count: number;
  bytes: number;
  stale: number;
  broken: number;
  oldestFetchedAt: number | null;
  byKind: Record<string, { count: number; bytes: number }>;
  ttlDays: number;
  maxBytes: number;
}

export interface AssetCleanResult {
  removed: number;
  bytes: number;
  skipped: string[];
}

/** 默认 7 天；设置可改 */
export const ASSET_TTL_DAYS = [3, 7, 30, 0] as const;
export const DEFAULT_ASSET_TTL_DAYS = 7;
export const DEFAULT_ASSET_MAX_BYTES = 512 * 1024 * 1024;

const DAY = 24 * 60 * 60 * 1000;

export class AssetStore {
  private readonly root: string;
  private readonly dir: string;
  private readonly file: string;
  private readonly now: () => number;
  private entries: Record<string, AssetEntry> | null = null;
  /** 同 key 并发刷新去重 */
  private readonly inflight = new Map<string, Promise<'updated' | 'kept' | 'broken'>>();
  private ttlMs: number;
  private maxBytes: number;

  constructor(opts: AssetStoreOptions) {
    this.root = resolve(opts.root);
    this.dir = join(this.root, 'assets');
    this.file = join(this.dir, 'manifest.json');
    this.now = opts.now ?? (() => Date.now());
    this.ttlMs = opts.defaultTtlMs ?? DEFAULT_ASSET_TTL_DAYS * DAY;
    this.maxBytes = opts.maxBytes ?? DEFAULT_ASSET_MAX_BYTES;
  }

  /** manifest 自身坏了 ⇒ 视为空索引（文件仍在，重新登记即可，不误删） */
  private load(): Record<string, AssetEntry> {
    if (this.entries) return this.entries;
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, AssetEntry>;
      this.entries = raw && typeof raw === 'object' ? raw : {};
    } catch {
      this.entries = {};
    }
    return this.entries;
  }

  private save(): void {
    mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file}.tmp-${process.pid}-${this.now()}`;
    writeFileSync(tmp, JSON.stringify(this.load(), null, 1));
    renameSync(tmp, this.file);
  }

  absolute(path: string): string {
    return resolve(this.root, path);
  }

  /** 相对路径（存 manifest 用） */
  relative(abs: string): string {
    const r = resolve(abs);
    return r.startsWith(this.root + sep) ? r.slice(this.root.length + 1).split(sep).join('/') : r;
  }

  get(key: string): AssetEntry | undefined {
    const e = this.load()[key];
    if (!e) return undefined;
    // 文件被手动删掉 ⇒ 索引失效，按无缓存处理
    if (!existsSync(this.absolute(e.path))) return undefined;
    return e;
  }

  touch(key: string): void {
    const e = this.load()[key];
    if (!e) return;
    e.lastUsedAt = this.now();
    this.save();
  }

  put(key: string, entry: Omit<AssetEntry, 'lastUsedAt'> & { lastUsedAt?: number }): void {
    this.load()[key] = { ...entry, lastUsedAt: entry.lastUsedAt ?? this.now() };
    this.save();
  }

  mark(key: string, patch: Partial<AssetEntry>): void {
    const e = this.load()[key];
    if (!e) return;
    Object.assign(e, patch);
    this.save();
  }

  setTtlDays(days: number): void {
    this.ttlMs = Math.max(0, Number(days) || 0) * DAY;
  }

  ttlDays(): number {
    return Math.round(this.ttlMs / DAY);
  }

  /** 是否需要后台刷新：永久（0）不刷新；文件缺失/损坏必须重拉 */
  needsRefresh(entry: AssetEntry): boolean {
    if (entry.state === 'broken') return true;
    if (this.ttlMs <= 0) return false;
    return this.now() - entry.fetchedAt > this.ttlMs;
  }

  /**
   * stale-while-revalidate 的后台刷新。
   * `fetcher` 负责真正下载/转换，并把新文件写到 `targetPath`（必须原子写）。
   * 返回：
   *  · `updated` 成功（旧文件已被调用方删除或覆盖）
   *  · `kept`    刷新失败，但旧值仍可用 ⇒ 保留并标 stale
   *  · `broken`  旧值不可用 ⇒ 标 broken（下次强制重拉）
   */
  async refresh(
    key: string,
    fetcher: () => Promise<{ entry?: Partial<AssetEntry>; oldUsable?: boolean; error?: string }>,
  ): Promise<'updated' | 'kept' | 'broken'> {
    const running = this.inflight.get(key);
    if (running) return running;
    const task = (async (): Promise<'updated' | 'kept' | 'broken'> => {
      const prev = this.load()[key];
      try {
        const r = await fetcher();
        if (prev) {
          this.load()[key] = {
            ...prev,
            ...r.entry,
            fetchedAt: this.now(),
            lastUsedAt: this.now(),
            state: 'ok',
            failCount: 0,
            ...(r.entry?.lastError ? {} : { lastError: undefined }),
          };
        }
        this.save();
        return 'updated';
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        /**
         * 失败三分类（用户口径）：
         *  · 旧值仍在且可解析（非 broken）⇒ **保留旧、标 stale**（不打断用户）；
         *  · 旧值没了 / 已标 broken ⇒ 保持/置 broken，下次调用强制重拉。
         */
        const oldPath = prev ? this.absolute(prev.path) : '';
        const oldUsable = Boolean(prev) && prev!.state !== 'broken' && this.verifyOld(oldPath);
        if (prev && oldUsable) {
          this.load()[key] = {
            ...prev,
            state: 'stale',
            failCount: (prev.failCount ?? 0) + 1,
            lastError: msg.slice(0, 200),
          };
          this.save();
          return 'kept';
        }
        if (prev) {
          this.load()[key] = { ...prev, state: 'broken', failCount: (prev.failCount ?? 0) + 1, lastError: msg.slice(0, 200) };
          this.save();
        }
        return 'broken';
      }
    })().finally(() => this.inflight.delete(key));
    this.inflight.set(key, task);
    return task;
  }

  /** 旧值是否仍然「可解析」的通用判据（调用方也可传自己的校验） */
  verifyOld(path: string): boolean {
    try {
      const st = statSync(path);
      return st.isFile() && st.size > 0;
    } catch {
      return false;
    }
  }

  stats(): AssetStats {
    const all = Object.values(this.load());
    const byKind: Record<string, { count: number; bytes: number }> = {};
    let bytes = 0;
    let stale = 0;
    let broken = 0;
    let oldest: number | null = null;
    for (const e of all) {
      bytes += e.size || 0;
      if (e.state === 'stale') stale += 1;
      if (e.state === 'broken') broken += 1;
      if (oldest === null || e.fetchedAt < oldest) oldest = e.fetchedAt;
      const k = (byKind[e.kind] ??= { count: 0, bytes: 0 });
      k.count += 1;
      k.bytes += e.size || 0;
    }
    return {
      count: all.length,
      bytes,
      stale,
      broken,
      oldestFetchedAt: oldest,
      byKind,
      ttlDays: this.ttlDays(),
      maxBytes: this.maxBytes,
    };
  }

  /**
   * 清理：`scope=all` 全清；`stale` 只清过期/损坏；`kind` 只清指定类型。
   * **`guard`/`payload` 永不自动淘汰**（离线产物，重下成本高或根本下不到）。
   */
  clean(scope: 'all' | 'stale' | 'kind' = 'stale', kind?: AssetKind): AssetCleanResult {
    const map = this.load();
    let removed = 0;
    let bytes = 0;
    const skipped: string[] = [];
    for (const [key, e] of Object.entries(map)) {
      const protectedKind = e.kind === 'guard' || e.kind === 'payload';
      const want =
        scope === 'all' ? !protectedKind : scope === 'stale' ? e.state !== 'ok' : kind !== undefined && e.kind === kind;
      if (!want) {
        if (scope === 'all' && protectedKind) skipped.push(key);
        continue;
      }
      try {
        const abs = this.absolute(e.path);
        if (existsSync(abs)) {
          rmSync(abs, { force: true });
          bytes += e.size || 0;
        }
        delete map[key];
        removed += 1;
      } catch (err) {
        skipped.push(`${key}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    this.save();
    return { removed, bytes, skipped };
  }

  /** 超过 maxBytes 时按 lastUsedAt LRU 淘汰（不动 guard/payload） */
  evict(): AssetCleanResult {
    const map = this.load();
    const all = Object.entries(map).filter(([, e]) => e.kind !== 'guard' && e.kind !== 'payload');
    const total = all.reduce((n, [, e]) => n + (e.size || 0), 0);
    if (total <= this.maxBytes) return { removed: 0, bytes: 0, skipped: [] };
    all.sort((a, b) => a[1].lastUsedAt - b[1].lastUsedAt);
    let over = total - this.maxBytes;
    let removed = 0;
    let bytes = 0;
    for (const [key, e] of all) {
      if (over <= 0) break;
      try {
        const abs = this.absolute(e.path);
        if (existsSync(abs)) rmSync(abs, { force: true });
        delete map[key];
        removed += 1;
        bytes += e.size || 0;
        over -= e.size || 0;
      } catch {
        /* 单个淘汰失败不影响整体 */
      }
    }
    this.save();
    return { removed, bytes, skipped: [] };
  }

  /** 供诊断：manifest 路径 */
  manifestPath(): string {
    return this.file;
  }
}

/** 把天数换算成 ms（`0` = 永久） */
export function ttlDaysToMs(days: number): number {
  return Math.max(0, Number(days) || 0) * DAY;
}
