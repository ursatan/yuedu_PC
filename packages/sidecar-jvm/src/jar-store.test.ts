/**
 * jar 远程获取用例（`#891` D-S5）。
 *
 * 覆盖三件容易写错的事：字段三形态解析、md5 校验（不匹配必须拒）、
 * 「下了一半的 jar」不能成为缓存命中。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createJarStore, parseJarRef } from './jar-store';

const md5 = (s: string): string => createHash('md5').update(s).digest('hex');

test('parseJarRef：三种形态（远程 / 本地路径 / 本地包）', () => {
  assert.deepEqual(parseJarRef('https://x/a.jar'), {
    url: 'https://x/a.jar', kind: 'remote', raw: 'https://x/a.jar',
  });

  const withMd5 = parseJarRef('https://x/a.jar;md5;ABC123');
  assert.equal(withMd5.url, 'https://x/a.jar');
  assert.equal(withMd5.md5, 'abc123', 'md5 统一小写');

  // 查询串要去掉（`?inline=false` 是 TVBox 的下载开关，不是资源标识）
  assert.equal(parseJarRef('https://x/xzy.jar?inline=false').url, 'https://x/xzy.jar');

  assert.equal(parseJarRef('clan://TVBox/jar/s.jar').kind, 'clan');
  assert.equal(parseJarRef('C:\\jars\\s.jar').kind, 'local');
});

test('远程下载 + 缓存命中（第二次不再请求）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jar-store-'));
  try {
    let calls = 0;
    const store = createJarStore({
      dir: join(dir, 'jars'),
      fetchBytes: async () => { calls += 1; return Buffer.from('JAR-BYTES'); },
    });
    const a = await store.ensure('https://x/a.jar');
    assert.equal(a.from, 'download');
    assert.equal(existsSync(a.path), true);
    const b = await store.ensure('https://x/a.jar');
    assert.equal(b.from, 'cache');
    assert.equal(calls, 1);
    assert.equal(store.size(), 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('md5 校验：匹配才落盘，不匹配报错且不留缓存', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jar-store-md5-'));
  try {
    const body = Buffer.from('GOOD');
    const good = md5('GOOD');
    const store = createJarStore({ dir: join(dir, 'jars'), fetchBytes: async () => body });

    const ok = await store.ensure(`https://x/a.jar;md5;${good}`);
    assert.equal(ok.from, 'download');

    await assert.rejects(
      store.ensure('https://x/b.jar;md5;deadbeef'),
      /md5 不匹配/,
    );
    assert.equal(store.cached('https://x/b.jar;md5;deadbeef'), undefined, '校验失败不能留缓存');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('同 md5 不同 URL 共享同一份缓存（跨仓互抄同一 jar 的常见形态）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jar-store-share-'));
  try {
    let calls = 0;
    const h = md5('SAME');
    const store = createJarStore({
      dir: join(dir, 'jars'),
      fetchBytes: async () => { calls += 1; return Buffer.from('SAME'); },
    });
    await store.ensure(`https://a/x.jar;md5;${h}`);
    const second = await store.ensure(`https://b/y.jar;md5;${h}`);
    assert.equal(second.from, 'cache');
    assert.equal(calls, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('本地路径：直接返回，不下载', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jar-store-local-'));
  try {
    const p = join(dir, 's.jar');
    writeFileSync(p, 'LOCAL');
    const store = createJarStore({ dir: join(dir, 'jars'), fetchBytes: async () => { throw new Error('不该下载'); } });
    const r = await store.ensure(p);
    assert.equal(r.from, 'local');
    assert.equal(r.path, p);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('clan:// 给出可执行指引而不是含糊失败', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jar-store-clan-'));
  try {
    const store = createJarStore({ dir: join(dir, 'jars') });
    await assert.rejects(store.ensure('clan://TVBox/jar/s.jar'), /本地包/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
