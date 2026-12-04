/**
 * TVBox 本地资产存储用例（`#891` B2）。
 *
 * 重点不是「能存」，而是三条边界：
 *  ① 同名同内容不重复落盘（用户反复点导入不该堆垃圾）；
 *  ② 文件名带 `../` / 绝对路径一律净化（写入与读取两处都要防）；
 *  ③ 只接受 `.py` / `.js`，其余如实拒绝。
 */

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createTvboxAssetsStore, safeAssetName } from './tvbox-assets';

function withStore(fn: (s: ReturnType<typeof createTvboxAssetsStore>, dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'tvbox-assets-'));
  try {
    fn(createTvboxAssetsStore(dir), dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('保存 .py：落盘 + 清单 + apiOf 是 localpy://<hash>/<file>', () => {
  withStore((s, dir) => {
    const r = s.save([{ name: '光速影视.py', text: 'class Spider: pass\n' }]);
    assert.equal(r.saved.length, 1);
    assert.equal(r.errors.length, 0);
    const a = r.saved[0]!;
    assert.equal(a.kind, 'py');
    assert.equal(a.name, '光速影视.py');

    const api = s.apiOf(a);
    assert.match(api, /^localpy:\/\/[0-9a-f]{16}\//);

    const p = s.pathOf(api);
    assert.ok(p);
    assert.equal(readFileSync(p!, 'utf8'), 'class Spider: pass\n');

    assert.equal(s.list().length, 1);
    // 清单落盘，重启后还在
    const again = createTvboxAssetsStore(dir);
    assert.equal(again.list().length, 1);
  });
});

test('同名同内容重复导入不产生第二份（按内容哈希去重）', () => {
  withStore((s) => {
    const a = s.save([{ name: 'a.py', text: 'x=1' }]).saved[0]!;
    const b = s.save([{ name: 'a.py', text: 'x=1' }]).saved[0]!;
    assert.equal(a.id, b.id);
    assert.equal(s.list().length, 1);
  });
});

test('内容不同 → 不同目录，互不覆盖', () => {
  withStore((s) => {
    const a = s.save([{ name: 'a.py', text: 'x=1' }]).saved[0]!;
    const b = s.save([{ name: 'a.py', text: 'x=2' }]).saved[0]!;
    assert.notEqual(a.id, b.id);
    assert.equal(s.list().length, 2);
  });
});

test('文件名净化：路径穿越与分隔符都要去掉', () => {
  assert.equal(safeAssetName('../../evil.py'), 'evil.py');
  assert.equal(safeAssetName('C:\\Windows\\x.py'), 'x.py');
  assert.equal(safeAssetName('/etc/passwd'), 'passwd');
  assert.equal(safeAssetName('..'), undefined);
  assert.equal(safeAssetName(''), undefined);
  // 中文与常见符号保留
  assert.equal(safeAssetName('光速-影视_v2.py'), '光速-影视_v2.py');
});

test('只收 .py / .js；其它后缀如实拒绝', () => {
  withStore((s) => {
    const r = s.save([
      { name: 'x.exe', text: 'MZ' },
      { name: 'y.json', text: '{}' },
      { name: 'ok.js', text: 'var a=1' },
    ]);
    assert.equal(r.saved.length, 1);
    assert.equal(r.saved[0]!.name, 'ok.js');
    assert.equal(r.errors.length, 2);
    assert.match(r.errors[0]!.error, /只支持/);
  });
});

test('空内容 / 非法条目不会入库', () => {
  withStore((s) => {
    const r = s.save([{ name: 'empty.py', text: '   ' }, null, { text: 'x' }]);
    assert.equal(r.saved.length, 0);
    assert.ok(r.errors.length >= 2);
  });
});

test('pathOf：只认净化后的名字，伪造的穿越 api 一律 undefined', () => {
  withStore((s) => {
    assert.equal(s.pathOf('localpy://0123456789abcdef/../../etc/passwd'), undefined);
    assert.equal(s.pathOf('localpy://0123456789abcdef/not-exist.py'), undefined);
    assert.equal(s.pathOf('https://x/y.py'), undefined);
  });
});

test('一次最多 50 个文件（防止误选整个目录）', () => {
  withStore((s) => {
    const files = Array.from({ length: 51 }, (_, i) => ({ name: `f${i}.py`, text: `x=${i}` }));
    const r = s.save(files);
    assert.equal(r.saved.length, 0);
    assert.match(r.errors[0]!.error, /最多 50/);
  });
});
