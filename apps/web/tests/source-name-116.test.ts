/**
 * R116：详情页 / 播放页的「来源」必须显示**源名称**，不能显示 sourceId。
 *
 * 用户 2026-12-27 实测：书架 → 详情页显示 `https___sudugu520.com`，点一次「规则工坊」才变成「速读谷」。
 * 根因：`curSourceName` / `playerSourceName` 只查**全量** `st.sources`，而书架/影视库路径
 * 不会调 `loadMeta()`（只有发现页/搜索页/工坊会）⇒ 走到 `|| id` 兜底。
 *
 * 这三条是静态锁（与 `source-jump-109` 同口径）：改回「只查 sources」或删掉 `loadSummary()` 触发都会红。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (p: string): string => fs.readFileSync(path.join(here, '..', 'src', p), 'utf8');

const READER = read('components/ReaderOverlay.vue');
const PLAYER = read('components/PlayerOverlay.vue');

test('R116 详情页「来源」：优先查轻量投影 pool，并保留 id 兜底', () => {
  assert.match(
    READER,
    /const hit = st\.pool\.find\(\(x\) => x\.id === id\) \?\? st\.sources\.find\(\(x\) => x\.id === id\);/,
    '必须 pool 优先 + 全量兜底（只查 sources 就是本次 bug）',
  );
  assert.match(READER, /return hit\?\.name \|\| id;/, '拿不到名称时才退回 id（不能显示空白）');
});

test('R116 详情页：浮层打开即拉 loadSummary（门闩在 store，重复调用无副作用）', () => {
  assert.match(
    READER,
    /watch\(\s*\(\) => \(r\.open \? r\.sourceId : ''\),\s*\(id\) => \{ if \(id\) void st\.loadSummary\(\); \},\s*\{ immediate: true \},\s*\);/,
    '详情页要在打开时把源投影拉起来，否则「来源」永远是 id',
  );
});

test('R116 播放页：同一处口径（pool 优先 + 打开即 loadSummary）', () => {
  assert.match(PLAYER, /const hit = st\.pool\.find\(\(x\) => x\.id === id\) \?\? st\.sources\.find\(\(x\) => x\.id === id\);/);
  assert.match(PLAYER, /if \(id\) void st\.loadSummary\(\);/, '播放页也要触发投影加载');
});
