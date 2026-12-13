/**
 * jar detail / play 解析用例（`#891`）。
 *
 * 样本按 catvod 真实形态写：`$$$` 分线路、`#` 分集、`$` 分名称与地址。
 * 重点锁住三个真实坑：剧集名里带 `$`、只有一条线路时标题要干净、`parse>0` 必须拒绝。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {unwrapSpiderLocalProxy, orderPlayGroups, parseCatvodDetail, parseCatvodPlay, parsePlayGroups, rewriteProxyUrl, toUnifiedDetail} from './detail';

test('parsePlayGroups：两条线路 × 各 2 集', () => {
  const g = parsePlayGroups('线路A$$$线路B', '第1集$http://a/1.m3u8#第2集$http://a/2.m3u8$$$第1集$http://b/1.m3u8');
  assert.equal(g.length, 2);
  assert.equal(g[0]?.flag, '线路A');
  assert.equal(g[0]?.episodes.length, 2);
  assert.equal(g[0]?.episodes[1]?.url, 'http://a/2.m3u8');
  assert.equal(g[1]?.episodes[0]?.url, 'http://b/1.m3u8');
});

test('parsePlayGroups：剧集名里带 $ 时，用最后一个 $ 切断（不能切坏地址）', () => {
  const g = parsePlayGroups('L', '第1集$特别篇$http://a/1.m3u8');
  assert.equal(g[0]?.episodes[0]?.name, '第1集$特别篇');
  assert.equal(g[0]?.episodes[0]?.url, 'http://a/1.m3u8');
});

test('parsePlayGroups：没有 from 时用「线路N」占位，结构保持一致', () => {
  const g = parsePlayGroups('', 'http://a/1.m3u8#http://a/2.m3u8');
  assert.equal(g.length, 1);
  assert.equal(g[0]?.flag, '线路1');
  assert.equal(g[0]?.episodes[0]?.name, '第1集', '无名称时按序号补');
});

test('parseCatvodDetail：字段与 meta 都取到', () => {
  const d = parseCatvodDetail(JSON.stringify({
    list: [{
      vod_id: '1', vod_name: '示例剧', vod_pic: 'http://i/p.jpg', vod_remarks: '更新至2集',
      vod_content: '简介文本', vod_year: '2024', vod_area: '大陆', vod_actor: '张三,李四',
      vod_play_from: 'L1$$$L2', vod_play_url: '第1集$http://a/1.m3u8$$$第1集$http://b/1.m3u8',
    }],
  }));
  assert.equal(d.title, '示例剧');
  assert.equal(d.cover, 'http://i/p.jpg');
  assert.equal(d.summary, '简介文本');
  assert.equal(d.meta['年份'], '2024');
  assert.equal(d.groups.length, 2);
  assert.equal(d.reason, undefined);
});

test('toUnifiedDetail：多线路时标题带线路名，单线路保持干净', () => {
  const multi = toUnifiedDetail(parseCatvodDetail(JSON.stringify({
    list: [{ vod_name: 'A', vod_play_from: 'L1$$$L2',
      vod_play_url: '第1集$http://a/1.m3u8$$$第1集$http://b/1.m3u8' }],
  })), 'id1');
  assert.equal(multi.chapters?.length, 2 + 2, '2 行卷标题 + 2 集');
  assert.equal(multi.chapters?.[0]?.isVolume, true, '卷行承载线路');
  assert.equal(multi.chapters?.[1]?.payload && (multi.chapters[1].payload as {flag:string}).flag, 'L1');

  const single = toUnifiedDetail(parseCatvodDetail(JSON.stringify({
    list: [{ vod_name: 'B', vod_play_from: 'L1', vod_play_url: '第1集$http://a/1.m3u8' }],
  })), 'id2');
  assert.equal(single.chapters?.[0]?.title, '第1集');
  assert.deepEqual(single.chapters?.[0]?.payload, { flag: 'L1', url: 'http://a/1.m3u8' });
});

/**
 * `#915` 央视 `detail()` 只回 `{vod_id, vod_play_from, vod_play_url}`：
 * 解析层**不能**把 32 位 guid 回填成标题；空标题留给 `toUnifiedDetail` 用列表提示补。
 */
