/**
 * `#918`/`#937` TVBox 订阅链接用例。
 *
 * 重点锁四件事：本地 `clan://` / `file://` 能落到 `data/TVBox`；
 * 仓库结构按 `storeHouse` / `urls` / `sites` 判定（不靠文件名/线路数量）；
 * 多仓拆单仓、单仓/单线路原样入列表；重复地址整批拒绝。
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { test } from 'node:test';

import {
  autoTvboxSubName,
  createTvboxSubsStore,
  detectTvboxRepoShape,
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

test('add：同一地址重复导入整批拒绝，不写半批', async () => {
  await withTmp((dir) => {
    const s = createTvboxSubsStore(dir);
    const first = s.add([{ name: 'A', url: 'https://a.example/a.json' }]);
    assert.equal(first.added, 1);

    assert.throws(
      () => s.add([{ name: 'A 改名', url: 'https://a.example/a.json' }]),
      /已在列表中/,
    );
    assert.equal(s.list().length, 1, '重复时整批不写');

    assert.throws(
      () =>
        s.add([
          { name: 'B', url: 'https://a.example/b.json' },
          { name: 'A', url: 'https://a.example/a.json' },
        ]),
      /已在列表中/,
    );
    assert.deepEqual(s.list().map((x) => x.name), ['A'], '第二批也不能部分写入');
  });
});

test('结构识别：storeHouse=多仓，urls=单仓，sites/lives/spider=单线路', () => {
  assert.equal(detectTvboxRepoShape({ storeHouse: [] }), 'multi');
  assert.equal(detectTvboxRepoShape({ urls: [] }), 'single');
  assert.equal(detectTvboxRepoShape({ sites: [] }), 'line');
  assert.equal(detectTvboxRepoShape({ lives: [] }), 'line');
  assert.equal(detectTvboxRepoShape({ spider: 'http://x/a.jar' }), 'line');
  assert.equal(detectTvboxRepoShape({ storeHouse: [], urls: [], sites: [] }), 'multi', '仓的仓优先');
  assert.equal(detectTvboxRepoShape({ version: '7.0' }), 'unknown');
  assert.equal(detectTvboxRepoShape(null), 'unknown');
});

test('多仓（storeHouse）：按仓库拆开；127.0.0.1:9978 本地地址映射回 data/TVBox', async () => {
  await withTmp(async (dir) => {
    const root = join(dir, 'TVBox');
    write(join(root, 'lib', 'ksck.json'), JSON.stringify({
      storeHouse: [
        { sourceName: '可视本地仓库', sourceUrl: 'http://127.0.0.1:9978/file/TVBox/本地仓库.json' },
        { sourceName: '云星在线仓库', sourceUrl: 'clan://localhost/TVBox/lib/zx.json' },
        { sourceName: '坏仓库', sourceUrl: 'clan://localhost/TVBox/lib/missing.json' },
      ],
    }));
    write(join(root, '本地仓库.json'), '{"urls":[]}');
    write(join(root, 'lib', 'zx.json'), '{"urls":[]}');

    const r = await resolveTvboxSubscription(
      { name: '应被忽略', url: 'clan://localhost/TVBox/lib/ksck.json' },
      { root, fetchText: fixedFetch('') },
    );
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.kind, 'multi');
    assert.deepEqual(r.entries, [
      { name: '可视本地仓库', url: 'clan://localhost/TVBox/本地仓库.json' },
      { name: '云星在线仓库', url: 'clan://localhost/TVBox/lib/zx.json' },
    ]);
    assert.match(r.warnings.join('；'), /missing\.json/);
  });
});

test('单仓（urls）：26 条线路仍是 1 个仓，不按线路拆开', async () => {
  await withTmp(async (dir) => {
    const root = join(dir, 'TVBox');
    const lines = Array.from({ length: 26 }, (_, i) => ({
      url: `clan://localhost/TVBox/lib/line-${i + 1}.json`,
      name: `线路 ${i + 1}`,
    }));
    write(join(root, '本地仓库.json'), JSON.stringify({ urls: lines }));

    const r = await resolveTvboxSubscription(
      { name: '我的本地仓', url: 'clan://localhost/TVBox/本地仓库.json' },
      { root, fetchText: fixedFetch('') },
    );
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.kind, 'single');
    assert.deepEqual(r.entries, [
      { name: '我的本地仓', url: 'clan://localhost/TVBox/本地仓库.json' },
    ]);
  });
});

test('单线路（sites）：原样作为一个单仓', async () => {
  await withTmp(async (dir) => {
    const root = join(dir, 'TVBox');
    write(join(root, 'lib', 'one.json'), '{"sites":[]}');
    const r = await resolveTvboxSubscription(
      { name: '我的单线路', url: 'file://TVBox/lib/one.json' },
      { root, fetchText: fixedFetch('') },
    );
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.kind, 'single');
    assert.deepEqual(r.entries, [{ name: '我的单线路', url: 'file://TVBox/lib/one.json' }]);
  });
});

test('多仓子仓支持相对父文件解析', async () => {
  await withTmp(async (dir) => {
    const root = join(dir, 'TVBox');
    write(join(root, 'lib', 'multi.json'), JSON.stringify({
      storeHouse: [{ sourceName: 'A', sourceUrl: './a.json' }],
    }));
    write(join(root, 'lib', 'a.json'), '{"sites":[]}');
    const r = await resolveTvboxSubscription(
      { name: '', url: 'clan://localhost/TVBox/lib/multi.json' },
      { root, fetchText: fixedFetch('') },
    );
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.deepEqual(r.entries, [{ name: 'A', url: 'clan://localhost/TVBox/lib/a.json' }]);
  });
});

test('远程多仓：相对子仓按父地址补全，本地子仓按 TVBox 根校验', async () => {
  await withTmp(async (dir) => {
    const root = join(dir, 'TVBox');
    write(join(root, 'lib', 'b.json'), '{"sites":[]}');
    const text = JSON.stringify({
      storeHouse: [
        { sourceName: 'A 仓库', sourceUrl: './a.json' },
        { sourceName: 'B 仓库', sourceUrl: 'clan://localhost/TVBox/lib/b.json' },
        { sourceName: '坏仓库', sourceUrl: 'clan://localhost/TVBox/lib/missing.json' },
      ],
    });
    const r = await resolveTvboxSubscription(
      { name: '', url: 'https://repo.test/index.json' },
      { root, fetchText: fixedFetch(text) },
    );
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.kind, 'multi');
    assert.deepEqual(r.entries.map((x) => x.url), [
      'https://repo.test/a.json',
      'clan://localhost/TVBox/lib/b.json',
    ]);
    assert.equal(r.entries[0]?.name, 'A 仓库');
    assert.match(r.warnings.join('；'), /missing\.json/);
  });
});

test('无法识别的结构 ⇒ 明确报错，不按文件名/线路数量猜', async () => {
  await withTmp(async (dir) => {
    const root = join(dir, 'TVBox');
    write(join(root, 'lib', 'junk.json'), '{"version":"7.0"}');
    const r = await resolveTvboxSubscription(
      { name: '', url: 'clan://localhost/TVBox/lib/junk.json' },
      { root, fetchText: fixedFetch('') },
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, /无法识别的配置结构/);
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
