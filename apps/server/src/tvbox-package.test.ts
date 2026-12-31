/**
 * TVBox 本地包安装用例（`#891` B3）。
 *
 * 验收三件事：能从包里找出站点配置并挑出「主配置」；`clan://` 两种写法都能解析；
 * 包里的路径穿越会整包拒绝。
 */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createTvboxPackageStore } from './tvbox-package';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) {
    c ^= b;
    for (let i = 0; i < 8; i += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeZip(entries: Array<{ name: string; text: string }>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const plain = Buffer.from(e.text, 'utf8');
    const crc = crc32(plain);
    const loc = Buffer.alloc(30);
    loc.writeUInt32LE(0x04034b50, 0);
    loc.writeUInt16LE(20, 4);
    loc.writeUInt32LE(crc, 14);
    loc.writeUInt32LE(plain.length, 18);
    loc.writeUInt32LE(plain.length, 22);
    loc.writeUInt16LE(name.length, 26);
    locals.push(loc, name, plain);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(plain.length, 20);
    cen.writeUInt32LE(plain.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, name);
    offset += loc.length + name.length + plain.length;
  }
  const cenBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cenBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cenBuf, eocd]);
}

const CONFIG = `// 示例本地包
{"name":"本地包配置","sites":[
  {"key":"a","name":"甲","type":1,"api":"https://a/api.php/provide/vod/"},
  {"key":"b","name":"乙","type":3,"api":"csp_B"}
]}`;

function withStore(fn: (s: ReturnType<typeof createTvboxPackageStore>) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'tvbox-pkg-'));
  try {
    fn(createTvboxPackageStore(dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('安装 zip：解包 + 找出配置 + 挑 config.json 当主配置', () => {
  withStore((s) => {
    const zip = makeZip([
      { name: 'TVBox/api.json', text: '{"sites":[{"key":"z","type":1,"api":"https://z/api.php/provide/vod/"}]}' },
      { name: 'TVBox/config.json', text: CONFIG },
      { name: 'TVBox/lib/a.json', text: '{}' },
      { name: 'TVBox/js/rule.js', text: 'var rule={}' },
    ]);
    const r = s.install('示例包', zip);
    assert.equal(r.ok, true, r.error);
    assert.equal(r.pkg?.configs.length, 2, 'api.json 与 config.json 都算配置；lib/js 里的不算');
    assert.equal(r.main?.path, 'TVBox/config.json', 'config.json 优先');
    assert.equal(r.pkg?.configs[0]?.sites, 2);
    assert.equal(r.pkg?.configs[0]?.ready, 1, '只有 CMS 型是 ready');
    assert.ok(r.main?.text.includes('本地包配置'));
  });
});

test('候选根包含解包目录与顶层子目录（clan:// 两种写法都认）', () => {
  withStore((s) => {
    const zip = makeZip([
      { name: 'TVBox/config.json', text: CONFIG },
      { name: 'TVBox/lib/a.json', text: '{"sites":[]}' },
    ]);
    const r = s.install('包', zip);
    assert.equal(r.ok, true);
    const id = r.pkg!.id;
    assert.ok(s.resolveClan(id, 'TVBox/lib/a.json'), '带 TVBox 前缀');
    assert.ok(s.resolveClan(id, 'lib/a.json'), '不带 TVBox 前缀（候选根 = 顶层目录）');
    assert.equal(s.resolveClan(id, 'nope.json'), undefined);
  });
});

test('configText 能取回原文；路径穿越被拒', () => {
  withStore((s) => {
    const r = s.install('包', makeZip([{ name: 'TVBox/config.json', text: CONFIG }]));
    assert.equal(r.ok, true);
    const id = r.pkg!.id;
    assert.match(s.configText(id, 'TVBox/config.json') ?? '', /本地包配置/);
    assert.equal(s.configText(id, '../../evil.json'), undefined);
  });
});

test('同一个 zip 重复安装不产生两条包记录', () => {
  withStore((s) => {
    const zip = makeZip([{ name: 'TVBox/config.json', text: CONFIG }]);
    const a = s.install('包', zip);
    const b = s.install('包（改名）', zip);
    assert.equal(a.pkg?.id, b.pkg?.id);
    assert.equal(s.list().length, 1);
  });
});

test('包内路径穿越 → 整包拒绝', () => {
  withStore((s) => {
    const zip = makeZip([
      { name: 'TVBox/config.json', text: CONFIG },
      { name: '../evil.txt', text: 'x' },
    ]);
    const r = s.install('坏包', zip);
    assert.equal(r.ok, false);
    assert.match(r.error ?? '', /越界|不安全/);
    assert.equal(s.list().length, 0);
  });
});

test('包里没有任何站点配置 → ok 但没有 main（UI 据此提示用户）', () => {
  withStore((s) => {
    const r = s.install('空包', makeZip([{ name: 'TVBox/js/rule.js', text: 'var rule={}' }]));
    assert.equal(r.ok, true);
    assert.equal(r.pkg?.configs.length, 0);
    assert.equal(r.main, undefined);
  });
});