test('★ parseCatvodDetail：详情缺 vod_name 时不把 vod_id 当标题', () => {
  const d = parseCatvodDetail(JSON.stringify({
    list: [{ vod_id: 'd7153e48b87c4f78b94599ac1d398b16', vod_play_from: '视聚场',
      vod_play_url: '点击播放$https://hls/x.m3u8' }],
  }));
  assert.equal(d.title, '');
  assert.equal(d.cover, undefined);
});

test('★ toUnifiedDetail：用列表项提示补齐标题/封面', () => {
  const d = parseCatvodDetail(JSON.stringify({
    list: [{ vod_id: 'd7153e48b87c4f78b94599ac1d398b16', vod_play_from: '视聚场',
      vod_play_url: '点击播放$https://hls/x.m3u8' }],
  }));
  const u = toUnifiedDetail(d, 'd7153e48b87c4f78b94599ac1d398b16', {
    title: '《CCTV空中剧院》 20261023 黄梅戏《五月的鲜花》选场',
    cover: 'https://p5.img.cctvpic.com/fmspic/2026/10/23/x-1.jpg',
  });
  assert.equal(u.title, '《CCTV空中剧院》 20261023 黄梅戏《五月的鲜花》选场');
  assert.equal(u.cover, 'https://p5.img.cctvpic.com/fmspic/2026/10/23/x-1.jpg');
});

test('toUnifiedDetail：没有列表提示时仍退回 id（不返回空标题）', () => {
  const u = toUnifiedDetail(parseCatvodDetail(JSON.stringify({
    list: [{ vod_id: 'only-id', vod_play_from: 'L', vod_play_url: '第1集$http://a/1.m3u8' }],
  })), 'only-id');
  assert.equal(u.title, 'only-id');
});

test('toUnifiedDetail：没有线路 → tocError 说明原因（不让 UI 空着）', () => {
  const d = toUnifiedDetail(parseCatvodDetail(JSON.stringify({ list: [{ vod_name: 'C' }] })), 'id3');
  assert.equal(d.chapters?.length, 0);
  assert.match(d.tocError ?? '', /线路|剧集/);
});

test('parseCatvodDetail：空 / 非 JSON / 空列表都给 reason', () => {
  assert.match(parseCatvodDetail('').reason ?? '', /空结果/);
  assert.match(parseCatvodDetail('<html>').reason ?? '', /不是 JSON/);
  assert.match(parseCatvodDetail('{"list":[]}').reason ?? '', /详情列表为空/);
});

test('parseCatvodPlay：parse=0 → 直链 + header', () => {
  const p = parseCatvodPlay(JSON.stringify({ parse: 0, url: 'http://cdn/a.m3u8', header: { Referer: 'http://site/' } }));
  assert.equal(p.needParse, false);
  assert.equal(p.url, 'http://cdn/a.m3u8');
  assert.equal(p.headers?.['Referer'], 'http://site/');
});

test('★ parseCatvodPlay：parse>0 → needParse=true（本仓不内置解析，必须拒绝）', () => {
  const p = parseCatvodPlay(JSON.stringify({ parse: 1, playUrl: 'http://jx/?url=x', url: 'http://cdn/a.m3u8' }));
  assert.equal(p.needParse, true);
  assert.match(p.reason ?? '', /解析/);
});

test('parseCatvodPlay：裸 URL 字符串也能认（少数 spider 这么返回）', () => {
  assert.equal(parseCatvodPlay('http://cdn/a.mp4').url, 'http://cdn/a.mp4');
  assert.equal(parseCatvodPlay(JSON.stringify('http://cdn/b.mp4')).url, 'http://cdn/b.mp4');
});

test('parseCatvodPlay：没有 url、空响应都给 reason', () => {
  assert.match(parseCatvodPlay('{}').reason ?? '', /没有 url/);
  assert.match(parseCatvodPlay('').reason ?? '', /空结果/);
  assert.match(parseCatvodPlay('not json').reason ?? '', /不是 JSON/);
});

