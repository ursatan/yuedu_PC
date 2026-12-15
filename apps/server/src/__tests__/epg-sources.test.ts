/**
 * `#921`/`#924` 自定义 EPG 源地址簿：增删改复制、多启用 + 优先级、URL 校验与落盘迁移。
 * 这里不含任何真实 EPG 地址（发布包/仓库不得携带预置源），全部用 `epg.test` 夹具。
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  createEpgSourcesStore,
  defaultEpgSourceName,
  normalizeEpgSourceUrl,
} from '../epg-sources';

function withStore(fn: (store: ReturnType<typeof createEpgSourcesStore>, dir: string) => void): void {
  const dir = mkdtempSync(path.join(tmpdir(), 'yuedu-epg-'));
  try {
    fn(createEpgSourcesStore(dir), dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('URL 校验：只接受 http(s)，空值与非法格式报可读原因', () => {
  assert.equal(normalizeEpgSourceUrl(' https://epg.test/e.xml ').value, 'https://epg.test/e.xml');
  assert.equal(normalizeEpgSourceUrl('http://epg.test/e.xml.gz').ok, true);
  assert.equal(normalizeEpgSourceUrl('').ok, false);
  assert.equal(normalizeEpgSourceUrl('ftp://epg.test/e.xml').ok, false);
  assert.equal(normalizeEpgSourceUrl('not a url').ok, false);
});

test('默认名称取主机名/文件名，便于列表辨认', () => {
  assert.equal(defaultEpgSourceName('https://epg.test/xmltv/e.xml.gz'), 'epg.test/e.xml.gz');
  assert.equal(defaultEpgSourceName('https://epg.test'), 'epg.test');
});

test('新增：首条自动启用，后续保持未启用；重复地址拒绝', () =>
  withStore((store) => {
    const first = store.add({ url: 'https://epg.test/a.xml' }, 1000);
    assert.equal(first.name, 'epg.test/a.xml');
    assert.equal(store.view().activeId, first.id, '第一条自动启用');
    assert.equal(store.active()?.url, 'https://epg.test/a.xml');

    const second = store.add({ name: '备用', url: 'https://epg.test/b.xml.gz' }, 2000);
    assert.equal(store.view().activeId, first.id, '第二条不应抢占启用位');
    assert.equal(second.name, '备用');
    assert.equal(second.enabled, false, '第二条默认不启用');

    assert.throws(() => store.add({ url: 'https://epg.test/a.xml' }), /已在列表中/);
  }));

test('编辑：改名称/地址；地址与其它条目冲突时拒绝', () =>
  withStore((store) => {
    const a = store.add({ url: 'https://epg.test/a.xml' }, 1000);
    const b = store.add({ url: 'https://epg.test/b.xml' }, 2000);

    const updated = store.update(a.id, { name: 'A 台', url: 'https://epg.test/a2.xml.gz' }, 3000);
    assert.equal(updated.name, 'A 台');
    assert.equal(updated.url, 'https://epg.test/a2.xml.gz');
    assert.equal(updated.updatedAt, 3000);

    assert.throws(() => store.update(a.id, { url: b.url }), /已在列表中/);
    assert.throws(() => store.update('missing', { name: 'x' }), /不存在/);
  }));

test('复制：生成独立 id，可同地址并存；删除启用项会清空 activeId', () =>
  withStore((store) => {
    const a = store.add({ url: 'https://epg.test/a.xml' }, 1000);
    const copy = store.copy(a.id, 2000);
    assert.notEqual(copy.id, a.id);
    assert.equal(copy.url, a.url);
    assert.match(copy.name, /副本$/);
    assert.equal(copy.enabled, false, '副本默认不启用，避免同地址重复参与查询');
    assert.equal(store.view().items.length, 2);

    // 只改名称（地址保持原样）不能被「同地址」规则误拦：复制项本来就和原项同地址
    const renamed = store.update(copy.id, { name: '副本改名' }, 2500);
    assert.equal(renamed.name, '副本改名');
    assert.equal(renamed.url, a.url);
    assert.equal(store.view().items.length, 2);

    assert.equal(store.remove(a.id), true);
    assert.equal(store.view().activeId, '', '删除当前启用项后不自动顶替，由用户重新选择');
    assert.equal(store.remove('missing'), false);
  }));

test('启用/停用：可同时启用多条，按列表顺序作为优先级；不存在时报错', () =>
  withStore((store) => {
    const a = store.add({ url: 'https://epg.test/a.xml' }, 1000);
    const b = store.add({ url: 'https://epg.test/b.xml' }, 2000);
    assert.equal(store.view().activeId, a.id, '首条自动启用');
    assert.equal(a.enabled, true);
    assert.equal(b.enabled, false);

    store.activate(b.id);
    assert.deepEqual(store.view().enabledIds, [a.id, b.id], '两条都启用，顺序 = 优先级');
    assert.equal(store.active()?.id, a.id, '优先级最高的是列表靠前的 a');
    assert.equal(store.actives().length, 2);

    store.move(b.id, 'up');
    assert.deepEqual(store.view().enabledIds, [b.id, a.id], '上移后 b 优先级更高');
    assert.equal(store.active()?.id, b.id);

    store.setEnabled(a.id, false);
    assert.deepEqual(store.view().enabledIds, [b.id]);
    store.setEnabled(b.id, false);
    assert.equal(store.view().activeId, '');
    assert.equal(store.actives().length, 0, '全部停用后没有可用源');

    assert.throws(() => store.activate('missing'), /不存在/);
  }));

test('落盘与恢复：重启后列表和启用项保持一致；坏记录被跳过', () =>
  withStore((store, dir) => {
    const a = store.add({ name: 'A', url: 'https://epg.test/a.xml' }, 1000);
    store.add({ name: 'B', url: 'https://epg.test/b.xml.gz' }, 2000);
    store.activate(a.id);

    const file = path.join(dir, 'epg-sources.json');
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { items: unknown[] };
    raw.items.push({ id: 'bad', url: 'ftp://bad' });
    writeFileSync(file, JSON.stringify(raw), 'utf8');

    const reopened = createEpgSourcesStore(dir);
    assert.equal(reopened.view().items.length, 2, '非法 URL 的坏记录被丢弃');
    assert.equal(reopened.active()?.name, 'A');
  }));

test('旧 schema（v1 activeId）自动迁移成 enabled；其余保持未启用', () =>
  withStore((_store, dir) => {
    const file = path.join(dir, 'epg-sources.json');
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        activeId: 'old-b',
        items: [
          { id: 'old-a', name: 'A', url: 'https://epg.test/a.xml', addedAt: 1, updatedAt: 1 },
          { id: 'old-b', name: 'B', url: 'https://epg.test/b.xml', addedAt: 2, updatedAt: 2 },
        ],
      }),
      'utf8',
    );
    const reopened = createEpgSourcesStore(dir);
    assert.deepEqual(reopened.view().enabledIds, ['old-b'], '旧 activeId 迁移为唯一启用项');
    assert.equal(reopened.view().items.find((x) => x.id === 'old-a')?.enabled, false);
    assert.equal(reopened.active()?.id, 'old-b');
  }));
