/**
 * `#914` 直播源纳入备份 / 恢复链路。
 *
 * 两条链各自断言，且**互为对偶**：
 *  · 本仓全量备份（WebDAV `backup-build` / 文件模式 `exportFull`）**必须**带 `live-sources.json`；
 *  · Legado 兼容备份（`exportLegado`）**必须不带** —— Legado 没有直播源这个概念。
 *
 * 恢复用**真的** `createLiveStore` 落盘（`data/live-sources.json` 同形状），
 * 确认「备份 → 恢复 → 按 url 合并不重复、不覆盖本机独有的源」整条链成立。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openUserStore, type HttpResponse } from '@yuedu/core';
import { listZipEntries, readZip } from '@yuedu/facade';
import {
  LIVE_SOURCES_ENTRY,
  SNAPSHOT_ENTRY,
  buildBackup,
  defaultBackupOptions,
  readBackupArchive,
} from '../backup-build';
import { WebDavConfigStore } from '../webdav-sync';
import { buildBackupZip, restoreBackup } from '../webdav-backup';
import {
  FULL_LIVE_ENTRY,
  LEGADO_OPTIONS,
  applyFull,
  buildSourceIndex,
  defaultFullRestoreOptions,
  exportFull,
  exportLegado,
  previewFull,
  readFullArchive,
} from '../legado-backup';
import { createLiveStore } from '../live-store';

const NOW = new Date(2026, 11, 1, 12, 0, 0).getTime();
const dec = new TextDecoder();

const LIVE = [
  { id: 'live-a', name: '央视一套', url: 'https://a/live.m3u8', type: 0, group: '甲仓', ua: 'okhttp/3.12.0' },
  { id: 'live-b', name: '卫视', url: 'https://b/live.txt', type: 0, group: '乙仓', epg: 'https://epg/x' },
];

async function memStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'livebk-914-'));
  const { store } = await openUserStore({ dir, kind: 'json' });
  return store;
}

function tmpLiveStore(items: Array<Record<string, unknown>> = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-store-914-'));
  const store = createLiveStore(dir);
  if (items.length) store.applyImported(items as never);
  return store;
}

const CFG = {
  url: 'https://dav.example.com/dav',
  username: 'u',
  password: 'p',
  dir: 'legado',
  authEncoding: 'utf-8',
} as const;

/** 只够 `restoreBackup` 用的 GET 桩（下载一份固定的 zip） */
function stubGet(bytes: Uint8Array) {
  const http = {
    request: async (url: string): Promise<HttpResponse> => {
      const ab = new ArrayBuffer(bytes.length);
      new Uint8Array(ab).set(bytes);
      return { status: 200, headers: {}, body: ab, url };
    },
  };
  return { http };
}

/* ── WebDAV 全量备份（本仓） ─────────────────────────────────────── */

test('#914 WebDAV 全量备份默认包含直播源；条目是明文、报告与实际一致', async () => {
  assert.equal(defaultBackupOptions().has('liveSources'), true, '默认勾选（全量备份要带上）');
  const store = await memStore();
  const r = await buildBackup(store, ['liveSources'], { now: NOW, liveSources: () => LIVE });

  const entry = r.entries.find((e) => e.name === LIVE_SOURCES_ENTRY);
  assert.ok(entry, 'zip 里必须有 live-sources.json');
  assert.equal(entry.encrypted, false, '直播源不是敏感项，明文存放');
  assert.equal(r.liveSources, 2);
  assert.deepEqual(
    listZipEntries(r.zip).map((e) => e.name),
    r.entries.map((e) => e.name),
    'entries 报告不是编的',
  );

  const read = readBackupArchive(r.zip);
  assert.equal(read.liveSources?.length, 2);
  assert.equal(read.liveSources?.[0]?.['url'], 'https://a/live.m3u8');
});

test('#914 WebDAV 恢复：直播源按 url 合并写回（本机独有的源不动）', async () => {
  const src = await memStore();
  const { zip } = await buildBackupZip(src, { options: ['liveSources'], now: NOW, liveSources: () => LIVE });

  // 目标库已有一条同名 url（旧名字）和一条本机独有的源
  const live = tmpLiveStore([
    { name: '央视旧名', url: 'https://a/live.m3u8', type: 0 },
    { name: '本机独有', url: 'https://c/local.m3u8', type: 0 },
  ]);
  const cfg = new WebDavConfigStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'livecfg-914-')), 'webdav.json'));
  cfg.put({ ...CFG });

  const r = await restoreBackup(await memStore(), cfg, 'backup2026-12-01.zip', {
    ...stubGet(zip),
    setLiveSources: (items) => {
      const res = live.applyImported(items as never);
      return res.added + res.updated;
    },
  });
  assert.equal(r.liveSourcesRestored, 2, '一条更新 + 一条新增');
  const byUrl = new Map(live.list().map((s) => [s.url, s]));
  assert.equal(byUrl.get('https://a/live.m3u8')?.name, '央视一套', '同 url 被备份里的新值更新');
  assert.ok(byUrl.get('https://b/live.txt'), '备份里的新源写进来了');
  assert.ok(byUrl.get('https://c/local.m3u8'), '本机独有的源没被删');
  assert.equal(live.list().length, 3, '按 url 合并不重复');
});

