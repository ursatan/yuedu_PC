/**
 * 整库备份 / 恢复路由簇（`#208` ④ · `#621` · `B7`；批4 C4-10：从 `app.ts` **原样搬移**）。
 *
 * 覆盖（`printRoutes()` 顺序，4 段）：
 *  · WebDAV 整库：`GET /api/webdav/backups`、`POST /api/webdav/backup`、`POST /api/webdav/restore`
 *  · 可勾选清单：`GET /api/backup/options`
 *  · 文件模式：`GET /api/backup/modes`、`POST /api/backup/inspect`（预检 + token）、
 *    `POST /api/backup/apply`、`POST /api/backup/export`
 *
 * 为什么不一次注册：`/api/backup/options` 与 `/api/backup/modes` 之间夹着预检缓存
 * （`pendingBackups` / `putPendingBackup` / `takePendingBackup`）与 `importDeps`，
 * 集中注册会改变 `printRoutes()` 顺序（inject 基线含路由树）。
 *
 * 纪律：逐字搬移；恢复走**非累加**管线（`overwrite`）与「破坏性操作必须 confirm=1」两条判据原样保留。
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type {
  BackupInspectResult,
  BackupModesPayload,
  BackupOptionsPayload,
  WebDavBackupResult,
  WebDavBackupsPayload,
  WebDavRestoreResult,
} from '@yuedu/core/contract';
import type { UserDataStore } from '@yuedu/core';
import { readZip } from '@yuedu/facade';
// R23 SRV-08：备份链路 64MB（全局默认 16MB）
import { BODY_LIMIT_BULK } from '../../body-limits';
import type { ImportLiveRow, ImportRow } from '@yuedu/facade';
import type { EngineHub } from '@yuedu/facade';
import {
  BACKUP_OPTIONS,
  BackupOptionError,
  UNSUPPORTED_BACKUP_OPTIONS,
  defaultBackupOptions,
} from '../../backup-build';
import {
  BackupError,
  FULL_OPTIONS,
  LEGADO_OPTIONS,
  applyFull,
  applyLegado,
  buildSourceIndex,
  defaultFullRestoreOptions,
  detectArchiveKind,
  exportFull,
  exportLegado,
  normalizeFullOptions,
  normalizeLegadoOptions,
  previewFull,
  previewLegado,
  readFullArchive,
  readLegadoArchive,
} from '../../legado-backup';
import { listBackups, pruneBackups, restoreBackup, uploadBackup, type RestoreMode } from '../../webdav-backup';
import type { SourceDbLayer } from '../../source-db';
import type { WebDavConfigStore } from '../../webdav-sync';
import type { createLiveStore } from '../../live-store';
import type { createTtsStore } from '../../tts-store';

export interface BackupRoutesDeps {
  hub: EngineHub;
  sourceLayer: SourceDbLayer;
  liveStore: ReturnType<typeof createLiveStore>;
  ttsStore: ReturnType<typeof createTtsStore>;
  webdavConfig: WebDavConfigStore;
  userStoreOr503(reply: FastifyReply): Promise<UserDataStore | null>;
  markSourcesChanged(reason: string): void;
  persistSourceCookies(): void;
}

export interface BackupRoutesHandle {
  registerWebdavBackup(): void;
  registerBackupOptions(): void;
  registerBackupFiles(): void;
}

export function createBackupRoutes(app: FastifyInstance, deps: BackupRoutesDeps): BackupRoutesHandle {
const { hub, sourceLayer, liveStore, ttsStore, webdavConfig, userStoreOr503, markSourcesChanged, persistSourceCookies } = deps;

/* ------------------------------------------------------------------ *
 * 设置 → 数据备份：Legado 兼容 + 本仓完整（文件模式）
 * ------------------------------------------------------------------ */

/** 预检缓存：zip 上传一次，确认页复用；最多留 3 份，15 分钟过期 */
interface PendingBackup {
  bytes: Uint8Array;
  mode: 'legado' | 'full';
  password: string;
  expiresAt: number;
}
const pendingBackups = new Map<string, PendingBackup>();
const PENDING_BACKUP_TTL = 15 * 60 * 1000;

