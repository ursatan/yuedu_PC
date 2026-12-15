/**
 * DEX 工具资产与产物缓存用例（`#891` D-S2）。
 *
 * 不真下 19MB：用注入的 `fetchBytes` 给一个最小 zip 夹具，
 * 验证「顶层目录剥离 / 就绪标记 / 产物缓存键」这三件最容易写错的事。
 */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createDexTool, DEX_CACHE_VERSION } from './dex';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) {
    c ^= b;
    for (let i = 0; i < 8; i += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** 最小 stored zip：带统一顶层目录 `dex-tools-vX/`，模拟真实发布包形状 */
function makeZip(entries: Array<[string, string]>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const n = Buffer.from(name, 'utf8');
    const d = Buffer.from(text, 'utf8');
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

test('ensure：剥掉发布包的顶层目录，工具落在 toolDir 根上', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dex-tool-test-'));
  try {
    const zip = makeZip([
      ['dex-tools-v2.4/', ''],
      ['dex-tools-v2.4/lib/tool.jar', 'FAKE'],
      ['dex-tools-v2.4/bin/run.sh', 'echo hi'],
    ]);
    const tool = createDexTool({
      assetsDir: join(dir, 'assets'),
      fetchBytes: async () => zip,
    });
    const home = await tool.ensure();
    assert.equal(existsSync(join(home, 'lib', 'tool.jar')), true, '顶层目录必须被剥掉');
    assert.equal(existsSync(join(home, 'dex-tools-v2.4', 'lib', 'tool.jar')), false);
    assert.equal(existsSync(join(home, '.ready')), true);

    // 第二次走标记，不再调 fetch
    let calls = 0;
    const again = createDexTool({
      assetsDir: join(dir, 'assets'),
      fetchBytes: async () => { calls += 1; return zip; },
    });
    await again.ensure();
    assert.equal(calls, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('失败时允许重试（不永久缓存 rejected promise）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dex-tool-retry-'));
  try {
    const tool = createDexTool({
      assetsDir: join(dir, 'assets'),
      fetchBytes: async () => { throw new Error('网络抖动'); },
    });
    await assert.rejects(tool.ensure(), /网络抖动/);
    // 第二次换成可用夹具，应该能成功
    const again = createDexTool({
      assetsDir: join(dir, 'assets'),
      fetchBytes: async () => makeZip([['dex-tools-v2.4/lib/tool.jar', 'OK']]),
    });
    await again.ensure();
    assert.equal(existsSync(join(again.toolDir, 'lib', 'tool.jar')), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cached：按内容哈希 + 缓存版本定位产物', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dex-cache-test-'));
  try {
    const src = join(dir, 'a.jar');
    writeFileSync(src, 'fake jar bytes');
    const tool = createDexTool({ assetsDir: join(dir, 'assets') });
    assert.equal(tool.cached(src), undefined);

    const hashDir = join(dir, 'assets', 'converted', `v${DEX_CACHE_VERSION}`);
    // 直接造一个假产物来验证查找规则（不跑真实 dex2jar）
    const h = createHash('sha256').update('fake jar bytes').digest('hex').slice(0, 20);
    mkdirSync(join(hashDir, h), { recursive: true });
    writeFileSync(join(hashDir, h, 'classes.jar'), 'converted');
    assert.equal(tool.cached(src), join(hashDir, h, 'classes.jar'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