test('#914 WebDAV 恢复：宿主没注入写回能力 ⇒ 明确警告（不静默丢弃）', async () => {
  const src = await memStore();
  const { zip } = await buildBackupZip(src, { options: ['liveSources'], now: NOW, liveSources: () => LIVE });
  const cfg = new WebDavConfigStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'livecfg-914b-')), 'webdav.json'));
  cfg.put({ ...CFG });

  const r = await restoreBackup(await memStore(), cfg, 'backup2026-12-01.zip', stubGet(zip));
  assert.equal(r.liveSourcesRestored, 0);
  assert.ok(r.warnings.some((w) => w.includes('直播源')), `应有警告：${r.warnings.join('；')}`);
});

/* ── 文件模式：本仓完整备份 ─────────────────────────────────────── */

test('#914 文件模式完整备份包含直播源：导出 → 预检 → 恢复', async () => {
  const out = await exportFull(
    await memStore(),
    ['liveSources'],
    { sources: { list: () => [] }, liveSources: () => LIVE },
    '',
    NOW,
  );
  assert.ok(out.entries.some((e) => e.name === FULL_LIVE_ENTRY), 'zip 里必须有 live-sources.json');
  assert.equal(out.stats['liveSources'], 2);

  const archive = readFullArchive(out.zip);
  assert.equal(archive.liveSources?.length, 2);
  assert.ok(defaultFullRestoreOptions(archive).includes('liveSources'), '恢复默认勾选按包内实际内容推断');
  assert.equal(previewFull(archive, []).stats.liveSources, 2);

  const live = tmpLiveStore();
  const r = await applyFull(archive, ['liveSources'], await memStore(), {
    sources: {
      list: () => [],
      importRows: () => ({ inserted: 0, updated: 0, skipped: 0, failed: 0, results: [] }),
      persist: () => {},
    },
    setLiveSources: (items) => {
      const res = live.applyImported(items as never);
      return res.added + res.updated;
    },
  });
  assert.equal(r['liveSourcesRestored'], 2);
  assert.equal(live.list().length, 2);
});

/* ── 对偶：Legado 兼容备份不带直播源 ─────────────────────────────── */

test('#914 Legado 兼容备份不包含直播源（选项与产物都没有）', async () => {
  assert.equal(
    LEGADO_OPTIONS.some((o) => o.id === 'liveSources'),
    false,
    'Legado 兼容模式不提供「直播源」勾选项',
  );
  const out = await exportLegado(await memStore(), ['bookshelf'], buildSourceIndex([]), undefined, NOW);
  assert.equal(
    listZipEntries(out.zip).some((e) => e.name === FULL_LIVE_ENTRY),
    false,
    'Legado 兼容 zip 里不该有 live-sources.json',
  );
  assert.equal(
    [...readZip(out.zip).keys()].some((n) => n.endsWith('live-sources.json')),
    false,
  );
  assert.ok(out.entries.every((e) => e.name !== SNAPSHOT_ENTRY), 'Legado 模式本来就不写本仓快照');
});

test('#914 坏直播源条目被丢弃，不拖垮整份备份；缺直播源条目时恢复不动本机', async () => {
  const store = await memStore();
  const dirty = [...LIVE, { name: '坏', url: 'file:///etc/passwd' }, null, 'x'];
  const r = await buildBackup(store, ['liveSources'], { now: NOW, liveSources: () => dirty });
  assert.equal(r.liveSources, 2, '非 http(s) / 非对象条目被过滤');
  const read = readBackupArchive(r.zip);
  assert.equal(read.liveSources?.length, 2);

  const live = tmpLiveStore([{ name: '本机', url: 'https://keep/1.m3u8', type: 0 }]);
  const cfg = new WebDavConfigStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'livecfg-914c-')), 'webdav.json'));
  cfg.put({ ...CFG });
  // 一份不带 live-sources.json 的旧备份（只有快照）
  const old = await buildBackupZip(await memStore(), { now: NOW });
  const rr = await restoreBackup(await memStore(), cfg, 'backup2026-12-01.zip', {
    ...stubGet(old.zip),
    setLiveSources: (items) => {
      const res = live.applyImported(items as never);
      return res.added + res.updated;
    },
  });
  assert.equal(rr.liveSourcesRestored, 0);
  assert.equal(live.list().length, 1, '旧备份没有直播源 ⇒ 本机原样保留');
  assert.equal(dec.decode(readZip(r.zip).get(LIVE_SOURCES_ENTRY)!).includes('file://'), false);
});