function putPendingBackup(bytes: Uint8Array, mode: 'legado' | 'full', password: string): string {
  const now = Date.now();
  for (const [k, v] of pendingBackups) if (v.expiresAt <= now) pendingBackups.delete(k);
  if (pendingBackups.size >= 3) {
    const oldest = [...pendingBackups.entries()].sort((a, b) => a[1].expiresAt - b[1].expiresAt)[0];
    if (oldest) pendingBackups.delete(oldest[0]);
  }
  const token = randomUUID();
  pendingBackups.set(token, { bytes, mode, password, expiresAt: now + PENDING_BACKUP_TTL });
  return token;
}

function takePendingBackup(token: string): PendingBackup {
  const hit = pendingBackups.get(token);
  if (!hit) throw new BackupError('TOKEN_EXPIRED', '预检已过期，请重新选择文件');
  if (hit.expiresAt <= Date.now()) {
    pendingBackups.delete(token);
    throw new BackupError('TOKEN_EXPIRED', '预检已过期，请重新选择文件');
  }
  return hit;
}

function sourceRuntimeList(): Array<{ id: string; kind: string; raw: Record<string, unknown> }> {
  /**
   * R117（F-25）：备份/恢复的比对要**完整 raw**（lite 版缺 `jsLib`/`ruleContent`）——
   * 拿 lite 去导出，产出的 `bookSource.json` 就是一份「规则残缺」的备份。
   * 备份是显式动作，逐条补水（1135 条 ≈ 百毫秒级）可以接受。
   */
  return hub.listSources().map((s) => ({
    id: s.id,
    kind: s.kind,
    raw: (hub.fullSource(s.id)?.raw ?? s.raw ?? {}) as Record<string, unknown>,
  }));
}

const importDeps = {
  sources: {
    list: sourceRuntimeList,
    importRows(rows: ImportRow[], opts: { dedupe: 'skip' | 'overwrite' }) {
      const res = hub.importRows(rows as never, { dedupe: opts.dedupe } as never) as unknown as {
        inserted: number;
        updated: number;
        skipped: number;
        failed: number;
        results: Array<{ ok: boolean; id?: string; action?: string }>;
      };
      for (const r of res.results) if (r.ok && r.id && r.action !== 'skipped') sourceLayer.remember(r.id);
      sourceLayer.persist();
      return res;
    },
    persist() {
      sourceLayer.persist();
    },
  },
  tts: ttsStore,
  setCookies: (id: string, cookie: string) => hub.setSourceCookies(id, cookie),
  setSourceVariable: (id: string, value: string) => hub.setSourceVariable(id, value),
  // `#914` 直播源恢复（与 WebDAV 恢复同一口径：按 url 合并）
  setLiveSources: (items: unknown[]) => {
    const r = liveStore.applyImported(items as ImportLiveRow[]);
    return r.added + r.updated;
  },
};

function backupErrorReply(reply: FastifyReply, e: unknown) {
  if (e instanceof BackupError) return reply.code(400).send({ error: e.code, detail: e.message });
  return reply.code(500).send({ error: 'BACKUP_FAILED', detail: e instanceof Error ? e.message : String(e) });
}

