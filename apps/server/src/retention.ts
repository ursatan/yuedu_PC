/**
 * R61（B4 数据与日志治理）**保留期清扫**：日志 7 天、缓存/正文块 90 天，清完写一行审计。
 *
 * 为什么需要：`data/` 只增不减 —— `logs/crash-*.log` 每月一份、`cache/` 与 `blobs/` 按书/图累积，
 * 用户磁盘半年后就是几 GB，而界面里没有任何入口能看出「哪些能删」。规划书 B4 的判据是
 * 「默认 7 天 / 3 个月生效，且清理有审计行」。
 *
 * 三条口径：
 *  ① **只动这四类目录**（`logs` / `cache` / `blobs` / `audio-cache`）；`yuedu.db`、`vault.key`、
 *     `server.pid`、`doctor-patrol.json`、`tvbox-packages/` 一律不碰（凭据、运行态、转存工作区各有归属）；
 *  ② **按 mtime 判**，不按文件名猜；目录只在变空后删（`rmdir` 失败即忽略）；
 *  ③ **每次都写审计行**（`logs/audit-YYYY-MM.jsonl`，一行一条 JSON）——即使删了 0 个，
 *     也要留下「这一轮跑过」的证据，否则「没清理」与「没跑」分不出来。
 */
import fs from 'node:fs';
import path from 'node:path';

/** 日志保留天数（默认 7 天；`YUEDU_LOG_RETENTION_DAYS` 可覆盖） */
export const DEFAULT_LOG_DAYS = 7;
/** 缓存 / 正文块 / 朗读音频保留天数（默认 90 天 ≈ 3 个月；`YUEDU_CACHE_RETENTION_DAYS` 可覆盖） */
export const DEFAULT_CACHE_DAYS = 90;
/** 参与清扫的目录（相对 `dataDir`）与它们各自的天数口径 */
export const RETENTION_DIRS: Array<{ dir: string; kind: 'log' | 'cache' }> = [
  { dir: 'logs', kind: 'log' },
  { dir: 'cache', kind: 'cache' },
  { dir: 'blobs', kind: 'cache' },
  { dir: 'audio-cache', kind: 'cache' },
];

export interface RetentionOptions {
  dataDir: string;
  /** 日志保留天数（默认见 `DEFAULT_LOG_DAYS`） */
  logDays?: number;
  /** 缓存保留天数（默认见 `DEFAULT_CACHE_DAYS`） */
  cacheDays?: number;
  /** 基准时刻（用例注入；默认 `Date.now()`） */
  now?: number;
  /** 只统计不删除（设置页「先看看能清多少」用） */
  dryRun?: boolean;
}

export interface RetentionResult {
  ok: boolean;
  dryRun: boolean;
  /** 删除的文件数（dryRun 下是「将会删除」） */
  deleted: number;
  /** 删除的字节数 */
  bytes: number;
  /** 扫描过的文件数 */
  scanned: number;
  logDays: number;
  cacheDays: number;
  logCutoff: string;
  cacheCutoff: string;
  /** 审计文件（相对 dataDir） */
  auditFile: string;
  byDir: Record<string, number>;
}

/** 目录不存在 / 不可读 ⇒ 空数组（保留期清扫不该因为少一个目录就失败） */
function listFiles(dir: string): string[] {
  let out: string[] = [];
  let ents: fs.Dirent[];
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out = out.concat(listFiles(p));
    else if (e.isFile()) out.push(p);
  }
  return out;
}

/**
 * 目录占用（递归；目录不存在 ⇒ 0/0）。
 *
 * R64：保留期清扫与「设置页 → 数据与保留期」用它**同一份扫描口径**，
 * 免得两处各写一个 `readdir` 递归、对「子目录算不算」判得不一样。
 */
export function dirUsage(dir: string): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  for (const f of listFiles(dir)) {
    files += 1;
    try {
      bytes += fs.statSync(f).size;
    } catch {
      /* 刚好被删/被占用：不计入 */
    }
  }
  return { files, bytes };
}

/** 读环境变量里的天数（非法值回落默认；0 表示「保留 0 天」= 全清，允许但要在审计里看得见） */
export function daysFromEnv(raw: string | undefined, def: number): number {
  const text = String(raw ?? '').trim();
  // 空串 = 没配（`Number('')` 是 0，会被误当成「全清」—— 这个坑必须挡在入口）
  if (!text) return def;
  const n = Number(text);
  return Number.isFinite(n) && n >= 0 ? n : def;
}

