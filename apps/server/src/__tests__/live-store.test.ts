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
    assert.deepEqual(first, { added: 1, updated: 0, skipped: 0, total: 1 });
    const [a] = store.list();
    assert.equal(a?.id, liveIdOf('https://x/live.m3u'));
    assert.equal(a?.group, '甲仓');
    assert.equal(a?.ua, 'okhttp/3.12.0');
    assert.equal(a?.addedAt, 1000);

    const second = store.applyImported(
      [{ name: '央视（新）', url: 'https://x/live.m3u', type: 0, group: '乙仓' }],
      2000,
    );
    assert.deepEqual(second, { added: 0, updated: 1, skipped: 0, total: 1 });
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

test('`#920` saveLocal：清单落盘、同名重复导入不新增、可读取原文', () => {
  withStore((store, dir) => {
    const text = ['央视,#genre#', 'CCTV1,https://cdn.test/1.m3u8'].join('\n');
    const first = store.saveLocal({ name: '直播源1320dgtv', text, format: 'txt', sourceName: '直播源1320dgtv.txt' }, 1000);
    assert.equal(first.added, true);
    assert.equal(first.record.kind, 'local');
    assert.equal(first.record.url, `local:${first.record.file}`);
    assert.equal(store.readPlaylist(first.record), text);
    assert.ok(fs.existsSync(path.join(dir, 'live-playlists', first.record.file!)));

    const second = store.saveLocal({ name: '直播源1320dgtv', text: text + '\nCCTV2,https://cdn.test/2.m3u8', format: 'txt' }, 2000);
    assert.equal(second.added, false, '同名本地源重复导入必须更新而不是新增');
    assert.equal(store.list().length, 1);
    assert.equal(store.readPlaylist(second.record), text + '\nCCTV2,https://cdn.test/2.m3u8');
  });
});

test('`#920` saveRemote：保存清单快照；copy 复制内容；remove 清掉快照', () => {
  withStore((store, dir) => {
    const saved = store.saveRemote(
      { name: '在线清单', url: 'https://x/live.m3u', text: '#EXTM3U\n#EXTINF:-1,A\nhttps://x/a.m3u8', format: 'm3u' },
      1000,
    );
    assert.equal(saved.record.kind, 'remote');
    assert.ok(store.readPlaylist(saved.record)?.includes('#EXTM3U'));

    const copied = store.copy(saved.record.id, 2000);
    assert.ok(copied);
    assert.notEqual(copied!.id, saved.record.id);
    assert.equal(store.readPlaylist(copied!), store.readPlaylist(saved.record));

    assert.equal(store.remove(copied!.id), true);
    assert.equal(fs.existsSync(path.join(dir, 'live-playlists', copied!.file!)), false);
  });
});

test('`#940` 在线源存本地副本：标记 + 保存时间；删除本地后快照与标记一起清掉', () => {
  withStore((store, dir) => {
    const text = '#EXTM3U\n#EXTINF:-1,A\nhttps://x/a.m3u8';
    const saved = store.saveRemote({ name: '在线', url: 'https://x/live.m3u', text, format: 'm3u' }, 1000);
    assert.equal(saved.record.localCopy, undefined, '普通在线导入不默认存本地');

    const pinned = store.saveLocalCopy(saved.record.id, text, 'm3u', 2000);
    assert.equal(pinned?.localCopy, true);
    assert.equal(pinned?.fetchedAt, 2000, '存本地时间 = 优先加载本地副本的依据');
    assert.equal(store.readPlaylist(pinned!), text);

    // 落盘再读回：localCopy 必须保留（重启后仍然优先本地）
    assert.equal(store.list()[0]?.localCopy, true);

    const dropped = store.dropLocalCopy(saved.record.id, 3000);
    assert.equal(dropped?.localCopy, undefined);
    assert.equal(dropped?.file, undefined);
    assert.equal(dropped?.fetchedAt, undefined);
    assert.equal(store.readPlaylist(dropped!), undefined);
    assert.equal(fs.existsSync(path.join(dir, 'live-playlists', saved.record.file!)), false);
  });
});

test('`#940` saveRemote localCopy=true 导入即钉住；改地址后回到在线拉取', () => {
  withStore((store) => {
    const text = 'A,https://x/a.m3u8';
    const saved = store.saveRemote(
      { name: '在线', url: 'https://x/live.txt', text, format: 'txt', localCopy: true },
      1000,
    );
    assert.equal(saved.record.localCopy, true);

    const moved = store.update(saved.record.id, { url: 'https://x/other.txt' }, 2000);
    assert.equal(moved?.localCopy, undefined, '地址变了，旧本地副本不再代表这个源');
    assert.equal(moved?.file, undefined);
    assert.equal(moved?.fetchedAt, undefined);
  });
});

test('`#920` update：改名/清空分组；本地源地址保持不变', () => {
  withStore((store) => {
    const { record } = store.saveLocal({ name: '本地', text: 'A,https://x/a.m3u8', format: 'txt', group: '旧组' }, 1000);
    const next = store.update(record.id, { name: '新名字', group: null }, 2000);
    assert.equal(next?.name, '新名字');
    assert.equal(next?.group, undefined);
    assert.equal(next?.url, `local:${next?.file}`);
  });
});

/**
 * 用户 2026-12-06：切仓启用时重新导入该仓的直播源，**同地址已存在就忽略**
 * （不覆盖用户改过的名称/分组），没有才新增。
 */
test('applyImported(skipExisting)：已存在的同 URL 忽略，新的照常新增', () => {
  withStore((store) => {
    store.applyImported([{ name: '旧名', url: 'https://x/a.m3u', type: 0, group: '我改过' }], 1000);
    const r = store.applyImported(
      [
        { name: '仓里的名字', url: 'https://x/a.m3u', type: 0, group: '仓分组' },
        { name: '新源', url: 'https://x/b.m3u', type: 0 },
      ],
      2000,
      { skipExisting: true },
    );
    assert.deepEqual(r, { added: 1, updated: 0, skipped: 1, total: 2 });
    const a = store.list().find((s) => s.url === 'https://x/a.m3u');
    assert.equal(a?.name, '旧名', '已存在的不能被仓里的名字覆盖');
    assert.equal(a?.group, '我改过', '分组也不能被覆盖');
    assert.ok(store.list().some((s) => s.url === 'https://x/b.m3u'), '新地址要正常导入');
  });
});
