/**
 * `#921` 自定义 EPG 源地址簿：增删改复制、单选启用、URL 校验与落盘恢复。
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

test('启用：可随时切换；不存在时报错', () =>
  withStore((store) => {
    const a = store.add({ url: 'https://epg.test/a.xml' }, 1000);
    const b = store.add({ url: 'https://epg.test/b.xml' }, 2000);
    store.activate(b.id);
    assert.equal(store.view().activeId, b.id);
    store.activate(a.id);
    assert.equal(store.active()?.id, a.id);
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