/**
 * `#941` 实测（B 站戏曲）：`playerContent` 的 `url` 是
 * `["流畅 360P","proxy://do=bili&aid=…&cid=…"]` 这种「清晰度 + 地址」数组。
 * 旧实现 `String(array)` 得到 `流畅 360P,proxy://…`，播放器直接报非法 URL。
 */
test('★ parseCatvodPlay：url 是 [清晰度, 地址] 数组时取地址，不拼成逗号串', () => {
  const p = parseCatvodPlay(JSON.stringify({
    parse: 0,
    url: ['流畅 360P', 'proxy://do=bili&aid=17882189&cid=29193382&qn=16&type=mpd'],
  }));
  assert.equal(p.url, 'proxy://do=bili&aid=17882189&cid=29193382&qn=16&type=mpd');
  assert.equal(p.needParse, false);
});

test('★ #941 rewriteProxyUrl：proxy:// → 本地 jar 代理路由，参数与 sid 都保留', () => {
  const u = rewriteProxyUrl('proxy://do=bili&aid=17882189&cid=29193382&qn=16&type=mpd', 'tvbox:bilixiqu');
  assert.match(u, /^\/api\/tvbox\/jar-proxy\?/);
  const q = new URLSearchParams(u.slice(u.indexOf('?') + 1));
  assert.equal(q.get('do'), 'bili');
  assert.equal(q.get('aid'), '17882189');
  assert.equal(q.get('cid'), '29193382');
  assert.equal(q.get('qn'), '16');
  assert.equal(q.get('type'), 'mpd');
  assert.equal(q.get('sid'), 'tvbox:bilixiqu');
});

test('★ parseCatvodPlay：数组里没有 scheme 时取末项（上游约定末项是地址）', () => {
  assert.equal(parseCatvodPlay(JSON.stringify({ url: ['高清', 'https://cdn/a.m3u8'] })).url, 'https://cdn/a.m3u8');
  assert.equal(parseCatvodPlay(JSON.stringify({ url: ['https://cdn/a.m3u8', 'https://cdn/b.m3u8'] })).url, 'https://cdn/a.m3u8');
});

/**
 * `#941` 实测（小猫漫剧 / 多多4K）：播放失败时 spider 回
 * `{"list":[],"msg":"请到配置中心配置百度网盘，夸克网盘，uc网盘cookie！"}`。
 * `msg` 必须原样带到原因里，否则用户只看到「播放返回里没有 url」，不知道该去配 cookie。
 */
test('★ parseCatvodPlay：把 spider 的 msg 带进 reason（缺网盘 cookie 等可操作原因）', () => {
  const a = parseCatvodPlay(JSON.stringify({ list: [], msg: '请到配置中心配置百度网盘，夸克网盘，uc网盘cookie！' }));
  assert.equal(a.url, undefined);
  assert.match(a.reason ?? '', /配置中心/);
  const b = parseCatvodPlay(JSON.stringify({ list: [], msg: '[quark](auth) 还没有配置夸克 Cookie，请先去配置中心登录夸克' }));
  assert.match(b.reason ?? '', /夸克 Cookie/);
});

test('多线路按「卷」分节：isVolume 行承载线路，集名干净（不再摊平 900 行）', () => {
  const d = toUnifiedDetail(parseCatvodDetail(JSON.stringify({
    list: [{
      vod_name: '示例剧',
      vod_play_from: '夸克$$$百度$$$UC',
      vod_play_url: '第1集$http://a/1.m3u8#第2集$http://a/2.m3u8$$$第1集$http://b/1.m3u8$$$第1集$http://c/1.m3u8',
    }],
  })), 'x');
  assert.equal(d.chapters?.length, 3 + 4, '3 行卷标题 + 4 集');
  const volumes = (d.chapters ?? []).filter((c) => c.isVolume);
  assert.deepEqual(volumes.map((v) => v.title), ['夸克', '百度', 'UC']);
  // 集名不再带「线路名 ·」前缀；payload 仍带 flag 供播放
  const ep1 = (d.chapters ?? []).find((c) => !c.isVolume);
  assert.equal(ep1?.title, '第1集');
  assert.deepEqual(ep1?.payload, { flag: '夸克', url: 'http://a/1.m3u8' });
});

