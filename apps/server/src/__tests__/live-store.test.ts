/**
 * `#914` 直播源存储：按 url 合并（重复导入不新增）、更新字段、删除。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { createLiveStore, liveIdOf } from '../live-store';

function withStore(fn: (store: ReturnType<typeof createLiveStore>, dir: string) => void): void {
  const dir = mkdtempSync(path.join(tmpdir(), 'yuedu-live-'));
  try {
    fn(createLiveStore(dir), dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('applyImported：首次新增、二次按 url 更新且保留 addedAt、id 稳定', () => {
  withStore((store) => {
    const first = store.applyImported(
      [{ name: '央视', url: 'https://x/live.m3u', type: 0, group: '甲仓', ua: 'okhttp/3.12.0' }],
      1000,
    );
    assert.deepEqual(first, { added: 1, updated: 0, total: 1 });
    const [a] = store.list();
    assert.equal(a?.id, liveIdOf('https://x/live.m3u'));
    assert.equal(a?.group, '甲仓');
    assert.equal(a?.ua, 'okhttp/3.12.0');
    assert.equal(a?.addedAt, 1000);

    const second = store.applyImported(
      [{ name: '央视（新）', url: 'https://x/live.m3u', type: 0, group: '乙仓' }],
      2000,
    );
    assert.deepEqual(second, { added: 0, updated: 1, total: 1 });
    const [b] = store.list();
    assert.equal(b?.id, a?.id, '同 url 必须落到同一条');
    assert.equal(b?.name, '央视（新）');
    assert.equal(b?.group, '乙仓');
    assert.equal(b?.ua, 'okhttp/3.12.0', '新配置没写 ua 时保留旧值');
    assert.equal(b?.addedAt, 1000);
    assert.equal(b?.updatedAt, 2000);
  });
});

test('list 读取坏文件/缺字段不炸；非 http(s) 条目直接忽略', () => {
  withStore((store, dir) => {
    // 写一份坏 JSON：读出来应是空表而不是抛错
    fs.writeFileSync(path.join(dir, 'live-sources.json'), '{bad json', 'utf8');
    assert.deepEqual(store.list(), []);

    const r = store.applyImported([
      { name: '坏', url: 'file:///x', type: 0 },
      { name: '好', url: 'https://x/a.txt', type: 0 },
    ]);
    assert.equal(r.total, 2);
    assert.equal(store.list().length, 1);
  });
});

test('EPG 字段兼容：读回 epgUrl / epgurl 统一落成 epg，二次导入不清空', () => {
  withStore((store, dir) => {
    fs.writeFileSync(
      path.join(dir, 'live-sources.json'),
      JSON.stringify([
        { name: 'A', url: 'https://x/a.m3u', type: 0, epgUrl: 'https://x/a.xml' },
        { name: 'B', url: 'https://x/b.m3u', type: 0, epgurl: 'https://x/b.xml' },
      ]),
      'utf8',
    );
    const list = store.list();
    assert.equal(list[0]?.epg, 'https://x/a.xml');
    assert.equal(list[1]?.epg, 'https://x/b.xml');

    // 第二次导入没写 epg：必须保留旧值（与 ua/logo 同一口径）
    store.applyImported([{ name: 'A（新）', url: 'https://x/a.m3u', type: 0 }], 2000);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'live-sources.json'), 'utf8')) as Array<Record<string, unknown>>;
    const a = saved.find((s) => s['url'] === 'https://x/a.m3u');
    assert.equal(a?.['epg'], 'https://x/a.xml');
    assert.equal(a?.['epgUrl'], undefined, '落盘统一用 epg 键');
  });
});

test('旧数据的「未命名配置」分组读回时当空（`#914`）', () => {
  withStore((store, dir) => {
    fs.writeFileSync(
      path.join(dir, 'live-sources.json'),
      JSON.stringify([{ name: '平台直播', url: 'https://x/a.txt', type: 0, group: '未命名配置' }]),
      'utf8',
    );
    assert.equal(store.list()[0]?.group, undefined, '无信息量的默认名不对外暴露');

    store.applyImported([{ name: '平台直播', url: 'https://x/a.txt', type: 0, group: '影视仓.com' }]);
    assert.equal(store.list()[0]?.group, '影视仓.com', '重新导入后写入真实来源标签');
  });
});

test('remove：按 id 删除，未知 id 返回 false', () => {
  withStore((store) => {
    store.applyImported([{ name: 'A', url: 'https://x/a.m3u', type: 0 }]);
    const id = store.list()[0]!.id;
    assert.equal(store.remove('live-nope'), false);
    assert.equal(store.remove(id), true);
    assert.equal(store.list().length, 0);
  });
});
