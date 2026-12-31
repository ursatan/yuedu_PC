/**
 * 仓库形态与本地包寻址的用例。
 *
 * 真实样本取自 `data/TVBox`：
 *   · 多仓 `{"urls":[…]}`：`TVBox/本地仓库.json`、`TVBox/dc.txt`、`tvboxqq/index.txt`
 *   · 单线路 `{"sites":[…]}`：`TVBoxOSC/tvbox/api.json`
 *   · 本地包 `clan://localhost/TVBoxOSC/tvbox/api.json` 与 `file://TVBoxOSC/tvbox/api.json`
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  describeUrl,
  detectRepoScope,
  isLocalUrl,
  listRepoEntries,
  parseLocalUrl,
  resolveLocalPath,
  resolveLocalUrl,
} from './repo';

test('detectRepoScope：urls → multi，sites → single，都没有 → undefined', () => {
  assert.equal(detectRepoScope({ urls: [] }), 'multi');
  assert.equal(detectRepoScope({ sites: [] }), 'single');
  assert.equal(detectRepoScope({ urls: [], sites: [] }), 'multi', '两者都有按多仓算（先展开，别漏子配置）');
  assert.equal(detectRepoScope({}), undefined);
  assert.equal(detectRepoScope(null), undefined);
});

test('listRepoEntries：对象条目与纯字符串条目都要收', () => {
  const list = listRepoEntries({
    urls: [
      { url: 'clan://localhost/TVBox/lib/无忧.json', name: '无忧总线路' },
      'https://a.com/api.json',
      { url: '' },
      { name: '没有地址' },
    ],
  });
  assert.equal(list.length, 2);
  assert.equal(list[0]?.name, '无忧总线路');
  assert.equal(list[1]?.name, 'https://a.com/api.json', '纯字符串用 url 当名字');
});

test('isLocalUrl：clan:// 与 file:// 都算', () => {
  assert.equal(isLocalUrl('clan://localhost/a.json'), true);
  assert.equal(isLocalUrl('file://TVBoxOSC/tvbox/api.json'), true);
  assert.equal(isLocalUrl('https://a.com/a.json'), false);
});

test('parseLocalUrl：clan/file 相对形态都落到相对路径', () => {
  assert.deepEqual(parseLocalUrl('clan://localhost/TVBox/lib/a.json'), { rel: 'TVBox/lib/a.json' });
  assert.deepEqual(parseLocalUrl('clan:///TVBox/lib/a.json'), { rel: 'TVBox/lib/a.json' });
  // 语料里的非标准用法：file://<相对路径>
  assert.deepEqual(parseLocalUrl('file://TVBoxOSC/tvbox/api.json'), { rel: 'TVBoxOSC/tvbox/api.json' });
  // 反斜杠要归一
  assert.deepEqual(parseLocalUrl('clan://localhost/TVBox\\lib\\a.json'), { rel: 'TVBox/lib/a.json' });
  // 百分号编码
  assert.deepEqual(parseLocalUrl('clan://localhost/%E6%97%A0%E5%BF%A7.json'), { rel: '无忧.json' });
  assert.equal(parseLocalUrl('https://a.com/x.json'), undefined);
});

test('parseLocalUrl：真·文件 URL（带盘符）走绝对路径', () => {
  const p = parseLocalUrl('file:///C:/TVBox/a.json');
  assert.ok(p && 'absolute' in p);
  assert.match(p.absolute, /C:[\\/]TVBox[\\/]a\.json/);
});

test('resolveLocalPath：大小写不敏感（语料里 TVBox 与 tvbox 混用）', () => {
  const root = mkdtempSync(join(tmpdir(), 'tvbox-repo-'));
  try {
    mkdirSync(join(root, 'TVBox', 'lib'), { recursive: true });
    writeFileSync(join(root, 'TVBox', 'lib', 'A.json'), '{"sites":[]}');

    // 配置里写的是小写 tvbox / lib 大写 → 都要能找到真实文件
    const hit = resolveLocalPath(root, 'tvbox/LIB/a.json');
    assert.ok(hit, '大小写不一致也应该能解析到');
    assert.match(hit, /A\.json$/);

    // 目录段也能纠正大小写
    assert.ok(resolveLocalPath(root, 'tvbox/lib'));
    // 不存在就是不存在（不要返回一个「看起来像」的路径）
    assert.equal(resolveLocalPath(root, 'tvbox/nope.json'), undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('resolveLocalPath：越界路径一律拒绝', () => {
  const root = mkdtempSync(join(tmpdir(), 'tvbox-repo-'));
  try {
    writeFileSync(join(root, 'a.json'), '{}');
    assert.equal(resolveLocalPath(root, '../a.json'), undefined);
    assert.equal(resolveLocalPath(root, 'sub/../../a.json'), undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('resolveLocalUrl：clan 地址完整走通', () => {
  const root = mkdtempSync(join(tmpdir(), 'tvbox-repo-'));
  try {
    mkdirSync(join(root, 'TVBoxOSC', 'tvbox'), { recursive: true });
    writeFileSync(join(root, 'TVBoxOSC', 'tvbox', 'api.json'), '{"sites":[]}');
    const p = resolveLocalUrl('clan://localhost/TVBoxOSC/tvbox/api.json', root);
    assert.ok(p && p.endsWith('api.json'));
    assert.equal(resolveLocalUrl('clan://localhost/TVBoxOSC/missing.json', root), undefined);
    assert.equal(resolveLocalUrl('https://a.com/x.json', root), undefined, '远程地址不归这里管');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('describeUrl：诊断文案区分本地与远程', () => {
  assert.match(describeUrl('clan://localhost/TVBox/a.json'), /^本地包 : TVBox\/a\.json$/);
  assert.match(describeUrl('https://a.com/a.json'), /^远程 : /);
});