function registerWebdavBackup(): void {
/* ---------------- `#208` ④ 整库备份 / 恢复 ---------------- */

/** 列远端备份（最新的在前） */
app.get('/api/webdav/backups', async (_req, reply) => {
  try {
    return { backups: await listBackups(webdavConfig) } satisfies WebDavBackupsPayload;
  } catch (e) {
    return reply.code(502).send({ error: 'WEBDAV_LIST_FAILED', message: e instanceof Error ? e.message : String(e) });
  }
});

/**
 * 备份当前整库到 WebDAV。
 *
 * `#621`：Body 可带勾选内容与口令 ——
 * ```jsonc
 * { "options": ["bookshelf","annotations","rules","history","settings"], "password": "***" }
 * ```
 * 旧调用方式（`?chapters=1`、无 body）仍然有效：等价于「默认勾选 + 目录」。
 *
 * 文件名按上游格式 `backup<yyyy-MM-dd>.zip` ⇒ **同一天重复备份会覆盖**（与上游一致，
 * 上游也用日期做名；要留多份就手动改天或用设备名后缀）。
 */
app.post<{ Querystring: { chapters?: string }; Body: { options?: string[]; password?: string } | null }>(
  '/api/webdav/backup',
  async (req, reply) => {
    const store = await userStoreOr503(reply);
    if (!store) return;
    const body = (req.body ?? {}) as { options?: string[]; password?: string };
    // 勾选内容优先用 body 里的；没给 body 就退回旧的 `?chapters=1` 语义
    const options = Array.isArray(body.options)
      ? body.options
      : req.query.chapters === '1'
        ? [...defaultBackupOptions(), 'chapters']
        : undefined;
    try {
      const result = await uploadBackup(store, webdavConfig, {
        options,
        password: body.password ?? '',
        // 敏感项数据来自 hub（内存态 + 落盘）；这里不读文件，避免与 `#616` 的加密层打架
        cookies: () => hub.exportSourceCookies(),
        sourceVariables: () => hub.exportSourceVariables(),
        // `#914` 直播源随全量备份（Legado 兼容模式不带）
        liveSources: () => liveStore.list(),
      });
      // `B7` ④ 轮转：**只在成功写完一份新备份后**清旧的（删除不可逆，必须与写入绑定）。
      // 清理失败不影响备份成功的结论，单独回 `rotationError` 让界面提示。
      try {
        const rotation = await pruneBackups(webdavConfig, webdavConfig.backupKeepCount());
        return { ...result, rotation } satisfies WebDavBackupResult;
      } catch (e) {
        return { ...result, rotationError: e instanceof Error ? e.message : String(e) } satisfies WebDavBackupResult;
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // `#621`：勾了敏感项但没口令 ⇒ 400（这是**参数问题**，不是网盘问题），
      // 否则界面会提示「网盘挂了」，用户永远找不到原因
      const code = e instanceof BackupOptionError
        ? 400
        : /还没配置/.test(msg)
          ? 409
          : 502;
      return reply.code(code).send({
        error: e instanceof BackupOptionError ? e.code : 'WEBDAV_BACKUP_FAILED',
        message: msg,
      });
    }
  },
);

/**
 * 从远端备份恢复。**破坏性操作** ⇒ 必须带 `confirm=1`。
 *
 * ⚠️ 走的是**非累加**管线（`importSnapshot` 的 `overwrite`）—— 累加型导入不适合「恢复」：
 * 它会把旧记录再插一遍，而**删掉的东西回不来**。
 *
 * `#621`：Body 可带 `password`（备份里含加密的 Cookie/源变量时必需）。
 * `B7` ③：Body 可带 `mode: 'overwrite' | 'merge'`（默认 overwrite）。
 * 且恢复按备份声明的 `included` 裁剪 —— 备份里没带的内容**一个字段都不动**。
 */
app.post<{ Body: { name?: string; password?: string; mode?: string }; Querystring: { confirm?: string } }>(
  '/api/webdav/restore',
  async (req, reply) => {
    const store = await userStoreOr503(reply);
    if (!store) return;
    if (req.query.confirm !== '1') {
      return reply
        .code(400)
        .send({ error: 'CONFIRM_REQUIRED', message: '恢复会覆盖现有数据：请带 ?confirm=1 再调用（建议先备份一次）' });
    }
    const name = (req.body?.name ?? '').trim();
    if (!name) return reply.code(400).send({ error: 'NAME_REQUIRED', message: '要指定备份文件名（先用 /api/webdav/backups 列出来）' });
    const mode: RestoreMode = req.body?.mode === 'merge' ? 'merge' : 'overwrite';
    try {
      const r = await restoreBackup(store, webdavConfig, name, {
        password: req.body?.password ?? '',
        mode,
        // 写回登录态：必须先设 Cookie 再落盘，否则重启就回到「没登录」
        setCookies: (id, cookie) => hub.setSourceCookies(id, cookie),
        setSourceVariable: (id, value) => hub.setSourceVariable(id, value),
        // `#914` 直播源恢复：按 url 合并（不删本机多出来的源）
        setLiveSources: (items) => {
          const r = liveStore.applyImported(items as unknown as ImportLiveRow[]);
          return r.added + r.updated;
        },
      });
      if (r.cookiesRestored > 0) persistSourceCookies();
      return r satisfies WebDavRestoreResult;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // `#621`：口令问题也是 400 —— 用户改口令就能过，不该当成网盘故障
      const code =
        e instanceof BackupOptionError
          ? 400
          : /还没配置/.test(msg)
            ? 409
            : /不是备份文件|不是一份快照|不是合法 JSON/.test(msg)
              ? 400
              : 502;
      return reply.code(code).send({ error: e instanceof BackupOptionError ? e.code : 'WEBDAV_RESTORE_FAILED', message: msg });
    }
  },
);
}

function registerBackupOptions(): void {
/**
 * `#621` 可勾选的备份内容清单。
 *
 * 界面**不该自己写死**这份清单（写死等于第二份真相源，加一项忘一处就漏备份）⇒
 * 由服务端下发，界面照渲染；`unsupported` 也一起给，界面可以拿它解释
 * 「为什么没有『封面』这个勾选框」。
 */
app.get('/api/backup/options', async (): Promise<BackupOptionsPayload> => ({
  options: [...BACKUP_OPTIONS],
  defaultOn: [...defaultBackupOptions()],
  unsupported: [...UNSUPPORTED_BACKUP_OPTIONS],
}));
}

function registerBackupFiles(): void {
app.get('/api/backup/modes', async (): Promise<BackupModesPayload> => ({
  legado: { options: [...LEGADO_OPTIONS], defaultOn: LEGADO_OPTIONS.filter((o) => o.defaultOn).map((o) => o.id) },
  full: { options: [...FULL_OPTIONS], defaultOn: FULL_OPTIONS.filter((o) => o.defaultOn).map((o) => o.id) },
}));

/**
 * 预检：上传 zip（原始字节，`application/octet-stream`），只解析不写库。
 * 头 `x-backup-password`：Legado 的敏感条目 / 本仓完整备份的加密条目需要。
 * 查询 `options`：逗号分隔；缺省用各模式默认勾选。完整备份的默认勾选由包内实际内容推断。
 */
app.post<{ Querystring: { options?: string } }>(
  '/api/backup/inspect',
  // R23 SRV-08：备份 ZIP 体积大 ⇒ 备份链路单独抬到 64MB（全局默认 16MB）
  { bodyLimit: BODY_LIMIT_BULK },
  async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const bytes = req.body as Buffer | undefined;
  if (!bytes || !bytes.length) return reply.code(400).send({ error: 'EMPTY_BODY', detail: '备份文件是空的' });
  const password = String((req.headers['x-backup-password'] ?? '') as string);
  const picked = req.query.options ? req.query.options.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
  try {
    const kind = detectArchiveKind(readZip(bytes));
    const token = putPendingBackup(bytes, kind, password);
    if (kind === 'legado') {
      const archive = readLegadoArchive(bytes);
      const index = buildSourceIndex(sourceRuntimeList());
      const preview = await previewLegado(archive, picked, store, index, token);
      // `options` 对客户端一律是**字符串 id**（可直接回传给 apply）；元信息另放 `optionMeta`
      return {
        ...preview,
        token,
        format: 'legado',
        options: normalizeLegadoOptions(picked),
        optionMeta: preview.options,
      } satisfies BackupInspectResult;
    }
    const archive = readFullArchive(bytes, password);
    const preview = previewFull(archive, await store.listBooks());
    const options = picked && picked.length ? normalizeFullOptions(picked) : defaultFullRestoreOptions(archive);
    return {
      ...preview,
      token,
      format: 'full',
      options,
      optionMeta: [...FULL_OPTIONS],
      available: FULL_OPTIONS.filter((o) => fullOptionAvailable(o.id, archive)).map((o) => o.id),
      entries: [...readZip(bytes).entries()].map(([name, data]) => ({
        name: name.split(/[\\/]/).pop() ?? name,
        bytes: data.length,
      })),
    } satisfies BackupInspectResult;
  } catch (e) {
    return backupErrorReply(reply, e);
  }
});

function fullOptionAvailable(id: string, archive: ReturnType<typeof readFullArchive>): boolean {
  const snap = archive.snapshot;
  if (id === 'bookshelf') return !!(snap.books || snap.bookGroups || archive.legacy);
  if (id === 'chapters') return !!snap.chapters;
  if (id === 'annotations') return !!(snap.bookmarks || snap.highlights || snap.highlightRules || snap.bookMemos);
  if (id === 'rules') return !!(snap.replaceRules || snap.dictRules);
  if (id === 'history') return !!(snap.readRecords || snap.searchHistory);
  if (id === 'settings') return !!snap.prefs;
  if (id === 'sources') return !!(archive.sources?.bookSources.length || archive.sources?.rssSources.length);
  if (id === 'cmsSources') return !!archive.sources?.cmsSources.length;
  if (id === 'liveSources') return !!archive.liveSources?.length;
  if (id === 'tts') return !!archive.tts;
  if (id === 'cookies') return !!archive.cookies;
  if (id === 'sourceVariables') return !!archive.sourceVariables;
  return false;
}

/** 确认恢复：`{ token, options?, password? }` */
app.post<{ Body: { token?: string; options?: string[]; password?: string } }>(
  '/api/backup/apply',
  { bodyLimit: BODY_LIMIT_BULK },
  async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const token = String(req.body?.token ?? '');
  if (!token) return reply.code(400).send({ error: 'TOKEN_REQUIRED', detail: '缺少预检 token' });
  try {
    const pending = takePendingBackup(token);
    const password = req.body?.password ?? pending.password;
    if (pending.mode === 'legado') {
      const archive = readLegadoArchive(pending.bytes);
      const result = await applyLegado(archive, req.body?.options, store, importDeps, password);
      await sourceLayer.whenIdle();
      markSourcesChanged('Legado 备份恢复');
      pendingBackups.delete(token);
      return result;
    }
    const archive = readFullArchive(pending.bytes, password);
    const options = req.body?.options ?? defaultFullRestoreOptions(archive);
    const result = await applyFull(archive, options, store, importDeps);
    await sourceLayer.whenIdle();
    markSourcesChanged('完整备份恢复');
    pendingBackups.delete(token);
    return result;
  } catch (e) {
    return backupErrorReply(reply, e);
  }
});

