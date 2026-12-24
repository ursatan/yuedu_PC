/**
 * R84 `P1-7`：TTS 引擎配置（`data/tts-engines.json`，可能含 `Authorization: Bearer <KEY>`）落盘加密。
 *
 * 锁四件事：
 *  ① 写盘后磁盘上是 vault1 信封、**搜不到 Key 明文**（重启读回语义不变，权限仍 `0600`）；
 *  ② R84 之前的旧明文文件 ⇒ 读到即就地迁移成密文，字段不丢；
 *  ③ 信封解不开（密钥丢失/损坏）⇒ 留档 `.corrupt-<ts>` + 按「什么都没配」继续，**不崩**；
 *  ④ 明文但坏 JSON ⇒ **既不迁移也不覆盖**（`#820` 的「不静默改文件」纪律），只按空配置读。
 *
 * 密钥用 `YUEDU_VAULT_KEY_FILE` 指到临时目录（`secret-vault` 会缓存首个密钥，
 * 而 `node --test` 每个文件一个进程 ⇒ 必须在任何 seal 调用之前设好）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { createTtsStore } from '../tts-store';

const SECRET_KEY = 'sk-r84-tts-must-not-be-plaintext';
const POSIX = process.platform !== 'win32';

const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r84-tts-key-'));
process.env.YUEDU_VAULT_KEY_FILE = path.join(keyDir, 'vault.key');

function tmpFile(name = 'tts-engines.json'): { file: string; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r84-tts-seal-'));
  return { file: path.join(dir, name), dir };
}

const modeOf = (file: string): number => fs.statSync(file).mode & 0o777;

test('#R84 ① 落盘即密文：磁盘上无 Key 明文，重启读回语义不变，权限仍 0600', () => {
  const { file } = tmpFile();
  const store = createTtsStore(file);
  const up = store.upsertEngine({
    name: 'r84',
    url: 'https://tts.test/speak?t={{speakText}}',
    enabled: true,
    header: `Authorization: Bearer ${SECRET_KEY}`,
  });
  assert.equal(up.ok, true, '写入必须成功');

  const raw = fs.readFileSync(file, 'utf8');
  assert.equal(raw.includes(SECRET_KEY), false, '磁盘上不许出现 Key 明文');
  assert.equal(JSON.parse(raw).vault, 1, '落盘必须是 vault1 信封');
  if (POSIX) assert.equal(modeOf(file), 0o600, `权限必须仍收紧到 0600，实际 ${modeOf(file).toString(8)}`);

  const again = createTtsStore(file).read();
  assert.equal(again.engines.length, 1, '新进程（新 store）必须读回同一条');
  assert.equal(again.engines[0]?.header, `Authorization: Bearer ${SECRET_KEY}`, 'Key 必须原样解回来');
  assert.equal(again.engines[0]?.enabled, true, '引擎级的 enabled 也要在信封往返里保住');
});

test('#R84 ② 旧明文就地迁移：字段不丢，迁完磁盘无明文', () => {
  const { file } = tmpFile();
  const legacy = JSON.stringify(
    {
      enabled: true,
      engines: [
        {
          id: 'tts-legacy-r84',
          name: 'legacy',
          url: 'https://legacy.test/tts?t={{speakText}}',
          header: `Authorization: Bearer ${SECRET_KEY}`,
        },
      ],
    },
    null,
    2,
  );
  fs.writeFileSync(file, legacy, 'utf-8');

  const cfg = createTtsStore(file).read();
  assert.equal(cfg.engines.length, 1, '旧明文必须照读（升级不能丢配置）');
  assert.equal(cfg.engines[0]?.header, `Authorization: Bearer ${SECRET_KEY}`, 'Key 必须原样读出');

  const migrated = fs.readFileSync(file, 'utf8');
  assert.equal(migrated.includes(SECRET_KEY), false, '迁移后磁盘上不许再有明文 Key');
  assert.equal(JSON.parse(migrated).vault, 1, '迁移后必须是 vault1 信封');
  if (POSIX) assert.equal(modeOf(file), 0o600, `迁移写盘后权限仍须 0600，实际 ${modeOf(file).toString(8)}`);

  const again = createTtsStore(file).read();
  assert.equal(again.engines.length, 1, '迁移后的密文必须能被新实例读回');
  assert.equal(again.engines[0]?.header, `Authorization: Bearer ${SECRET_KEY}`);
});

test('#R84 ③ 信封解不开 ⇒ 留档 .corrupt-<ts> + 按空配置继续，后续写入仍是密文', () => {
  const { file, dir } = tmpFile();
  fs.writeFileSync(file, JSON.stringify({ vault: 1, alg: 'aes-256-gcm', data: 'vault1:AAAA' }), 'utf-8');

  const store = createTtsStore(file);
  const cfg = store.read();
  assert.equal(cfg.enabled, false, '解不开按「什么都没配」（默认关）');
  assert.deepEqual(cfg.engines, []);
  assert.equal(fs.existsSync(file), false, '坏文件必须被改名腾开（否则下次保存会静默覆盖）');
  const bad = fs.readdirSync(dir).filter((f) => /^tts-engines\.json\.corrupt-/.test(f));
  assert.equal(bad.length, 1, `必须有 1 份留档，实际：${bad.join(',') || '无'}`);

  // 留档之后照常可用：下一次写入重新落一份密文
  const up = store.upsertEngine({
    name: 'after-corrupt',
    url: 'https://tts.test/',
    header: `Authorization: Bearer ${SECRET_KEY}`,
  });
  assert.equal(up.ok, true, '坏文件腾开后必须能重新配置');
  const raw = fs.readFileSync(file, 'utf8');
  assert.equal(JSON.parse(raw).vault, 1);
  assert.equal(raw.includes(SECRET_KEY), false);
});

test('#R84 ④ 明文但坏 JSON：不迁移、不覆盖（文件逐字不变），只按空配置读', () => {
  const { file } = tmpFile();
  fs.writeFileSync(file, '{ this is not json', 'utf-8');
  const before = fs.readFileSync(file);

  const cfg = createTtsStore(file).read();
  assert.deepEqual(cfg.engines, [], '坏 JSON 按空配置读');
  assert.equal(fs.readFileSync(file).equals(before), true, '坏 JSON 不许被就地覆盖（留给人工修复）');
});
