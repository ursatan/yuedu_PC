/**
 * G 块嗅探纯函数的回归锁（`tsx --test` 口径，无 DOM / 无 store）。
 *
 * 判据全部逐字来自搬移前的 `ReaderOverlay.vue`（语义来源见 `utils/sniff-media.ts` 头注释）：
 * m3u8 / mp4 / webm 的 format 推断、相对地址与 data-url 不算同源备选、
 * 重复项不重复插入、三级优先级、非媒体（播放器页）判定。
 *
 * ⚠️ `webm` 一行是**现状**：core `inferPlayFormat` 只映射 m3u8/mp4/mp3 系列，
 *    webm 地址会被保留但**不带 format** —— 搬移不改语义，测试据实锁定。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ensureCurrentItem,
  isLikelyPlayerPageUrl,
  normalizeLiveMedia,
  pickSniffUrl,
  sameOriginAlternatives,
} from '../src/utils/sniff-media';

/* ---------------- ① 归一：format 推断（m3u8 / mp4 / webm） ---------------- */

const FORMAT_CASES: Array<{ name: string; url: string; format: string | undefined }> = [
  { name: 'm3u8 绝对地址 ⇒ format=m3u8', url: 'https://cdn.example/v/a.m3u8', format: 'm3u8' },
  { name: 'mp4 绝对地址 ⇒ format=mp4', url: 'https://cdn.example/v/a.mp4', format: 'mp4' },
  { name: 'webm（现状不映射 format，地址保留）', url: 'https://cdn.example/v/a.webm', format: undefined },
];

for (const c of FORMAT_CASES) {
  test(`normalizeLiveMedia：${c.name}`, () => {
    const r = normalizeLiveMedia([{ u: c.url, t: ' 第1集 ' }], c.url);
    assert.equal(r.items.length, 1);
    assert.equal(r.items[0]?.url, c.url);
    assert.equal(r.items[0]?.format, c.format);
    assert.equal(r.items[0]?.title, '第1集'); // 集名只 trim
    assert.equal(r.cur, c.url);
  });
}

test('normalizeLiveMedia：cur 缺失 ⇒ 落到第一条；播放器页包直链 ⇒ 解包内层', () => {
  const wrapped = 'https://p.example/t2player.html?url=https%3A%2F%2Fcdn.example%2Fv%2Fb.m3u8';
  const r = normalizeLiveMedia([{ u: wrapped }], '');
  assert.equal(r.items[0]?.url, 'https://cdn.example/v/b.m3u8');
  assert.equal(r.cur, 'https://cdn.example/v/b.m3u8');
  assert.deepEqual(normalizeLiveMedia([], ''), { items: [], cur: '' });
});

/* ---------------- ② 相对地址 / data-url 不算同源备选 ---------------- */

test('sameOriginAlternatives：相对地址与 data-url 一律丢弃，只留同源绝对地址', () => {
  const main = 'https://a.example/x/v.m3u8';
  const alts = [
    '/rel/v2.m3u8', // 根相对：new URL 抛错 ⇒ 丢弃
    '//a.example/v3.m3u8', // 协议相对：同样不可解析 ⇒ 丢弃
    'data:video/mp4;base64,AAAA', // data-url：origin 为 null ≠ 主候选 ⇒ 丢弃
    'https://b.example/v4.m3u8', // 异源 ⇒ 丢弃
    'https://a.example/v5.m3u8', // 同源 ⇒ 保留
  ];
  assert.deepEqual(sameOriginAlternatives(main, alts), ['https://a.example/v5.m3u8']);
  assert.deepEqual(sameOriginAlternatives('not a url', ['https://a.example/v5.m3u8']), []);
});

/* ---------------- ③ 去重：cur 已在列表就不重复插入 ---------------- */

