/**
 * `isDexJar` 用例（`#891` S6）。
 *
 * 它决定「要不要走 dex2jar」——判错会把普通 jar 丢进转换器（白跑一次），
 * 或把 DEX 直接塞给 JVM（一句 `Invalid or corrupt jarfile`，很难看出真因）。
 */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { isArmOnlyGuardJar, isDexJar } from './tvbox-jar-runtime';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) {
    c ^= b;
    for (let i = 0; i < 8; i += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** 最小 stored zip（只要 entries 名字对，内容无所谓） */
function makeZip(entries: string[]): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const name of entries) {
    const n = Buffer.from(name, 'utf8');
    const d = Buffer.from('x');
    const crc = crc32(d);
    const loc = Buffer.alloc(30);
    loc.writeUInt32LE(0x04034b50, 0);
    loc.writeUInt16LE(20, 4);
    loc.writeUInt32LE(crc, 14);
    loc.writeUInt32LE(d.length, 18);
    loc.writeUInt32LE(d.length, 22);
    loc.writeUInt16LE(n.length, 26);
    locals.push(loc, n, d);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(d.length, 20);
    cen.writeUInt32LE(d.length, 24);
    cen.writeUInt16LE(n.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, n);
    offset += loc.length + n.length + d.length;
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

test('isDexJar：只有 classes.dex → true（需要 dex2jar）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'isdex-'));
  try {
    const p = join(dir, 'a.jar');
    writeFileSync(p, makeZip(['classes.dex', 'META-INF/MANIFEST.MF']));
    assert.equal(isDexJar(p), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('isDexJar：有 .class → false（普通 JVM jar，不需要转换）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'isdex-'));
  try {
    const p = join(dir, 'b.jar');
    writeFileSync(p, makeZip(['com/x/Y.class']));
    assert.equal(isDexJar(p), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('isDexJar：坏文件 → false（当成普通 jar，交给 JVM 报错而不是误转）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'isdex-'));
  try {
    const p = join(dir, 'bad.jar');
    writeFileSync(p, 'not a zip');
    assert.equal(isDexJar(p), false);
    assert.equal(isDexJar(join(dir, 'missing.jar')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('isArmOnlyGuardJar：wexguard ARM .so + classes.dex → true', () => {
  const dir = mkdtempSync(join(tmpdir(), 'guard-'));
  try {
    const p = join(dir, 'guard.jar');
    writeFileSync(p, makeZip(['classes.dex', 'assets/wexguard_v7.so', 'assets/wexguard_v8.so', 'assets/wexshinidie.guard']));
    assert.equal(isArmOnlyGuardJar(p), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('isArmOnlyGuardJar：普通 dex / 普通 class / 带 x86 库 → false', () => {
  const dir = mkdtempSync(join(tmpdir(), 'guard-'));
  try {
    const dex = join(dir, 'dex.jar');
    writeFileSync(dex, makeZip(['classes.dex', 'assets/other.so']));
    assert.equal(isArmOnlyGuardJar(dex), false);

    const cls = join(dir, 'class.jar');
    writeFileSync(cls, makeZip(['com/x/Y.class']));
    assert.equal(isArmOnlyGuardJar(cls), false);

    const mixed = join(dir, 'mixed.jar');
    writeFileSync(mixed, makeZip(['classes.dex', 'assets/wexguard_v8.so', 'assets/wexguard_x86_64.so']));
    assert.equal(isArmOnlyGuardJar(mixed), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
