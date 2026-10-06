/**
 * `#208` ④ **整库备份 / 恢复**（WebDAV 版）—— 对齐上游
 * `AppWebDav.kt` 的 `backUpWebDav()` / `getBackupNames()` / `restoreWebDav()` / `lastBackUp()`
 * 与 `Backup.kt` 的备份文件命名。
 *
 * ## 上游语义（逐条）
 * - 备份文件名 = `backup${yyyy-MM-dd}.zip`（带设备名时是 `backup${yyyy-MM-dd}-${deviceName}.zip`，
 *   见 `Backup.kt:123-129`）⇒ **判「是不是备份」靠前缀 `backup`**（`getBackupNames` 就是这么筛的）。
 * - 备份放在**根目录**（不是子目录）：`putUrl = rootWebDavUrl + fileName`。
 * - 恢复 = 下载 zip → 解压到 backup 目录 → `Restore.restoreLocked()`。
 *
 * ## 本仓的形态（**`D6`=A**）
 * 上游备份的是一堆分实体的 json；本仓已经有**一份完整快照**（`#201` 的 `/api/user/snapshot`，
 * 组装逻辑在 `user-snapshot.ts`）⇒ 备份 = **快照 json 打成一个条目的 zip**，
 * 恢复 = 解出那份 json → `importSnapshot(store, body, { overwrite: true })`。
 *
 * ★★ **恢复必须走非累加管线**（`importSnapshot` 的 `overwrite`）：
 * 累加型 API 不能用于「恢复备份」—— 那样只会把旧的记录再插一遍，删掉的东西回不来。
 *
 * ## 为什么恢复要 `confirm=1`
 * 恢复是**破坏性**操作（会覆盖同名主键的数据）。一个误触的 POST 不该把书架改写，
 * 所以端点要求显式带 `confirm=1`；这里也把「先备份当前」的动作留给上层决定（不自动做，
 * 自动做会在用户没预期时多占网盘空间并拖慢恢复）。
 */

import { importSnapshot, type ImportResult } from '@yuedu/core';
import { WebDavClient, readZipEntry, zipSingleFile, type WebDavHttp } from '@yuedu/facade';
import type { UserDataStore } from '@yuedu/core';
import { buildSnapshot } from './user-snapshot';
import type { WebDavConfigStore } from './webdav-sync';

/** zip 里的条目名（**唯一**；恢复时按它找，找不到就明确报错） */
export const BACKUP_ENTRY_NAME = 'yuedu-snapshot.json';

/** 上游：`backup${yyyy-MM-dd}.zip`（本地日期，不是 UTC —— 用户按本地日历找备份） */
export function backupFileName(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `backup${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.zip`;
}

/** 是不是备份文件（上游判据：`name.startsWith("backup")`） */
export function isBackupName(name: string): boolean {
  return name.startsWith('backup');
}

export interface BackupItem {
  name: string;
  size: number;
  lastModify: number;
}

export interface BackupResult {
  fileName: string;
  /** zip 字节数 */
  bytes: number;
  /** 快照里的书数（便于界面核对「备份了多少」） */
  books: number;
}

export interface RestoreResult {
  fileName: string;
  /**
   * `importSnapshot` 的逐实体计数（契约 `ImportResult`：`books/chapters/…` 各含
   * `added/updated/kept/skipped` + `prefs` 的策略）。界面据此显示「写入了多少」。
   */
  counts: ImportResult;
}

function clientOf(store: WebDavConfigStore, http?: WebDavHttp): WebDavClient {
  const cfg = store.getConfig();
  if (!cfg) throw new Error('WebDAV 还没配置（先填账号密码并点「测试」）');
  return new WebDavClient(cfg, http ? { http } : {});
}

/** 造一份备份 zip（不上传 —— 纯产物，便于单测与「先看看多大」） */
export async function buildBackupZip(
  store: UserDataStore,
  opts: { includeChapters?: boolean; now?: number } = {},
): Promise<{ zip: Uint8Array; books: number }> {
  const snap = await buildSnapshot(store, opts);
  const json = JSON.stringify(snap);
  return { zip: zipSingleFile(BACKUP_ENTRY_NAME, new TextEncoder().encode(json)), books: snap.books.length };
}

/** 上传一份备份到 WebDAV 根目录 */
export async function uploadBackup(
  store: UserDataStore,
  configStore: WebDavConfigStore,
  opts: { http?: WebDavHttp; includeChapters?: boolean; now?: number } = {},
): Promise<BackupResult> {
  const { zip, books } = await buildBackupZip(store, opts);
  const fileName = backupFileName(opts.now === undefined ? new Date() : new Date(opts.now));
  const client = clientOf(configStore, opts.http);
  await client.upload(`${client.root}${fileName}`, zip, 'application/zip');
  return { fileName, bytes: zip.length, books };
}

/** 列出远端所有备份（按时间倒序 —— 最新的在前，界面直接照这个顺序显示） */
export async function listBackups(
  configStore: WebDavConfigStore,
  opts: { http?: WebDavHttp } = {},
): Promise<BackupItem[]> {
  const client = clientOf(configStore, opts.http);
  const files = await client.listFiles(client.root);
  return files
    .filter((f) => !f.isDir && isBackupName(f.displayName))
    .map((f) => ({ name: f.displayName, size: f.size, lastModify: f.lastModify }))
    .sort((a, b) => b.lastModify - a.lastModify || b.name.localeCompare(a.name));
}

/**
 * 从远端恢复一份备份。
 *
 * @param name 备份文件名（先用 `listBackups` 列出来，别让用户手打）
 */
export async function restoreBackup(
  store: UserDataStore,
  configStore: WebDavConfigStore,
  name: string,
  opts: { http?: WebDavHttp } = {},
): Promise<RestoreResult> {
  if (!isBackupName(name)) throw new Error(`「${name}」不是备份文件（备份文件名以 backup 开头）`);
  const client = clientOf(configStore, opts.http);
  const bytes = await client.downloadBytes(`${client.root}${name}`);

  let raw: Uint8Array;
  try {
    raw = readZipEntry(bytes, BACKUP_ENTRY_NAME);
  } catch (e) {
    // ★ 把「为什么解不开」说清楚：只报「恢复失败」用户完全无法自救（铁律 3）
    const why = e instanceof Error ? e.message : String(e);
    throw new Error(`解不开备份 ${name}：${why}。若它是手机端 Legado 生成的备份，格式与本仓不同（本仓只认自己导出的 zip）`);
  }

  let snap: unknown;
  try {
    snap = JSON.parse(new TextDecoder('utf-8').decode(raw));
  } catch {
    throw new Error(`备份 ${name} 里的 ${BACKUP_ENTRY_NAME} 不是合法 JSON`);
  }
  if (!snap || typeof snap !== 'object' || Array.isArray(snap)) {
    throw new Error(`备份 ${name} 内容不是一份快照对象`);
  }

  // ★★ 非累加：`overwrite = true` —— 累加型导入不适合「恢复」（删掉的东西回不来）
  const result = await importSnapshot(store, snap as never, { overwrite: true });
  return { fileName: name, counts: result };
}