test('ensureCurrentItem：cur 已在列表 ⇒ 原样返回（不重复插入），索引指向它', () => {
  const items = [{ url: 'https://cdn.example/a.m3u8', format: 'm3u8' }, { url: 'https://cdn.example/b.mp4' }];
  const hit = ensureCurrentItem(items, 'https://cdn.example/b.mp4');
  assert.equal(hit.index, 1);
  assert.deepEqual(hit.items, items);
  // 列表里已有的重复项**不去重**（现状：原样保留，别顺手改）
  const dup = ensureCurrentItem([{ url: 'https://cdn.example/a.m3u8' }, { url: 'https://cdn.example/a.m3u8' }], 'https://cdn.example/a.m3u8');
  assert.equal(dup.items.length, 2);
});

test('ensureCurrentItem：cur 不在列表 ⇒ 补到第一条并按 core 推断 format', () => {
  const items = [{ url: 'https://cdn.example/a.m3u8', format: 'm3u8' }];
  const miss = ensureCurrentItem(items, 'https://cdn.example/c.m3u8');
  assert.equal(miss.index, 0);
  assert.equal(miss.items.length, 2);
  assert.deepEqual(miss.items[0], { url: 'https://cdn.example/c.m3u8', format: 'm3u8' });
  // 不可推断格式时只补 url（与搬移前一致：`unknown` 不写字段）
  const unknown = ensureCurrentItem(items, 'https://cdn.example/play/123');
  assert.deepEqual(unknown.items[0], { url: 'https://cdn.example/play/123' });
});

/* ---------------- ④ 优先级：LIVE > NAV > 章级；file/audio 不显示 ---------------- */

const PRIORITY_CASES: Array<{ name: string; input: Parameters<typeof pickSniffUrl>[0]; want: string }> = [
  {
    name: '三路都有 ⇒ LIVE 优先',
    input: { kind: 'video', liveCur: 'live.m3u8', navUrl: 'nav.m3u8', chapterMediaUrl: 'chapter.m3u8' },
    want: 'live.m3u8',
  },
  {
    name: '无 LIVE ⇒ NAV 优先于章级',
    input: { kind: 'video', liveCur: '', navUrl: 'nav.m3u8', chapterMediaUrl: 'chapter.m3u8' },
    want: 'nav.m3u8',
  },
  {
    name: '只有章级 ⇒ 用章级',
    input: { kind: 'video', liveCur: '', navUrl: '', chapterMediaUrl: 'chapter.m3u8' },
    want: 'chapter.m3u8',
  },
  {
    name: '三路都空 ⇒ 空串（嗅探条不显示）',
    input: { kind: 'video', liveCur: '', navUrl: '', chapterMediaUrl: '' },
    want: '',
  },
  {
    name: 'kind=file/audio ⇒ 一律空串（正文区另有入口）',
    input: { kind: 'audio', liveCur: 'live.m3u8', navUrl: 'nav.m3u8', chapterMediaUrl: 'chapter.m3u8' },
    want: '',
  },
];

for (const c of PRIORITY_CASES) {
  test(`pickSniffUrl：${c.name}`, () => {
    assert.equal(pickSniffUrl(c.input), c.want);
  });
}

/* ---------------- ⑤ 非媒体判定：播放器页 vs 直链 ---------------- */

const PLAYER_PAGE_CASES: Array<{ url: string; playerPage: boolean }> = [
  { url: 'https://cdn.example/v/a.m3u8', playerPage: false },
  { url: 'https://cdn.example/v/a.mp4?a=1', playerPage: false },
  { url: 'https://cdn.example/v/a.webm', playerPage: false },
  { url: 'https://cdn.example/api/m3u8/proxy?id=1', playerPage: false }, // 路径含 /m3u8
  { url: 'https://site.example/play/12345', playerPage: true }, // 播放器页（无扩展名）
  { url: '', playerPage: false },
];

test('isLikelyPlayerPageUrl：媒体直链判 false、播放器页判 true、空串 false', () => {
  for (const c of PLAYER_PAGE_CASES) {
    assert.equal(isLikelyPlayerPageUrl(c.url), c.playerPage, c.url);
  }
});
