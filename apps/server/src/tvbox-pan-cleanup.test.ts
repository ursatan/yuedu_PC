/**
 * `#912` 网盘 `/TV` 临时文件清理：两盘走同一套时间窗/保最新策略。
 *
 * 全部用 mock fetch（不碰真实网盘）：只验证 URL/参数形状与「该删/该留」的判据。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { cleanupPanWorkspace, cleanupPanWorkspaces, DEFAULT_MIN_AGE_MS } from './tvbox-pan-cleanup';
import { saveTvboxCookies } from './tvbox-cookies';

const NOW = 1_800_000_000_000;
const HOUR = 60 * 60 * 1000;

function tempDir(byPan: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pan-cleanup-'));
  saveTvboxCookies(dir, { global: '', bySite: {}, byPan });
  return dir;
}

interface Call {
  url: string;
  init?: Record<string, unknown>;
}

function mockFetch(routes: Array<{ match: (url: string) => boolean; body: unknown }>): { fetchImpl: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init?: Record<string, unknown>) => {
    calls.push({ url, init });
    const hit = routes.find((r) => r.match(String(url)));
    if (!hit) return { ok: false, status: 404, text: async () => '' };
    return { ok: true, status: 200, text: async () => JSON.stringify(hit.body) };
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

test('夸克：只删「超时间窗 + 非最新」的视频，/TV 之外的目录不碰', async () => {
  const dir = tempDir({ quark: 'Q=1' });
  const { fetchImpl, calls } = mockFetch([
    { match: (u) => u.includes('/file/sort') && u.includes('pdir_fid=0'), body: { code: 0, data: { list: [{ file_name: 'TV', dir: true, fid: 'tvid' }, { file_name: '其它', dir: true, fid: 'x' }] } } },
    {
      match: (u) => u.includes('pdir_fid=tvid'),
      body: {
        code: 0,
        data: {
          list: [
            { file_name: 'old1.mkv', fid: 'f1', updated_at: NOW - 2 * HOUR },
            { file_name: 'old2.mp4', fid: 'f2', updated_at: NOW - 3 * HOUR },
            { file_name: 'new.mkv', fid: 'f3', updated_at: NOW - 60_000 },
            { file_name: '说明.txt', fid: 'f4', updated_at: NOW - 5 * HOUR },
          ],
        },
      },
    },
    { match: (u) => u.includes('/file/delete'), body: { code: 0 } },
  ]);

  const r = await cleanupPanWorkspace('quark', { dataDir: dir, fetchImpl, now: NOW });
  assert.equal(r.ok, true);
  assert.equal(r.scanned, 3, 'scanned 只数视频');
  assert.deepEqual(r.deleted.sort(), ['old1.mkv', 'old2.mp4']);
  const del = calls.find((c) => c.url.includes('/file/delete'));
  assert.ok(del, '必须调用 file/delete');
  assert.deepEqual(JSON.parse(String(del?.init?.body)).filelist.sort(), ['f1', 'f2']);
  assert.equal(JSON.parse(String(del?.init?.body)).action_type, 2);
});

test('夸克：全部超时间窗时仍保留最新一个（避免刚播完就删）', async () => {
  const dir = tempDir({ quark: 'Q=1' });
  const { fetchImpl } = mockFetch([
    { match: (u) => u.includes('pdir_fid=0'), body: { code: 0, data: { list: [{ file_name: 'TV', dir: true, fid: 'tvid' }] } } },
    {
      match: (u) => u.includes('pdir_fid=tvid'),
      body: {
        code: 0,
        data: {
          list: [
            { file_name: 'a.mkv', fid: 'a', updated_at: NOW - 10 * HOUR },
            { file_name: 'b.mkv', fid: 'b', updated_at: NOW - 9 * HOUR },
          ],
        },
      },
    },
    { match: (u) => u.includes('/file/delete'), body: { code: 0 } },
  ]);
  const r = await cleanupPanWorkspace('quark', { dataDir: dir, fetchImpl, now: NOW });
  assert.deepEqual(r.deleted, ['a.mkv'], '最新的 b.mkv 必须留下');
  assert.equal(r.skipped, 1);
});

test('夸克：dryRun 只报告不删除', async () => {
  const dir = tempDir({ quark: 'Q=1' });
  const { fetchImpl, calls } = mockFetch([
    { match: (u) => u.includes('pdir_fid=0'), body: { code: 0, data: { list: [{ file_name: 'TV', dir: true, fid: 'tvid' }] } } },
    { match: (u) => u.includes('pdir_fid=tvid'), body: { code: 0, data: { list: [{ file_name: 'x.mkv', fid: 'x', updated_at: NOW - 2 * HOUR }, { file_name: 'y.mkv', fid: 'y', updated_at: NOW - 60_000 }] } } },
  ]);
  const r = await cleanupPanWorkspace('quark', { dataDir: dir, fetchImpl, now: NOW, dryRun: true });
  assert.deepEqual(r.deleted, ['x.mkv']);
  assert.equal(calls.some((c) => c.url.includes('/file/delete')), false);
});

test('百度：先取 bdstoken，再按 /TV 路径 filemanager?opera=delete', async () => {
  const dir = tempDir({ baidu: 'BDUSS=1' });
  const { fetchImpl, calls } = mockFetch([
    { match: (u) => u.includes('/api/gettemplatevariable'), body: { errno: 0, result: { bdstoken: 'TOK' } } },
    {
      match: (u) => u.includes('/api/list'),
      body: {
        errno: 0,
        list: [
          { server_filename: 'old.mkv', isdir: 0, server_mtime: (NOW - 2 * HOUR) / 1000 },
          { server_filename: 'new.mp4', isdir: 0, server_mtime: (NOW - 60_000) / 1000 },
          { server_filename: '子目录', isdir: 1, server_mtime: (NOW - 5 * HOUR) / 1000 },
        ],
      },
    },
    { match: (u) => u.includes('/api/filemanager'), body: { errno: 0 } },
  ]);

  const r = await cleanupPanWorkspace('baidu', { dataDir: dir, fetchImpl, now: NOW });
  assert.equal(r.ok, true);
  assert.deepEqual(r.deleted, ['old.mkv']);
  const del = calls.find((c) => c.url.includes('/api/filemanager'));
  assert.ok(del, '必须调用 filemanager');
  assert.ok(del?.url.includes('opera=delete'));
  const body = new URLSearchParams(String(del?.init?.body));
  assert.deepEqual(JSON.parse(String(body.get('filelist'))), ['/TV/old.mkv']);
});

test('没有 cookie 的平台直接跳过（不发请求）', async () => {
  const dir = tempDir({ quark: 'Q=1' });
  const { fetchImpl, calls } = mockFetch([]);
  const r = await cleanupPanWorkspace('baidu', { dataDir: dir, fetchImpl, now: NOW });
  assert.equal(r.noCookie, true);
  assert.equal(calls.length, 0);
});

test('删除接口报错：不抛异常，如实回报 ok=false', async () => {
  const dir = tempDir({ quark: 'Q=1' });
  const { fetchImpl } = mockFetch([
    { match: (u) => u.includes('pdir_fid=0'), body: { code: 0, data: { list: [{ file_name: 'TV', dir: true, fid: 'tvid' }] } } },
    { match: (u) => u.includes('pdir_fid=tvid'), body: { code: 0, data: { list: [{ file_name: 'x.mkv', fid: 'x', updated_at: NOW - 2 * HOUR }, { file_name: 'y.mkv', fid: 'y', updated_at: NOW - 60_000 }] } } },
    { match: (u) => u.includes('/file/delete'), body: { code: 32003 } },
  ]);
  const r = await cleanupPanWorkspace('quark', { dataDir: dir, fetchImpl, now: NOW });
  assert.equal(r.ok, false);
  assert.deepEqual(r.deleted, []);
  assert.match(String(r.error), /32003/);
});

test('cleanupPanWorkspaces("all")：只清理有 cookie 的平台', async () => {
  const dir = tempDir({ quark: 'Q=1' });
  const { fetchImpl } = mockFetch([
    { match: (u) => u.includes('pdir_fid=0'), body: { code: 0, data: { list: [] } } },
  ]);
  const rs = await cleanupPanWorkspaces('all', { dataDir: dir, fetchImpl, now: NOW, minAgeMs: DEFAULT_MIN_AGE_MS });
  assert.equal(rs.length, 3);
  assert.deepEqual(rs.map((r) => r.noCookie === true), [false, true, true]);
});