function monthKey(now: number): string {
  const d = new Date(now);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * 清扫一轮。
 *
 * ⚠️ 只删**普通文件**；`logs/audit-*.jsonl` 本身也在 `logs/` 下，会按同一 7 天口径被清
 * （审计只承诺「最近 7 天可查」，更久的历史没有保留义务 —— 这一点写进开发者文档）。
 */
export async function sweepRetention(opts: RetentionOptions): Promise<RetentionResult> {
  const now = opts.now ?? Date.now();
  const logDays = opts.logDays ?? DEFAULT_LOG_DAYS;
  const cacheDays = opts.cacheDays ?? DEFAULT_CACHE_DAYS;
  const dryRun = !!opts.dryRun;
  const logCutoffMs = now - logDays * 86_400_000;
  const cacheCutoffMs = now - cacheDays * 86_400_000;

  let deleted = 0;
  let bytes = 0;
  let scanned = 0;
  const byDir: Record<string, number> = {};
  const touchedDirs = new Set<string>();

  for (const { dir, kind } of RETENTION_DIRS) {
    const abs = path.join(opts.dataDir, dir);
    const cutoff = kind === 'log' ? logCutoffMs : cacheCutoffMs;
    for (const file of listFiles(abs)) {
      scanned += 1;
      let st: fs.Stats;
      try {
        st = fs.statSync(file);
      } catch {
        continue;
      }
      if (st.mtimeMs >= cutoff) continue;
      deleted += 1;
      bytes += st.size;
      byDir[dir] = (byDir[dir] ?? 0) + 1;
      touchedDirs.add(path.dirname(file));
      if (dryRun) continue;
      try {
        fs.rmSync(file, { force: true });
      } catch {
        /* 占用 / 权限：跳过，下一轮再试（审计里数字会比 byDir 少，属正常） */
      }
    }
  }

  // 变空的子目录顺手删掉（rmdir 失败即忽略：还有别的文件或被占用）
  if (!dryRun) {
    for (const d of [...touchedDirs].sort((a, b) => b.length - a.length)) {
      let cur = d;
      while (cur.startsWith(path.resolve(opts.dataDir)) && cur !== path.resolve(opts.dataDir)) {
        try {
          fs.rmdirSync(cur);
        } catch {
          break;
        }
        cur = path.dirname(cur);
      }
    }
  }

  const auditFile = path.join('logs', `audit-${monthKey(now)}.jsonl`);
  const result: RetentionResult = {
    ok: true,
    dryRun,
    deleted,
    bytes,
    scanned,
    logDays,
    cacheDays,
    logCutoff: new Date(logCutoffMs).toISOString(),
    cacheCutoff: new Date(cacheCutoffMs).toISOString(),
    auditFile,
    byDir,
  };
  if (!dryRun) writeAudit(opts.dataDir, auditFile, { at: new Date(now).toISOString(), action: 'retention', ...result });
  return result;
}

/** 审计行：失败不抛（磁盘只读/满时，保留期不该把服务带崩），但控制台留痕 */
function writeAudit(dataDir: string, rel: string, row: Record<string, unknown>): void {
  try {
    const abs = path.join(dataDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.appendFileSync(abs, `${JSON.stringify(row)}\n`, 'utf8');
  } catch (e) {
    console.warn(`[retention] 审计写入失败：${e instanceof Error ? e.message : String(e)}`);
  }
}

/** 启动时用的默认配置（env 覆盖；`YUEDU_RETENTION=0` 关闭整块） */
export function retentionConfigFromEnv(env: NodeJS.ProcessEnv = process.env): {
  enabled: boolean;
  logDays: number;
  cacheDays: number;
} {
  const off = String(env['YUEDU_RETENTION'] ?? '').trim() === '0';
  return {
    enabled: !off,
    logDays: daysFromEnv(env['YUEDU_LOG_RETENTION_DAYS'], DEFAULT_LOG_DAYS),
    cacheDays: daysFromEnv(env['YUEDU_CACHE_RETENTION_DAYS'], DEFAULT_CACHE_DAYS),
  };
}
