/**
 * `#918` TVBox 订阅链接用例。
 *
 * 重点锁三件事：本地 `clan://` / `file://` 能落到 `data/TVBox`；
 * 多仓自动拆成单仓（相对子仓按父清单位置补全）；重复地址按地址去重。
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { test } from 'node:test';

import {
  autoTvboxSubName,
  createTvboxSubsStore,
  previewTvboxSubscriptions,
  resolveTvboxSubscription,
  type ResolveTvboxSubsDeps,
} from './tvbox-subscriptions';

async function withTmp(fn: (dir: string) => void | Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'tvbox-subs-'));
  try {
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function write(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, 'utf8');
}

function fixedFetch(text: string): ResolveTvboxSubsDeps['fetchText'] {
  return async () => ({ ok: true, text });
}

test('地址簿允许 clan:// / file:// / http(s)，并落盘重读', async () => {
  await withTmp((dir) => {
    const s = createTvboxSubsStore(dir);
    const out = s.replace([
      { id: 'a', name: '本地', url: 'clan://localhost/TVBox/lib/a.json', createdAt: 1, updatedAt: 0 },
      { id: 'b', name: '文件', url: 'file://TVBox/lib/b.json', createdAt: 2, updatedAt: 0 },
      { id: 'c', name: '在线', url: 'https://a.example/api.json', createdAt: 3, updatedAt: 0 },
    ]);
    assert.equal(out.length, 3);
    const again = createTvboxSubsStore(dir).list();
    assert.deepEqual(again.map((x) => x.url), [
      'clan://localhost/TVBox/lib/a.json',
      'file://TVBox/lib/b.json',
      'https://a.example/api.json',
    ]);
  });
});

test('非法地址整批拒绝（不静默丢条目）', async () => {
  await withTmp((dir) => {
    const s = createTvboxSubsStore(dir);
    assert.throws(
      () => s.replace([{ id: 'x', name: 'X', url: 'ftp://a/x.json', createdAt: 1, updatedAt: 0 }]),
      /http\(s\)/,
    );
  });
});

test('merge 按地址去重；名称不同算更新，名称相同算跳过', async () => {
  await withTmp((dir) => {
    const s = createTvboxSubsStore(dir);
    const first = s.merge([
      { name: 'A', url: 'https://a.example/a.json' },
      { name: 'B', url: 'https://a.example/b.json' },
    ]);
    assert.equal(first.added, 2);
    const second = s.merge([
      { name: 'A 改名', url: 'https://a.example/a.json' },
      { name: 'B', url: 'https://a.example/b.json' },
      { name: 'C', url: 'https://a.example/c.json' },
    ]);
    assert.equal(second.added, 1);
    assert.equal(second.updated, 1);
    assert.equal(second.skipped, 1);
    assert.equal(second.items.length, 3);
    assert.equal(second.items.find((x) => x.url.endsWith('/a.json'))?.name, 'A 改名');
  });
});

test('预览判定：地址不存在=新增，名称变了=更新，名称相同=重复', async () => {
  await withTmp((dir) => {
    const s = createTvboxSubsStore(dir);
    s.merge([
      { name: 'A', url: 'https://a.example/a.json' },
      { name: 'B', url: 'https://a.example/b.json' },
    ]);
    const p = previewTvboxSubscriptions(
      [
        { name: 'A', url: 'https://a.example/a.json' },
        { name: 'B 改名', url: 'https://a.example/b.json' },
        { name: 'C', url: 'https://a.example/c.json' },
      ],
      s.list(),
    );
    assert.deepEqual(p.map((x) => x.verdict), ['dup', 'update', 'new']);
    assert.ok(p[1]?.existingId);
  });
});

test('只提交勾中的候选；未勾选计 skipped', async () => {
  await withTmp((dir) => {
    const s = createTvboxSubsStore(dir);
    const r = s.merge(
      [
        { name: 'A', url: 'https://a.example/a.json' },
        { name: 'B', url: 'https://a.example/b.json' },
      ],
      [1],
    );
    assert.equal(r.added, 1);
    assert.equal(r.skipped, 1);
    assert.deepEqual(r.items.map((x) => x.name), ['B']);
  });
});

test('远程多仓：相对子仓按父地址补全，本地子仓按 TVBox 根校验', async () => {
  await withTmp(async (dir) => {
    const root = join(dir, 'TVBox');
    write(join(root, 'lib', 'b.json'), '{"sites":[]}');
    const text = JSON.stringify({
      urls: [
        { url: './a.json', name: 'A 线路' },
        { url: 'clan://localhost/TVBox/lib/b.json', name: 'B 线路' },
        { url: 'clan://localhost/TVBox/lib/missing.json', name: '坏线路' },
      ],
    });
    return resolveTvboxSubscription(
      { name: '应被忽略', url: 'https://repo.test/index.json' },
      { root, fetchText: fixedFetch(text) },
    ).then((r) => {
      assert.equal(r.ok, true);
      if (!r.ok) return;
      assert.equal(r.kind, 'multi');
      assert.deepEqual(r.entries.map((x) => x.url), [
        'https://repo.test/a.json',
        'clan://localhost/TVBox/lib/b.json',
      ]);
      assert.equal(r.entries[0]?.name, 'A 线路');
      assert.match(r.warnings.join('；'), /missing\.json/);
    });
  });
});

test('本地多仓：相对子仓落成 clan://TVBox 地址（仍可编辑）', async () => {
  await withTmp(async (dir) => {
    const root = join(dir, 'TVBox');
    write(join(root, 'lib', 'main.json'), JSON.stringify({
      urls: [
        { url: './a.json', name: 'A' },
        { url: '../Hk/b.json', name: 'B' },
      ],
    }));
    write(join(root, 'lib', 'a.json'), '{"sites":[]}');
    write(join(root, 'Hk', 'b.json'), '{"sites":[]}');
    const r = await resolveTvboxSubscription(
      { name: '', url: 'clan://localhost/TVBox/lib/main.json' },
      { root, fetchText: fixedFetch('') },
    );
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.kind, 'multi');
    assert.deepEqual(r.entries.map((x) => x.url), [
      'clan://localhost/TVBox/lib/a.json',
      'clan://localhost/TVBox/Hk/b.json',
    ]);
  });
});

test('单仓/线路使用输入名称；本地 file:// 能定位到 data/TVBox', async () => {
  await withTmp(async (dir) => {
    const root = join(dir, 'TVBox');
    write(join(root, 'lib', 'x.json'), '{"sites":[]}');
    const r = await resolveTvboxSubscription(
      { name: '我的单仓', url: 'file://TVBox/lib/x.json' },
      { root, fetchText: fixedFetch('') },
    );
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.kind, 'single');
    assert.deepEqual(r.entries, [{ name: '我的单仓', url: 'file://TVBox/lib/x.json' }]);
  });
});

test('本地地址找不到文件 ⇒ 明确报错，不写入列表', async () => {
  await withTmp(async (dir) => {
    const r = await resolveTvboxSubscription(
      { name: '缺失', url: 'clan://localhost/TVBox/lib/nope.json' },
      { root: join(dir, 'TVBox'), fetchText: fixedFetch('') },
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, /没有在 .*TVBox 下找到对应文件/);
  });
});

test('自动取名：本地路径不带扩展名', () => {
  assert.equal(autoTvboxSubName('clan://localhost/TVBox/lib/无忧.json'), '无忧');
  assert.equal(autoTvboxSubName('file://TVBox/Hk/XYQTVBox.txt'), 'XYQTVBox');
});