test('单线路保持干净（无卷行）', () => {
  const d = toUnifiedDetail(parseCatvodDetail(JSON.stringify({
    list: [{ vod_name: 'B', vod_play_from: 'L1', vod_play_url: '第1集$http://a/1.m3u8' }],
  })), 'y');
  assert.equal(d.chapters?.length, 1);
  assert.equal(d.chapters?.[0]?.isVolume, undefined);
});

/**
 * `#899` 「点击换线」类占位线路排到最后（热播实测：第一条 178ms 本地失败，
 * 后两条才是正常 m3u8 —— 默认选第一条会让用户以为整条源播不了）。
 */
test('#899 名字带「换线/失效」的线路排到末尾，其余保持原顺序', () => {
  const groups = [
    { flag: '线路二 (点击换线)', episodes: [] },
    { flag: '线路三 (勿信广告)', episodes: [] },
    { flag: '线路四 (勿信广告)', episodes: [] },
  ];
  const ordered = orderPlayGroups(groups).map((g) => g.flag);
  assert.deepEqual(ordered, ['线路三 (勿信广告)', '线路四 (勿信广告)', '线路二 (点击换线)']);
});

test('#899 没有占位线路时顺序纹丝不动', () => {
  const groups = [{ flag: 'A' }, { flag: 'B' }];
  assert.deepEqual(orderPlayGroups(groups).map((g) => g.flag), ['A', 'B']);
});

/**
 * `#906` 夸克系 spider 返回的是**它自己进程的本地代理**（`127.0.0.1:7778/?url=<签名直链>`）。
 * 交给播放器就是「点了没反应」—— 真正能播的地址在 `url` 参数里。
 */
test('★ 拆掉 spider 的本地代理，取出签名直链', () => {
  const inner = 'https://dl-c-zb-u.drive.quark.cn/GxZRrr48%2Ff844.mkv?auth_key=1796370257-7215572-288620';
  const wrapped = `http://127.0.0.1:7778/?url=${encodeURIComponent(inner)}`;
  const out = parseCatvodPlay(JSON.stringify({ url: wrapped, header: { Referer: 'https://pan.quark.cn/' } }));
  assert.equal(out.url, inner);
  assert.equal(out.needParse, false);
});

test('对偶：非本机回环 / 没有 url 参数 ⇒ 原样返回（不猜）', () => {
  const direct = 'https://v.qq.com/a.m3u8';
  assert.equal(unwrapSpiderLocalProxy(direct), direct);
  assert.equal(unwrapSpiderLocalProxy('http://127.0.0.1:7778/proxy?u=abc'), 'http://127.0.0.1:7778/proxy?u=abc');
  // 套了两层也认（有的 spider 自己又包了一层）
  const inner = 'https://cdn.example.com/x.m3u8';
  const twice = `http://localhost:7778/?url=${encodeURIComponent(`http://127.0.0.1:7778/?url=${encodeURIComponent(inner)}`)}`;
  assert.equal(unwrapSpiderLocalProxy(twice), inner);
});

/** `#945` wexguard 系 spider 的本地代理：真地址被拆成 domain/path 两段 base64。 */
test('★ 拆 wex 本地代理（domain+path 双 base64）', () => {
  const url =
    'http://127.0.0.1:9978/proxy?do=WexAiYueYue' +
    '&domain=' + encodeURIComponent(Buffer.from('http://chw.ycblhs.com').toString('base64')) +
    '&path=' + encodeURIComponent(Buffer.from('/vod/m3u8/2/2026/11/201926/4606791/index3.m3u8').toString('base64')) +
    '&type=wexfnw.m3u8';
  assert.equal(unwrapSpiderLocalProxy(url), 'http://chw.ycblhs.com/vod/m3u8/2/2026/11/201926/4606791/index3.m3u8');
});

test('对偶：wex 形态里 base64 解不出 http 前缀 ⇒ 原样返回', () => {
  const bad = 'http://127.0.0.1:9978/proxy?domain=' + encodeURIComponent(Buffer.from('abc').toString('base64')) + '&path=' + encodeURIComponent(Buffer.from('/x').toString('base64'));
  assert.equal(unwrapSpiderLocalProxy(bad), bad);
});
