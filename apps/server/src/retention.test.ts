/**
 * R61（B4）**保留期清扫**的行为锁（真实临时目录，不 mock fs）。
 *
 * 四条判据：
 *  ① 按 mtime 判：日志 >7 天删、7 天内留；缓存 >90 天删、90 天内留；
 *  ② 只动四类目录：`yuedu.db` / `vault.key` / `server.pid` 这类根文件**一个都不能少**；
 *  ③ 每轮写一行审计（`logs/audit-YYYY-MM.jsonl`），dryRun 也要能看「将会删多少」但不真删、不写审计；
 *  ④ 目录不存在不报错（首次启动 `data/` 是空的）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_CACHE_DAYS,
  DEFAULT_LOG_DAYS,
  daysFromEnv,
  retentionConfigFromEnv,
  sweepRetention,
} from './retention';

const DAY = 86_400_000;

function mk(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-retention-'));
}

function write(dir: string, rel: string, text: string, ageDays: number, now: number): string {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text, 'utf8');
  const t = (now - ageDays * DAY) / 1000;
  fs.utimesSync(p, t, t);
  return p;
}

test('① 默认口径：日志 7 天、缓存 90 天；只删过期，保留期内不动', async () => {
  const now = Date.parse('2026-12-22T00:00:00Z');
  const dir = mk();
  const oldLog = write(dir, 'logs/crash-old.log', 'x', 10, now);
  const freshLog = write(dir, 'logs/crash-new.log', 'y', 1, now);
  const oldCache = write(dir, 'cache/a/b.bin', 'zz', 120, now);
  const freshCache = write(dir, 'cache/a/c.bin', 'ww', 10, now);
  const oldBlob = write(dir, 'blobs/ab/cdef', 'vvv', 200, now);
  const freshAudio = write(dir, 'audio-cache/x.mp3', 'uuuu', 5, now);

  const r = await sweepRetention({ dataDir: dir, now });
  assert.equal(DEFAULT_LOG_DAYS, 7);
  assert.equal(DEFAULT_CACHE_DAYS, 90);
  assert.equal(r.logDays, 7);
  assert.equal(r.cacheDays, 90);
  assert.equal(r.deleted, 3, `应删 3 个（日志 1 + 缓存 1 + blob 1），实际 ${JSON.stringify(r.byDir)}`);
  assert.ok(r.bytes > 0);
  assert.equal(fs.existsSync(oldLog), false);
  assert.equal(fs.existsSync(oldCache), false);
  assert.equal(fs.existsSync(oldBlob), false);
  assert.equal(fs.existsSync(freshLog), true, '保留期内不许删');
  assert.equal(fs.existsSync(freshCache), true);
  assert.equal(fs.existsSync(freshAudio), true);
  // 变空的子目录顺手清掉（`cache/a` 下还有 c.bin ⇒ 保留）
  assert.equal(fs.existsSync(path.join(dir, 'cache/a')), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('② 只动四类目录：根上的 db / 凭据 / pid 一个都不能少', async () => {
  const now = Date.now();
  const dir = mk();
  write(dir, 'yuedu.db', 'db', 400, now);
  write(dir, 'vault.key', 'k', 400, now);
  write(dir, 'server.pid', '{}', 400, now);
  write(dir, 'doctor-patrol.json', '{}', 400, now);
  write(dir, 'tvbox-packages/p1/a.txt', 'a', 400, now);
  write(dir, 'logs/old.log', 'l', 30, now);

  const r = await sweepRetention({ dataDir: dir, now });
  assert.equal(r.deleted, 1, '只有 logs/old.log 该被删');
  for (const rel of ['yuedu.db', 'vault.key', 'server.pid', 'doctor-patrol.json', 'tvbox-packages/p1/a.txt']) {
    assert.equal(fs.existsSync(path.join(dir, rel)), true, `${rel} 不在保留期范围内，绝不能被删`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('③ 每轮写一行审计；dryRun 只统计、不删、不写审计', async () => {
  const now = Date.parse('2026-12-22T00:00:00Z');
  const dir = mk();
  write(dir, 'logs/old.log', 'abc', 30, now);

  const dry = await sweepRetention({ dataDir: dir, now, dryRun: true });
  assert.equal(dry.deleted, 1);
  assert.equal(fs.existsSync(path.join(dir, 'logs/old.log')), true, 'dryRun 不许删');
  assert.equal(fs.existsSync(path.join(dir, dry.auditFile)), false, 'dryRun 不写审计');

  const real = await sweepRetention({ dataDir: dir, now });
  assert.equal(real.deleted, 1);
  const audit = path.join(dir, real.auditFile);
  assert.equal(fs.existsSync(audit), true, '必须留下审计行');
  const lines = fs.readFileSync(audit, 'utf8').trim().split('\n');
  assert.equal(lines.length, 1);
  const row = JSON.parse(lines[0]!) as { action: string; deleted: number; logDays: number; cacheDays: number };
  assert.equal(row.action, 'retention');
  assert.equal(row.deleted, 1);
  assert.equal(row.logDays, 7);
  assert.equal(row.cacheDays, 90);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('④ 目录不存在不报错；env 覆盖与关闭开关生效', async () => {
  const dir = mk(); // 什么目录都没建
  const r = await sweepRetention({ dataDir: dir, now: Date.now() });
  assert.equal(r.ok, true);
  assert.equal(r.deleted, 0);
  assert.equal(r.scanned, 0);

  assert.equal(daysFromEnv(undefined, 7), 7);
  assert.equal(daysFromEnv('abc', 7), 7, '非法值回落默认');
  assert.equal(daysFromEnv('0', 7), 0, '0 是合法值（全清）');
  const cfg = retentionConfigFromEnv({ YUEDU_LOG_RETENTION_DAYS: '3', YUEDU_CACHE_RETENTION_DAYS: '30' } as NodeJS.ProcessEnv);
  assert.deepEqual(cfg, { enabled: true, logDays: 3, cacheDays: 30 });
  assert.equal(retentionConfigFromEnv({ YUEDU_RETENTION: '0' } as NodeJS.ProcessEnv).enabled, false);
  fs.rmSync(dir, { recursive: true, force: true });
});
