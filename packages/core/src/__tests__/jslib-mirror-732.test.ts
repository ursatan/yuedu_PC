/**
 * `#732` 外链脚本本地镜像 / 离线缓存 —— 判据回归锁。
 *
 * 为什么要锁住这些行为：Movieffm（qyyuapi 系）的外链主机在本机十次里八次 TCP/TLS 挂死，
 * 镜像命中是唯一稳定路径。任何一条判据回退（比如「镜像与 meta 不一致却照用」、
 * 「关闭开关无效」），都会让引擎回到「明明有本地文件还去赌网络」的形态。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

import {
  jsMirrorEnabled,
  jsMirrorRelPath,
  jsMirrorRoot,
  readJsMirror,
  writeJsMirror,
  jsMirrorEtag,
  __resetJsMirrorWarningsForTest,
} from '../net/jslib-mirror';

const BODY = 'function Get(url) { return url; }\n';

function withMirrorDir<T>(fn: (dir: string) => T): T {
  const prevDir = process.env['YUEDU_JSLIB_MIRROR_DIR'];
  const prevOn = process.env['YUEDU_JSLIB_MIRROR'];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jslib-mirror-732-'));
  process.env['YUEDU_JSLIB_MIRROR_DIR'] = dir;
  delete process.env['YUEDU_JSLIB_MIRROR'];
  __resetJsMirrorWarningsForTest();
  try {
    return fn(dir);
  } finally {
    if (prevDir === undefined) delete process.env['YUEDU_JSLIB_MIRROR_DIR'];
    else process.env['YUEDU_JSLIB_MIRROR_DIR'] = prevDir;
    if (prevOn === undefined) delete process.env['YUEDU_JSLIB_MIRROR'];
    else process.env['YUEDU_JSLIB_MIRROR'] = prevOn;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('write → read 往返，并落 URL 映射目录 + 旁挂 meta（URL/时间/字节数/sha256）', () => {
  withMirrorDir((dir) => {
    const url = 'https://qyyuapi.com/dy/js/Movieffm/loginUrl.js';
    const rel = writeJsMirror(url, BODY, 'manual');
    assert.equal(rel, 'qyyuapi.com/dy/js/Movieffm/loginUrl.js');

    const abs = path.join(dir, ...rel!.split('/'));
    assert.equal(fs.readFileSync(abs, 'utf-8'), BODY);
    const meta = JSON.parse(fs.readFileSync(`${abs}.meta.json`, 'utf-8'));
    assert.equal(meta.url, url);
    assert.equal(meta.bytes, Buffer.byteLength(BODY, 'utf-8'));
    assert.equal(meta.sha256, createHash('sha256').update(BODY, 'utf-8').digest('hex'));
    assert.equal(meta.source, 'manual');
    assert.ok(!Number.isNaN(Date.parse(meta.fetchedAt)));

    const hit = readJsMirror(url);
    assert.equal(hit?.text, BODY);
    assert.equal(hit?.rel, rel);
    assert.equal(hit?.meta?.sha256, meta.sha256);
  });
});

test('未命中 ⇒ null（调用方回源）；空内容不写盘（避免把失败固化成永久空）', () => {
  withMirrorDir(() => {
    assert.equal(readJsMirror('https://qyyuapi.com/js/none.js'), null);
    assert.equal(writeJsMirror('https://qyyuapi.com/js/empty.js', '   \n'), null);
    assert.equal(readJsMirror('https://qyyuapi.com/js/empty.js'), null);
  });
});

test('镜像内容与 meta 不一致 ⇒ 按未命中回源（不把损坏文件当成功）', () => {
  withMirrorDir((dir) => {
    const url = 'https://qyyuapi.com/js/common.js';
    const rel = writeJsMirror(url, BODY)!;
    const abs = path.join(dir, ...rel.split('/'));
    fs.writeFileSync(abs, `${BODY}// tampered\n`, 'utf-8');
    assert.equal(readJsMirror(url), null);
  });
});

test('无 meta 的手工文件（用户直接丢进目录）⇒ 信任内容', () => {
  withMirrorDir((dir) => {
    const url = 'https://qyyuapi.com/js/manual.js';
    const abs = path.join(dir, 'qyyuapi.com', 'js', 'manual.js');
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, BODY, 'utf-8');
    assert.equal(readJsMirror(url)?.text, BODY);
  });
});

test('开关：YUEDU_JSLIB_MIRROR=0 ⇒ 读写都关闭（默认开启）', () => {
  withMirrorDir((dir) => {
    assert.equal(jsMirrorEnabled(), true);
    const url = 'https://qyyuapi.com/js/off.js';
    assert.ok(writeJsMirror(url, BODY));
    process.env['YUEDU_JSLIB_MIRROR'] = '0';
    assert.equal(jsMirrorEnabled(), false);
    assert.equal(readJsMirror(url), null);
    assert.equal(writeJsMirror('https://qyyuapi.com/js/off2.js', BODY), null);
    assert.ok(!fs.existsSync(path.join(dir, 'qyyuapi.com', 'js', 'off2.js')));
  });
});

test('同一 path 不同 query ⇒ 不同镜像文件（不互相覆盖）', () => {
  withMirrorDir(() => {
    const a = jsMirrorRelPath('https://qyyuapi.com/js/x.js?v=1');
    const b = jsMirrorRelPath('https://qyyuapi.com/js/x.js?v=2');
    assert.ok(a && b);
    assert.notEqual(a, b);
    assert.ok(a!.endsWith('x.js.__q' + createHash('sha256').update('?v=1', 'utf-8').digest('hex').slice(0, 8)));
  });
});

test('路径净化：`..` / 保留名 / 非法字符不会逃出镜像根', () => {
  withMirrorDir((dir) => {
    assert.equal(jsMirrorRelPath('ftp://qyyuapi.com/a.js'), null);
    assert.equal(jsMirrorRelPath('not-a-url'), null);
    assert.equal(jsMirrorRelPath('https://qyyuapi.com/'), 'qyyuapi.com/index.js');
    // URL 解析器本身会消掉 `..` 段（`/a/../b.js` → `/b.js`）；解码后残留的 `../` 由净化逻辑拍平
    const rel = jsMirrorRelPath('https://qyyuapi.com/a/%2e%2e/b.js')!;
    assert.equal(rel, 'qyyuapi.com/b.js');
    assert.equal(jsMirrorRelPath('https://qyyuapi.com/a/%2e%2e%2fx/b.js'), 'qyyuapi.com/a/.._x/b.js');
    assert.ok(path.resolve(dir, ...rel.split('/')).startsWith(path.resolve(dir) + path.sep));
  });
});

test('jsMirrorEtag：以内容 sha256 作合成 etag（用户换文件 ⇒ etag 变 ⇒ 源侧 Reload 重取）', () => {
  withMirrorDir(() => {
    const url = 'https://qyyuapi.com/js/etag.js';
    assert.equal(jsMirrorEtag(url), null);
    writeJsMirror(url, BODY);
    assert.equal(jsMirrorEtag(url), createHash('sha256').update(BODY, 'utf-8').digest('hex'));
  });
});

test('镜像根：YUEDU_JSLIB_MIRROR_DIR 覆盖，缺省落在 <data>/jslib-mirror', () => {
  withMirrorDir((dir) => {
    assert.equal(jsMirrorRoot(), path.resolve(dir));
  });
  const prevData = process.env['YUEDU_DATA_DIR'];
  const prevMirror = process.env['YUEDU_JSLIB_MIRROR_DIR'];
  delete process.env['YUEDU_JSLIB_MIRROR_DIR'];
  process.env['YUEDU_DATA_DIR'] = 'tmp-data-732';
  try {
    assert.equal(jsMirrorRoot(), path.resolve('tmp-data-732', 'jslib-mirror'));
  } finally {
    if (prevData === undefined) delete process.env['YUEDU_DATA_DIR'];
    else process.env['YUEDU_DATA_DIR'] = prevData;
    if (prevMirror === undefined) delete process.env['YUEDU_JSLIB_MIRROR_DIR'];
    else process.env['YUEDU_JSLIB_MIRROR_DIR'] = prevMirror;
  }
});
