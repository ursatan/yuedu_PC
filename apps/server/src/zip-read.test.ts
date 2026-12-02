/**
 * ZIP 读取器用例（`#891` B3）。
 *
 * 夹具自己造：Node 没有内置 zip 写库，测试里写一个「最小 stored/deflate 写器」即可，
 * 这样既不用引依赖，也能精确控制危险条目（`../`、绝对路径、符号链接）。
 */

import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { test } from 'node:test';

import { readZip, safeEntryPath } from './zip-read';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) {
    c ^= b;
    for (let i = 0; i < 8; i += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

interface Entry { name: string; text: string; method?: 0 | 8; mode?: number }

/** 造一个最小 zip（stored 或 deflate，无加密无 Zip64） */
function makeZip(entries: Entry[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const plain = Buffer.from(e.text, 'utf8');
    const method = e.method ?? 0;
    const data = method === 8 ? deflateRawSync(plain) : plain;
    const crc = crc32(plain);

    const loc = Buffer.alloc(30);
    loc.writeUInt32LE(0x04034b50, 0);
    loc.writeUInt16LE(20, 4); // version needed
    loc.writeUInt16LE(0, 6); // flags
    loc.writeUInt16LE(method, 8);
    loc.writeUInt16LE(0, 10); // time
    loc.writeUInt16LE(0, 12); // date
    loc.writeUInt32LE(crc, 14);
    loc.writeUInt32LE(data.length, 18);
    loc.writeUInt32LE(plain.length, 22);
    loc.writeUInt16LE(name.length, 26);
    loc.writeUInt16LE(0, 28);
    parts.push(loc, name, data);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4); // made by
    cen.writeUInt16LE(20, 6); // needed
    cen.writeUInt16LE(0, 8); // flags
    cen.writeUInt16LE(method, 10);
    cen.writeUInt16LE(0, 12);
    cen.writeUInt16LE(0, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(data.length, 20);
    cen.writeUInt32LE(plain.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt16LE(0, 30); // extra
    cen.writeUInt16LE(0, 32); // comment
    cen.writeUInt16LE(0, 34); // disk
    cen.writeUInt16LE(0, 36); // internal attr
    cen.writeUInt32LE(((e.mode ?? 0) & 0xffff) * 0x10000, 38); // external attrs
    cen.writeUInt32LE(offset, 42);
    central.push(cen, name);

    offset += loc.length + name.length + data.length;
  }

  const cenBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cenBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...parts, cenBuf, eocd]);
}

test('stored：能读出文件名与内容', () => {
  const z = readZip(makeZip([
    { name: 'TVBox/config.json', text: '{"sites":[]}' },
    { name: 'TVBox/lib/a.json', text: '{}' },
  ]));
  assert.equal(z.ok, true, z.reason);
  assert.equal(z.entries.length, 2);
  assert.equal(z.entries[0]?.name, 'TVBox/config.json');
  assert.equal(z.entries[0]?.data.toString('utf8'), '{"sites":[]}');
});

test('deflate：能正确 inflate', () => {
  const text = '{"sites":[' + '{"key":"a"},'.repeat(100) + ']}';
  const z = readZip(makeZip([{ name: 'api.json', text, method: 8 }]));
  assert.equal(z.ok, true, z.reason);
  assert.equal(z.entries[0]?.data.toString('utf8'), text);
});

test('目录条目被跳过，不影响文件', () => {
  const z = readZip(makeZip([
    { name: 'TVBox/', text: '' },
    { name: 'TVBox/a.json', text: '{}' },
  ]));
  assert.equal(z.ok, true);
  assert.equal(z.entries.length, 1);
  assert.equal(z.skipped.length, 1);
});

test('符号链接被跳过（哪怕名字看起来无害）', () => {
  const z = readZip(makeZip([
    { name: 'TVBox/link', text: '/etc/passwd', mode: 0o120777 },
    { name: 'TVBox/a.json', text: '{}' },
  ]));
  assert.equal(z.ok, true);
  assert.equal(z.entries.length, 1, '符号链接不能变成普通文件落盘');
  assert.match(z.skipped[0] ?? '', /符号链接/);
});

test('路径穿越一律中止（zip 是用户从网上下的，不可信）', () => {
  for (const bad of ['../evil.txt', 'TVBox/../../evil.txt', '/etc/passwd', 'C:\\Windows\\evil.txt']) {
    const z = readZip(makeZip([{ name: bad, text: 'x' }]));
    assert.equal(z.ok, false, `${bad} 应被拒绝`);
    assert.match(z.reason ?? '', /不安全|损坏/);
  }
});

test('safeEntryPath：普通嵌套路径允许；出现 .. 一律拒绝（fail closed）', () => {
  assert.equal(safeEntryPath('TVBox/lib/a.json'), 'TVBox/lib/a.json');
  assert.equal(safeEntryPath('TVBox\\lib\\a.json'), 'TVBox/lib/a.json');
  assert.equal(safeEntryPath('./a.json'), 'a.json');
  // 即便规范化后仍在根内，也不放过：zip 来自不可信来源，任何 .. 都是危险信号
  assert.equal(safeEntryPath('TVBox/lib/../a.json'), undefined);
  assert.equal(safeEntryPath(''), undefined);
});

test('不是 zip / 被截断 → 明确失败，不返回半个包', () => {
  const z1 = readZip(Buffer.from('this is not a zip file at all....'));
  assert.equal(z1.ok, false);
  assert.equal(z1.entries.length, 0);
  assert.match(z1.reason ?? '', /中央目录/);

  const full = makeZip([{ name: 'a.json', text: '{}' }]);
  const z2 = readZip(full.subarray(0, full.length - 10));
  assert.equal(z2.ok, false);
  assert.equal(z2.entries.length, 0);
});
