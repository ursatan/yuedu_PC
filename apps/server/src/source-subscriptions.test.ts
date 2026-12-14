/**
 * 源订阅地址簿用例（`#891` B3 扩展）。
 *
 * 最重要的一条是**老数据零迁移**：以前只有 6 个字段的订阅，读写一圈后不能多出/丢失字段，
 * 也不能因为新字段缺失而整条被丢掉。
 */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createSourceSubsStore } from './source-subscriptions';

function withStore(fn: (s: ReturnType<typeof createSourceSubsStore>) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'subs-'));
  try {
    fn(createSourceSubsStore(dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('老数据（6 字段）零迁移：读写一圈字段不变', () => {
  withStore((s) => {
    const old = [{
      id: 'sub-1', name: '我的订阅', url: 'https://a.example/api.json',
      format: 'auto', createdAt: 1000, updatedAt: 2000,
    }];
    const out = s.replace(old);
    assert.deepEqual(out[0], old[0]);
  });
});

test('新增字段：dialect/scope/parentId/root/triage 原样保留', () => {
  withStore((s) => {
    const out = s.replace([{
      id: 'p', name: '父仓', url: 'https://a.example/index.json', format: 'tvbox',
      createdAt: 1, updatedAt: 2,
      dialect: 'tvbox', scope: 'multi',
      triage: { total: 10, cms: 2, js: 1, py: 0, jar: 7, local: 0, unknown: 0, ready: 2 },
    }, {
      id: 'c', name: '子配置', url: 'https://a.example/api.json', format: 'tvbox',
      createdAt: 1, updatedAt: 0,
      dialect: 'tvbox', scope: 'single', parentId: 'p', root: 'clan://localhost/TVBox',
    }]);
    assert.equal(out[0]?.dialect, 'tvbox');
    assert.equal(out[0]?.scope, 'multi');
    assert.equal(out[0]?.triage?.jar, 7);
    assert.equal(out[1]?.parentId, 'p');
    assert.equal(out[1]?.root, 'clan://localhost/TVBox');
    // 落盘重启后还在
    assert.equal(createSourceSubsStore(s.file.replace('source-subscriptions.json', '')).list()[0]?.scope, 'multi');
  });
});

test('非法 scope / dialect 被丢弃，不污染地址簿', () => {
  withStore((s) => {
    const out = s.replace([{
      id: 'x', name: 'X', url: 'https://a.example/x.json', format: 'tvbox',
      createdAt: 1, updatedAt: 0,
      scope: 'bogus' as never, dialect: 'hiker' as never,
    }]);
    assert.equal(out[0]?.scope, undefined);
    assert.equal(out[0]?.dialect, undefined);
  });
});

test('triage 形状不全 ⇒ 视为未提供，而不是存半个对象', () => {
  withStore((s) => {
    const out = s.replace([{
      id: 'x', name: 'X', url: 'https://a.example/x.json', format: 'auto',
      createdAt: 1, updatedAt: 0,
      triage: { total: 10, cms: 2 } as never,
    }]);
    assert.equal(out[0]?.triage, undefined);
  });
});

test('tvbox / rss 格式合法（此前 FORMATS 只有三种，rss 会被悄悄降级成 auto）', () => {
  withStore((s) => {
    const out = s.replace([
      { id: 't', name: 'T', url: 'https://a.example/t.json', format: 'tvbox', createdAt: 1, updatedAt: 0 },
      { id: 'r', name: 'R', url: 'https://a.example/r.json', format: 'rss', createdAt: 1, updatedAt: 0 },
    ]);
    assert.equal(out[0]?.format, 'tvbox');
    assert.equal(out[1]?.format, 'rss');
  });
});
