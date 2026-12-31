/**
 * `#R35` Task 1：三处 Cookie 明文 → `sealJsonFile`（P0-01）的回归锁。
 *
 * 锁四件事（任务书 §1 的判据）：
 *  ① 写盘后磁盘上**搜不到明文值**（`grep '"value"'` = 0 的等价断言）；
 *  ② 旧明文文件 ⇒ 读到即就地迁移成密文，字段语义不变；
 *  ③ 故意损坏的密文 ⇒ 改名留档（`*.corrupt-<ts>`）+ 返回空，不崩；
 *  ④ 解密失败路径**不把明文回写磁盘**（`openJsonFile` 的失败分支只读）。
 *
 * 密钥用 `YUEDU_VAULT_KEY_FILE` 指到临时目录（`secret-vault` 会缓存首个密钥，
 * 而 `node --test` 每个文件一个进程 ⇒ 这里在**任何 seal 调用之前**设好）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { loadContextCookieFile } from '../browser-session';
import { createTtsCookieJar } from '../tts-cookies';
import { loadTvboxCookies, saveTvboxCookies } from '../tvbox-cookies';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r35-cookie-'));
process.env.YUEDU_VAULT_KEY_FILE = path.join(tmp, 'vault.key');

const dirOf = (name: string): string => {
  const d = path.join(tmp, name);
  fs.mkdirSync(d, { recursive: true });
  return d;
};

test('#R35 TTS Cookie 罐：落盘是密文，重启能读回，磁盘无明文', () => {
  const dir = dirOf('tts');
  const file = path.join(dir, 'tts-cookies.json');
  const jar = createTtsCookieJar(file);
  jar.absorb('e1', 'sid=SECRET-TTS-1; Path=/; HttpOnly');

  const raw = fs.readFileSync(file, 'utf8');
  assert.equal(raw.includes('SECRET-TTS-1'), false, '磁盘上不许出现明文 cookie 值');
  assert.equal(JSON.parse(raw).vault, 1, '落盘必须是 vault1 信封');

  const again = createTtsCookieJar(file);
  assert.equal(again.header('e1'), 'sid=SECRET-TTS-1', '重启后（新实例）仍读得回');
});

test('#R35 TTS Cookie 罐：旧明文就地迁移，字段不丢', () => {
  const dir = dirOf('tts-legacy');
  const file = path.join(dir, 'tts-cookies.json');
  fs.writeFileSync(file, JSON.stringify({ version: 1, jars: { e1: { a: '1', b: '2' } } }));

  const jar = createTtsCookieJar(file);
  assert.equal(jar.header('e1'), 'a=1; b=2', '迁移前后语义必须一致');
  const raw = fs.readFileSync(file, 'utf8');
  assert.equal(raw.includes('"a"'), false, '迁移后磁盘上不该再有明文字段');
  assert.equal(JSON.parse(raw).vault, 1);
});

test('#R35 TTS Cookie 罐：损坏密文 ⇒ 改名留档 + 按空罐继续（不删文件）', () => {
  const dir = dirOf('tts-corrupt');
  const file = path.join(dir, 'tts-cookies.json');
  fs.writeFileSync(file, JSON.stringify({ vault: 1, alg: 'aes-256-gcm', data: 'vault1:AAAA' }));

  const jar = createTtsCookieJar(file);
  assert.equal(jar.header('e1'), '', '解不开就按空罐');
  assert.equal(fs.existsSync(file), false, '坏文件必须被改名腾开（否则下次写会覆盖它）');
  const bad = fs.readdirSync(dir).filter((f) => /^tts-cookies\.json\.corrupt-/.test(f));
  assert.equal(bad.length, 1, `必须有 1 份留档，实际：${bad.join(',') || '无'}`);
  assert.equal(fs.existsSync(path.join(dir, bad[0]!)), true, '留档文件要在盘上');
});

test('#R35 TVBox Cookie：落盘密文 / 明文迁移 / 坏文件留档', () => {
  const dir = dirOf('tvbox');
  saveTvboxCookies(dir, { global: 'G=SECRET-TV-1', bySite: { s1: 'S=1' }, byPan: { quark: 'Q=1' } });
  const raw = fs.readFileSync(path.join(dir, 'tvbox-cookies.json'), 'utf8');
  assert.equal(raw.includes('SECRET-TV-1'), false, '磁盘上不许出现明文');
  assert.deepEqual(loadTvboxCookies(dir), { global: 'G=SECRET-TV-1', bySite: { s1: 'S=1' }, byPan: { quark: 'Q=1' } });

  const legacy = dirOf('tvbox-legacy');
  fs.writeFileSync(path.join(legacy, 'tvbox-cookies.json'), JSON.stringify({ global: 'OLD=1', bySite: { a: 'b' } }));
  assert.equal(loadTvboxCookies(legacy).global, 'OLD=1');
  assert.equal(fs.readFileSync(path.join(legacy, 'tvbox-cookies.json'), 'utf8').includes('OLD=1'), false, '旧明文要就地迁移');

  const bad = dirOf('tvbox-corrupt');
  fs.writeFileSync(path.join(bad, 'tvbox-cookies.json'), JSON.stringify({ vault: 1, data: 'vault1:AAAA' }));
  assert.deepEqual(loadTvboxCookies(bad), { global: '', bySite: {}, byPan: {} });
  assert.equal(fs.readdirSync(bad).filter((f) => /\.corrupt-/.test(f)).length, 1);
});

test('#R35 浏览器会话 Cookie：封套往返 / 旧明文迁移 / 坏文件留档', () => {
  const dir = dirOf('ctx');
  const f = path.join(dir, 'ctx-cookies.json');
  const list = [{ name: 'cf_clearance', value: 'SECRET-CF-1', domain: 'a.test', path: '/' }];

  // 写路径：与 saveContextCookies 同一函数（`sealJsonFile`）⇒ 这里直接验读侧的三种输入
  fs.writeFileSync(f, JSON.stringify(list));
  assert.deepEqual(loadContextCookieFile(dir), list, '旧明文要能读，且语义不变');
  assert.equal(fs.readFileSync(f, 'utf8').includes('SECRET-CF-1'), false, '读一次即迁移成密文');

  const again = loadContextCookieFile(dir);
  assert.deepEqual(again, list, '迁移后的密文要能原样读回');

  const badDir = dirOf('ctx-corrupt');
  fs.writeFileSync(path.join(badDir, 'ctx-cookies.json'), JSON.stringify({ vault: 1, data: 'vault1:AAAA' }));
  assert.deepEqual(loadContextCookieFile(badDir), [], '解不开按没有处理');
  assert.equal(fs.readdirSync(badDir).filter((x) => /\.corrupt-/.test(x)).length, 1, '坏文件必须留档');
});
