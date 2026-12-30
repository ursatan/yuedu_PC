/**
 * R53（B10 剩余）**术语锁**：11 组唯一叫法的「主叫法」必须真的出现在对应界面上。
 *
 * 为什么锁「存在」而不是「禁用词不出现」：本仓有多处**合法的复合词**
 * （首页「影院源 · MacCMS/TVBox」是用户 2026-12-21 的原话、小窗档位就叫「迷你」），
 * 简单禁词会把这些好文案误伤。这里只保证「每个概念都有一个固定说法，且没被悄悄改名」，
 * 词表与边界见 `docs/guides/terminology.md`。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (...p: string[]): string => fs.readFileSync(path.join(HERE, ...p), 'utf8');

const NAV = read('../src/layouts/MainLayout.vue');
const READER_OVERLAY = read('../src/components/ReaderOverlay.vue');
const VDETAIL = read('../src/components/VDetailOverlay.vue');
const PLAYER = read('../src/components/PlayerOverlay.vue');
const READER_STORE = read('../src/stores/reader.ts');
const TERMS = read('../../../docs/guides/terminology.md');

test('导航上的页面名固定：书架 / 影院 · 影视源 / 书院 · 书源 / 源管理 / 规则工坊', () => {
  for (const label of ['书架', '影院 · 影视源', '书院 · 书源', '源管理', '规则工坊', '阅读统计']) {
    assert.ok(NAV.includes(`label: '${label}'`), `导航里必须有「${label}」`);
  }
});

test('书籍侧：目录 / 正文 / 换源 三个词固定', () => {
  assert.match(READER_OVERLAY, /目录解析失败/, '书籍章节列表叫「目录」');
  assert.match(READER_OVERLAY, /小窗阅读/, '阅读小窗叫「小窗」');
  assert.match(READER_STORE, /正文加载失败/, '章节内容叫「正文」');
  assert.match(READER_STORE, /换源失败/, '切到同类另一个源叫「换源」');
});

test('影视侧：选集 / 线路 两个词固定', () => {
  assert.match(VDETAIL, /选集/, '影视剧集列表叫「选集」');
  assert.match(PLAYER, /换个线路/, '影视多线路叫「线路」');
});

test('术语表本身在册：11 组，编号连续', () => {
  for (let i = 1; i <= 11; i += 1) {
    assert.match(TERMS, new RegExp(`^\\| ${i} \\| `, 'm'), `术语表缺第 ${i} 组`);
  }
  assert.doesNotMatch(TERMS, /^\| 12 \| /m, '术语表只登记 11 组，多了要同步改口径');
});
