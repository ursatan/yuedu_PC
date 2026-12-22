/**
 * R53（B10 剩余）**接线锁**：错误码 → 人话的「一处映射 + 一处消费」不能被旁路。
 *
 * 用户 2026-12-21 口径：断网截图里不该再出现 `@request` / `bad port`。
 * 判据（静态 + 纯函数）：
 *  ① 唯一实现在 `packages/core/src/contract/human-error.ts`，且从契约层出口导出；
 *  ② Web 只在 `api.ts` 消费它（`describeRunError`），并给商店/浮层提供 `humanizeThrown`；
 *  ③ 四个「用户最常撞见失败」的位置（播放 / 详情 / 正文 / 换源 / 目录）都接了它，
 *     不再出现裸的 `String(e instanceof Error ? e.message : e)`；
 *  ④ 断网两种元凶（`NETWORK@request`、`bad port`）经 `describeRunError` 后不再露内部串。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describeRunError } from '../src/api';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (...p: string[]): string => fs.readFileSync(path.join(HERE, ...p), 'utf8');

const API = read('../src/api.ts');
const PLAYER = read('../src/stores/player.ts');
const READER = read('../src/stores/reader.ts');
const VDETAIL = read('../src/components/VDetailOverlay.vue');
const READER_OVERLAY = read('../src/components/ReaderOverlay.vue');
const CORE_HUMAN = read('../../../packages/core/src/contract/human-error.ts');
const CORE_CONTRACT_INDEX = read('../../../packages/core/src/contract/index.ts');

test('① 唯一实现在 core 契约层，并从 `@yuedu/core/contract` 导出', () => {
  assert.match(CORE_HUMAN, /export function humanizeErrorText/);
  assert.match(CORE_HUMAN, /export function humanizeThrown/);
  // 只允许 import type（浏览器零依赖这条硬约束）
  const imports = CORE_HUMAN.match(/^import .*$/gm) ?? [];
  for (const line of imports) assert.match(line, /^import type /, `只许 import type：${line}`);
  assert.match(CORE_CONTRACT_INDEX, /export \* from '\.\/human-error';/);
});

test('② api.ts 是唯一消费点：describeRunError 先翻人话', () => {
  // R67：同一出口还多带了 `apiErrorText`（错误体取文本），所以不再钉死导入清单，
  // 只要求「从契约层导入」这一条不破。
  assert.match(API, /import \{[^}]*\bhumanizeErrorText\b[^}]*\} from '@yuedu\/core\/contract';/);
  assert.match(API, /export function describeRunError[\s\S]{0,600}humanizeErrorText\(tag\)/);
  assert.match(API, /humanizeErrorText\(`\$\{tag\}：\$\{reason\}`\)/);
});

test('③ 播放 / 详情 / 正文 / 换源 / 目录五个失败面都接了人话映射', () => {
  assert.match(PLAYER, /import \{ humanizeThrown \} from '@yuedu\/core\/contract';/);
  assert.match(PLAYER, /err\.value = '播放失败：' \+ humanizeThrown\(e\)/);
  assert.equal((PLAYER.match(/humanizeThrown\(e\)/g) ?? []).length, 3, '播放三条失败分支都要翻');

  assert.match(READER, /import \{ humanizeThrown \} from '@yuedu\/core\/contract';/);
  assert.match(READER, /detailErr\.value = '详情加载失败：' \+ humanizeThrown\(e\)/);
  assert.match(READER, /detailErr\.value = '正文加载失败（已自动重试一次）：' \+ humanizeThrown\(e\)/);
  assert.match(READER, /detailErr\.value = '换源失败：' \+ humanizeThrown\(e\)/);
  assert.doesNotMatch(READER, /detailErr\.value = ['"][^'"]*['"] \+ String\(e instanceof Error/, '不许再有裸的 e.message 拼进详情错误');

  assert.match(VDETAIL, /import \{ humanizeThrown \} from '@yuedu\/core\/contract';/);
  assert.match(VDETAIL, /errMsg\.value = '详情加载失败：' \+ humanizeThrown\(e\)/);

  assert.match(READER_OVERLAY, /import \{ humanizeErrorText \} from '@yuedu\/core\/contract';/);
  assert.match(READER_OVERLAY, /目录解析失败：\$\{humanizeErrorText\(err\)\}/);
});

test('④ 断网两种元凶经 describeRunError 后不再露内部串', () => {
  const a = describeRunError({ error: 'NETWORK@request' }, 502);
  const b = describeRunError({ error: 'NETWORK@request', detail: { input: 'bad port' } }, 502);
  for (const s of [a, b]) {
    assert.ok(!s.includes('@request'), `不许露 @request：${s}`);
    assert.ok(!/bad port/i.test(s), `不许露 bad port：${s}`);
    assert.match(s, /连不上站点/, s);
  }
});
