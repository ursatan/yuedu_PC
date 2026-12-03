/**
 * jar spider 响应解析用例（`#891` S6）。
 *
 * 样本取自真实 catvod spider（`boosj_open.js` 等的返回形状），
 * 重点锁住「空/非 JSON 不抛错」「字段名兼容」「pagecount 是字符串」三种现实情况。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {catvodPageInfo, parseCatvodList, pickVod, toUnifiedItems} from './response';

test('homeContent 样本：class + list 都能解出来', () => {
  const raw = JSON.stringify({
    class: [{ type_id: '1', type_name: '电影' }, { type_id: '2', type_name: '剧集' }],
    list: [
      { vod_id: '/v/1.html', vod_name: '电影甲', vod_pic: 'https://img/a.jpg', vod_remarks: '更新至3集' },
      { vod_id: '/v/2.html', vod_name: '电影乙' },
    ],
  });
  const r = parseCatvodList(raw);
  assert.equal(r.classes.length, 2);
  assert.equal(r.classes[1]?.type_name, '剧集');
  assert.equal(r.items.length, 2);

  const items = toUnifiedItems(r);
  assert.equal(items[0]?.title, '电影甲');
  assert.equal(items[0]?.cover, 'https://img/a.jpg');
  assert.equal(items[0]?.subtitle, '更新至3集');
  assert.equal(items[0]?.kind, 'video');
  assert.deepEqual(items[0]?.payload, { vodId: '/v/1.html' });
});

test('categoryContent 样本：pagecount 是字符串也要认', () => {
  const r = parseCatvodList(JSON.stringify({
    page: 2, pagecount: '12', limit: 30, total: 360,
    list: [{ vod_id: '3', vod_name: '丙' }],
  }));
  assert.equal(r.page, 2);
  assert.equal(r.pageCount, 12);
  assert.equal(r.total, 360);
  assert.equal(r.items.length, 1);
});

test('字段名兼容：id/name/pic 简写也能取', () => {
  const p = pickVod({ id: '9', name: '简写项', pic: 'https://i/b.jpg', note: 'HD' });
  assert.deepEqual(p, { id: '9', title: '简写项', pic: 'https://i/b.jpg', remarks: 'HD' });
});

/**
 * `#913` 真实样本（ikanbot）：`js2Proxy` 前缀拿不到时，`vod_pic` 是**裸 base64**。
 * 不能把这种串当 URL 交给浏览器（用户可见＝卡片无封面）。
 */
test('裸 base64 封面还原成图片直链；非 base64/相对路径原样返回', () => {
  const pic = 'aHR0cHM6Ly9pbWczLmRvdWJhbmlvLmNvbS92aWV3L3Bob3RvL3NfcmF0aW9fcG9zdGVyL3B1YmxpYy9wMjkzNTQ4ODYzMC5qcGc=';
  assert.equal(pickVod({ vod_id: '1', vod_name: '片', vod_pic: pic }).pic,
    'https://img3.doubanio.com/view/photo/s_ratio_poster/public/p2935488630.jpg');

  // 相对文件名/root 路径/已有 scheme 都不能被「解码」坏
  assert.equal(pickVod({ vod_id: '1', vod_name: 'a', vod_pic: 'p1.jpg' }).pic, 'p1.jpg');
  assert.equal(pickVod({ vod_id: '1', vod_name: 'a', vod_pic: '/upload/x.jpg' }).pic, '/upload/x.jpg');
  assert.equal(pickVod({ vod_id: '1', vod_name: 'a', vod_pic: 'https://i/b.jpg' }).pic, 'https://i/b.jpg');
  // 解出来不是 URL 的 base64 保持原样（不猜）
  const notUrl = Buffer.from('hello world!', 'utf8').toString('base64');
  assert.equal(pickVod({ vod_id: '1', vod_name: 'a', vod_pic: notUrl }).pic, notUrl);
});