/**
 * 导出 zip：`{ mode, options, password? }`。响应是 zip 字节，文件名在 `content-disposition`。
 */
app.post<{ Body: { mode?: string; options?: string[]; password?: string } }>(
  '/api/backup/export',
  { bodyLimit: BODY_LIMIT_BULK },
  async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const mode = req.body?.mode === 'full' ? 'full' : 'legado';
  const password = String(req.body?.password ?? '');
  try {
    if (mode === 'legado') {
      const out = await exportLegado(store, req.body?.options, buildSourceIndex(sourceRuntimeList()), ttsStore);
      return reply
        .header('content-type', 'application/zip')
        .header('content-disposition', `attachment; filename="legado-backup-${new Date().toISOString().slice(0, 10)}.zip"`)
        .header('x-backup-stats', encodeURIComponent(JSON.stringify({ stats: out.stats, warnings: out.warnings })))
        .send(Buffer.from(out.zip));
    }
    const out = await exportFull(
      store,
      req.body?.options,
      {
        sources: { list: sourceRuntimeList },
        tts: ttsStore,
        cookies: () => hub.exportSourceCookies(),
        sourceVariables: () => hub.exportSourceVariables(),
        liveSources: () => liveStore.list(),
      },
      password,
    );
    return reply
      .header('content-type', 'application/zip')
      .header('content-disposition', `attachment; filename="yuedu-full-backup-${new Date().toISOString().slice(0, 10)}.zip"`)
      .header('x-backup-stats', encodeURIComponent(JSON.stringify({ stats: out.stats, warnings: out.warnings })))
      .send(Buffer.from(out.zip));
  } catch (e) {
    return backupErrorReply(reply, e);
  }
});
}

return { registerWebdavBackup, registerBackupOptions, registerBackupFiles };
}