test('msearch: 占位 id 带 searchOnly + title，前端据它跳搜索而不是详情', () => {
  const r = parseCatvodList(JSON.stringify({
    list: [
      { vod_id: 'msearch:36689621', vod_name: '今天是太阳雨', vod_pic: 'https://img/p.jpg' },
      { vod_id: 'normal-1', vod_name: '普通片' },
    ],
  }));
  const items = toUnifiedItems(r);
  assert.deepEqual(items[0]?.payload, { vodId: 'msearch:36689621', searchOnly: true, title: '今天是太阳雨' });
  assert.deepEqual(items[1]?.payload, { vodId: 'normal-1' }, '正常 id 不得被误标');
});

test('空串 / "null" / 非 JSON：给 reason 而不是抛错', () => {
  const a = parseCatvodList('');
  assert.equal(a.items.length, 0);
  assert.match(a.reason ?? '', /空结果/);

  const b = parseCatvodList('null');
  assert.equal(b.items.length, 0);

  const c = parseCatvodList('<html>拦截</html>');
  assert.equal(c.items.length, 0);
  assert.match(c.reason ?? '', /不是 JSON/);
});

test('空列表但给了分类：保留分类（首页常见），不算完全失败', () => {
  const r = parseCatvodList(JSON.stringify({ class: [{ type_id: '1', type_name: '电影' }], list: [] }));
  assert.equal(r.classes.length, 1);
  assert.equal(r.items.length, 0);
  assert.equal(r.reason, undefined, '有分类就不该判成失败');
});

/**
 * `#898` **缺 vod_id 的条目不再用标题兜底**（旧行为：卡片 id = 标题 ⇒ 点进去必失败）。
 *
 * 实证（B站「影视解说」`csp_Bili` 分类第一页第一条）：
 * `{"vod_id":"","vod_name":"一起看觀影团 古装经典","vod_pic":"…/live-key-frame/…"}`
 * —— 这是直播/合集位，没有 id；同页其余 19 条都是 `BV…` 能正常出详情。
 * 旧实现给它的 id 是标题 ⇒ `detailContent(["<标题>"])` 失败 ⇒ 用户以为整条源坏了。
 */
test('★ 缺 vod_id 的条目被丢弃（不再用标题当 id，避免「点进去详情获取失败」的死卡片）', () => {
  const items = toUnifiedItems(parseCatvodList(JSON.stringify({ list: [{ vod_name: '只有标题' }] })));
  assert.equal(items.length, 0);
});

test('有 vod_id 才产出条目（B站正常条目）', () => {
  const items = toUnifiedItems(
    parseCatvodList(JSON.stringify({ list: [{ vod_id: 'BV1yw1XzDEwe', vod_name: '解说' }] })),
  );
  assert.equal(items.length, 1);
  assert.equal(items[0]?.id, 'BV1yw1XzDEwe');
  assert.deepEqual(items[0]?.payload, { vodId: 'BV1yw1XzDEwe' });
});

test('全空条目被丢掉，不会产出空标题卡片', () => {
  const items = toUnifiedItems(parseCatvodList(JSON.stringify({ list: [{}, { vod_id: '' }] })));
  assert.equal(items.length, 0);
});

/**
 * `#905` 荐片（`#893j`）：spider 不返回 `pagecount` 时**不能判死没有下一页**。
 * 实测：`{"list":[…15 条…]}`（无 page/pagecount/total），第 2 页是另外 15 条，
 * 但旧口径 hasMore=false ⇒ 发现页「加载更多」点不动。
 */
test('★ 无 pagecount ⇒ 有内容就 hasMore=true（荐片可翻页）', () => {
  const p = catvodPageInfo({ page: 1, pageCount: 0, total: 0 }, 2, 15);
  assert.equal(p.page, 2, '回显请求页，别回 1');
  assert.equal(p.hasMore, true);
});

test('有 pagecount ⇒ 按它算（原逻辑不变）', () => {
  assert.equal(catvodPageInfo({ page: 1, pageCount: 12, total: 360 }, 1, 30).hasMore, true);
  assert.equal(catvodPageInfo({ page: 12, pageCount: 12, total: 360 }, 12, 30).hasMore, false);
});

test('对偶：本页空 ⇒ hasMore=false（没有内容就没有下一页）', () => {
  assert.equal(catvodPageInfo({ page: 1, pageCount: 0, total: 0 }, 1, 0).hasMore, false);
});
