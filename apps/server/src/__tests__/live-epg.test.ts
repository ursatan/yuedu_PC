/**
 * `#914` EPG：XMLTV 解析（含 .gz）、tvg-id/频道名匹配、当前/下一档、缓存与超时。
 *
 * 这些点任意一条错都会让用户看到「节目单整片空白 / 时间差 8 小时 / 频道播的是别的台」，
 * 而 EPG 失败又必须**静默**，所以全部在纯函数与注入式 fetch 上锁死，不依赖外网。
 */
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { test } from 'node:test';

import {
  createEpgService,
  defaultEpgQueryNames,
  fetchXmltvText,
  gmt8DayText,
  matchEpg,
  normalizeChannelName,
  normalizeDefaultEpgName,
  parseJsonEpg,
  parseXmltvGuide,
  parseXmltvTime,
} from '../live-epg';

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<tv>
  <channel id="cctv1"><display-name lang="zh">CCTV-1 综合</display-name><display-name>CCTV1</display-name></channel>
  <channel id="hunan"><display-name>湖南卫视</display-name></channel>
  <programme start="20261201120000 +0800" stop="20261201130000 +0800" channel="cctv1">
    <title lang="zh">新闻30分 &amp; 天气预报</title>
    <desc><![CDATA[<b>午间</b>新闻]]></desc>
    <category>新闻</category>
  </programme>
  <programme start="20261201130000 +0800" stop="20261201140000 +0800" channel="cctv1">
    <title>电视剧</title>
  </programme>
  <programme start="20261201120000 +0800" channel="hunan">
    <title>午间新闻</title>
  </programme>
</tv>`;

test('XMLTV 时间：带时区换算成 epoch ms，非法时间返回 undefined', () => {
  assert.equal(parseXmltvTime('20261201120000 +0800'), Date.UTC(2026, 11, 1, 4, 0, 0));
  assert.equal(parseXmltvTime('20261201120000 -0500'), Date.UTC(2026, 11, 1, 17, 0, 0));
  assert.equal(parseXmltvTime('20261201120000'), new Date(2026, 11, 1, 12, 0, 0).getTime(), '无时区按本机时间');
  assert.equal(parseXmltvTime('20260230120000 +0800'), undefined, '2 月 30 日不得被 Date 静默顺延');
  assert.equal(parseXmltvTime('not-a-time'), undefined);
});

test('XMLTV 解析：频道别名、实体/CDATA、按 start 排序、缺失 stop 由下一档补齐', () => {
  const guide = parseXmltvGuide(XML);
  assert.equal(guide.channels.length, 2);
  assert.deepEqual(guide.channels[0]?.names, ['CCTV-1 综合', 'CCTV1']);

  const cctv = guide.programs.get('cctv1') ?? [];
  assert.equal(cctv.length, 2);
  assert.equal(cctv[0]?.title, '新闻30分 & 天气预报', '实体必须还原');
  assert.equal(cctv[0]?.desc, '午间新闻', 'CDATA 内的标签要剥掉');
  assert.equal(cctv[0]?.category, '新闻');

  const hunan = guide.programs.get('hunan') ?? [];
  assert.equal(hunan[0]?.stop, hunan[0]!.start + 60 * 60 * 1000, '末档缺 stop 给 1 小时兜底');
});

test('匹配：tvg-id 优先，其次频道名；全角/空白归一后可命中，匹配不到为 null', () => {
  const guide = parseXmltvGuide(XML);
  const now = Date.UTC(2026, 11, 1, 4, 30); // 2026-12-01 12:30 +0800
  const slots = matchEpg(
    guide,
    [
      { name: 'CCTV1', tvgId: 'hunan' },
      { name: 'cctv-1 综合' },
      { name: '不存在的台' },
      { name: '湖南卫视' },
    ],
    now,
  );
  assert.equal(slots[0]?.now?.title, '午间新闻', 'tvg-id 命中时不得被同名频道覆盖');
  assert.equal(slots[1]?.now?.title, '新闻30分 & 天气预报', '大小写/空白差异仍按名字命中');
  assert.equal(slots[2], null);
  assert.equal(slots[3]?.now?.title, '午间新闻');
  assert.equal(normalizeChannelName(' ＣＣＴＶ-１ '), 'cctv-1', 'NFKC 抹平全角');
});

test('当前/下一档：上一档结束时刻由下一档接棒；开播前只给 next；全天结束后为 null', () => {
  const guide = parseXmltvGuide(XML);
  const atStop = Date.UTC(2026, 11, 1, 5, 0); // 13:00 +0800，电视剧刚好开播
  const [slot] = matchEpg(guide, [{ tvgId: 'cctv1' }], atStop);
  assert.equal(slot?.now?.title, '电视剧', 'start == now 算当前档');

  const before = Date.UTC(2026, 11, 1, 1, 0); // 09:00 +0800，尚未开播
  const [early] = matchEpg(guide, [{ tvgId: 'cctv1' }], before);
  assert.equal(early?.now, undefined);
  assert.equal(early?.next?.title, '新闻30分 & 天气预报');

  const after = Date.UTC(2026, 11, 1, 7, 0); // 15:00 +0800，节目已结束
  assert.equal(matchEpg(guide, [{ tvgId: 'cctv1' }], after)[0], null);
});

test('抓取：gzip 魔数自动解压（.xml.gz 不带 Content-Encoding 也能读）', async () => {
  const gz = gzipSync(Buffer.from(XML));
  const fake: typeof fetch = async () =>
    new Response(gz, { status: 200, headers: { 'content-type': 'application/gzip' } });
  const text = await fetchXmltvText('http://epg.test/e.xml.gz', { fetchImpl: fake });
  assert.match(text, /<programme start="20261201120000 \+0800"/);
});

test('抓取：超时中止后服务返回 available:false（静默降级），原因可读', async () => {
  const hanging: typeof fetch = (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        const e = new Error('aborted');
        e.name = 'AbortError';
        reject(e);
      });
    });
  const service = createEpgService({ fetchImpl: hanging, timeoutMs: 20 });
  const r = await service.lookup('s1', 'http://epg.test/e.xml.gz', [{ name: 'CCTV1' }]);
  assert.equal(r.available, false);
  if (!r.available) assert.match(r.reason, /超时/);
});

test('缓存：成功结果 TTL 内复用；坏地址负缓存；invalidate 立即失效', async () => {
  let calls = 0;
  const ok: typeof fetch = async () => {
    calls += 1;
    return new Response(XML, { status: 200 });
  };
  const service = createEpgService({ fetchImpl: ok, ttlMs: 10 * 60_000, failTtlMs: 60_000 });
  const t0 = 1_000_000;
  const first = await service.lookup('s1', 'http://epg.test/e.xml', [{ tvgId: 'cctv1' }], t0);
  assert.ok(first.available);
  assert.equal(first.cached, false);
  const second = await service.lookup('s1', 'http://epg.test/e.xml', [{ tvgId: 'cctv1' }], t0 + 1000);
  assert.ok(second.available);
  assert.equal(second.cached, true);
  assert.equal(calls, 1, 'TTL 内不得重复抓取');

  service.invalidate('s1');
  await service.lookup('s1', 'http://epg.test/e.xml', [{ tvgId: 'cctv1' }], t0 + 2000);
  assert.equal(calls, 2);

  let badCalls = 0;
  const bad: typeof fetch = async () => {
    badCalls += 1;
    return new Response('nope', { status: 503 });
  };
  const broken = createEpgService({ fetchImpl: bad, failTtlMs: 60_000 });
  const b1 = await broken.lookup('s2', 'http://epg.test/bad.xml', [], t0);
  const b2 = await broken.lookup('s2', 'http://epg.test/bad.xml', [], t0 + 5000);
  assert.equal(b1.available, false);
  assert.equal(b2.available, false);
  assert.equal(badCalls, 1, '失败短期负缓存，别对坏地址反复重试');
});

test('没有 EPG 地址时不发请求，直接 available:false', async () => {
  let calls = 0;
  const fake: typeof fetch = async () => {
    calls += 1;
    return new Response(XML);
  };
  const service = createEpgService({ fetchImpl: fake });
  const r = await service.lookup('s1', '', [{ name: 'CCTV1' }]);
  assert.equal(r.available, false);
  assert.equal(calls, 0);
});

test('内置默认节目单：51zmt JSON（HH:mm/跨天/水印/占位）解析正确', () => {
  const now = Date.UTC(2026, 11, 2, 4, 30); // 2026-12-02 12:30 +0800
  assert.equal(gmt8DayText(now), '2026-12-02');

  const parsed = parseJsonEpg(
    JSON.stringify({
      channel_name: 'CCTV-1综合',
      date: '2026-12-02',
      epg_data: [
        { start: '12:00', end: '12:35', title: '新闻30分 --免费使用' },
        { start: '12:35', end: '13:09', title: '今日说法 --免费使用' },
        { start: '23:11', end: '00:51', title: '山水间的家 --免费使用' },
      ],
    }),
    now,
  );
  assert.equal(parsed?.channelName, 'CCTV-1综合');
  assert.equal(parsed?.programs[0]?.title, '新闻30分', '标题水印必须剥掉');
  assert.equal(parsed?.programs[0]?.start, Date.UTC(2026, 11, 2, 4, 0));
  assert.equal(parsed?.programs[0]?.stop, Date.UTC(2026, 11, 2, 4, 35));
  const crossDay = parsed?.programs[2];
  assert.equal((crossDay?.stop ?? 0) - (crossDay?.start ?? 0), 100 * 60 * 1000, '23:11 → 00:51 必须补一天');

  const placeholder = parseJsonEpg(
    JSON.stringify({
      channel_name: '未提供',
      date: '2026-12-02',
      epg_data: [{ start: '00:00', end: '01:00', title: '精彩节目-暂未提供节目预告信息 --免费使用' }],
    }),
    now,
  );
  assert.deepEqual(placeholder?.programs, [], '「未提供」整份占位节目单必须丢弃');
});

test('内置默认节目单：AVBox 同款频道名归一与查询名顺序', () => {
  assert.equal(normalizeDefaultEpgName('CCTV-1 综合'), 'CCTV1');
  assert.equal(normalizeDefaultEpgName('cctv5+体育赛事'), 'CCTV5+');
  assert.equal(normalizeDefaultEpgName('湖南卫视'), '湖南卫视');
  assert.deepEqual(defaultEpgQueryNames('CCTV1 综合'), ['CCTV1', 'CCTV1 综合']);
});

test('内置默认节目单：查询到节目后按「当前/下一档」返回，并缓存同频道', async () => {
  let calls = 0;
  const fake: typeof fetch = async () => {
    calls += 1;
    return new Response(
      JSON.stringify({
        channel_name: 'CCTV1',
        date: '2026-12-02',
        epg_data: [
          { start: '12:00', end: '12:35', title: '新闻30分 --免费使用' },
          { start: '12:35', end: '13:09', title: '今日说法 --免费使用' },
        ],
      }),
      { status: 200 },
    );
  };
  const now = Date.UTC(2026, 11, 2, 4, 30); // 12:30 +0800
  const service = createEpgService({ fetchImpl: fake, defaultTemplate: 'http://epg.test/{name}/{date}' });
  const r = await service.lookupDefault('s1', [{ name: 'CCTV1综合' }], now);
  assert.ok(r.available);
  assert.equal(r.mode, 'default');
  assert.equal(r.items[0]?.now?.title, '新闻30分');
  assert.equal(r.items[0]?.next?.title, '今日说法');

  const again = await service.lookupDefault('s1', [{ name: 'CCTV1综合' }], now + 1000);
  assert.ok(again.available, 'TTL 内复用缓存');
  assert.equal(calls, 1, '同一频道当天不得重复请求');

  service.invalidate('s1');
  await service.lookupDefault('s1', [{ name: 'CCTV1综合' }], now + 2000);
  assert.equal(calls, 2, 'invalidate 后重新抓取');
});

test('内置默认节目单：首个查询名无节目时按 AVBox 顺序换名重试', async () => {
  const seen: string[] = [];
  const fake: typeof fetch = async (input) => {
    const url = String(input);
    seen.push(decodeURIComponent(url));
    if (url.includes('CCTV1%20')) {
      return new Response(
        JSON.stringify({ channel_name: 'CCTV1', date: '2026-12-02', epg_data: [{ start: '12:00', end: '13:00', title: '正片' }] }),
        { status: 200 },
      );
    }
    return new Response(
      JSON.stringify({ channel_name: '未提供', date: '2026-12-02', epg_data: [{ start: '12:00', end: '13:00', title: '精彩节目-暂未提供节目预告信息' }] }),
      { status: 200 },
    );
  };
  const now = Date.UTC(2026, 11, 2, 4, 30);
  const service = createEpgService({ fetchImpl: fake, defaultTemplate: 'http://epg.test/?ch={name}&date={date}' });
  const r = await service.lookupDefault('s1', [{ name: 'CCTV1 综合' }], now);
  assert.ok(r.available);
  assert.deepEqual(seen, ['http://epg.test/?ch=CCTV1&date=2026-12-02', 'http://epg.test/?ch=CCTV1 综合&date=2026-12-02']);
});

test('内置默认节目单：全部请求失败时准确报失败，而不是「没有配置」', async () => {
  const fake: typeof fetch = async () => new Response('bad', { status: 503 });
  const service = createEpgService({ fetchImpl: fake });
  const r = await service.lookupDefault('s1', [{ name: 'CCTV1' }], Date.UTC(2026, 11, 2, 4, 30));
  assert.equal(r.available, false);
  if (!r.available) {
    assert.equal(r.mode, 'default');
    assert.match(r.reason, /内置节目单（51zmt）请求失败/);
  }
});

test('整日时间轴：schedule 时附带当天完整节目，默认仍只回当前/下一档', async () => {
  const guide = parseXmltvGuide(XML);
  const now = Date.UTC(2026, 11, 1, 4, 30); // 12:30 +0800
  const plain = matchEpg(guide, [{ tvgId: 'cctv1' }], now);
  assert.equal(plain[0]?.programs, undefined, '默认不带整日列表');

  const full = matchEpg(guide, [{ tvgId: 'cctv1' }], now, { includePrograms: true });
  assert.equal(full[0]?.programs?.length, 2, '整日列表按 start 升序完整返回');
  assert.equal(full[0]?.programs?.[0]?.title, '新闻30分 & 天气预报');
  assert.equal(full[0]?.programs?.[1]?.title, '电视剧');
});

test('内置默认节目单：schedule 时同样给出整日列表（按时间排序）', async () => {
  const fake: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        channel_name: 'CCTV1',
        date: '2026-12-02',
        epg_data: [
          { start: '12:00', end: '12:35', title: '新闻30分' },
          { start: '12:35', end: '13:09', title: '今日说法' },
          { start: '13:09', end: '14:00', title: '正大综艺' },
        ],
      }),
      { status: 200 },
    );
  const now = Date.UTC(2026, 11, 2, 4, 30);
  const service = createEpgService({ fetchImpl: fake, defaultTemplate: 'http://epg.test/{name}/{date}' });
  const r = await service.lookupDefault('s1', [{ name: 'CCTV1' }], now, { includePrograms: true });
  assert.ok(r.available);
  assert.deepEqual(
    r.items[0]?.programs?.map((p) => p.title),
    ['新闻30分', '今日说法', '正大综艺'],
  );
});

test('上游 204 / 空响应：静默降级为 available:false，提示准确而非「未匹配频道」', async () => {
  const noContent: typeof fetch = async () => new Response(null, { status: 204 });
  const a = createEpgService({ fetchImpl: noContent });
  const r204 = await a.lookupDefault('s1', [{ name: 'CCTV1' }], Date.UTC(2026, 11, 2, 4, 30));
  assert.equal(r204.available, false);
  if (!r204.available) assert.match(r204.reason, /HTTP 204/);

  const empty: typeof fetch = async () => new Response('', { status: 200 });
  const b = createEpgService({ fetchImpl: empty });
  const rEmpty = await b.lookupDefault('s1', [{ name: 'CCTV1' }], Date.UTC(2026, 11, 2, 4, 30));
  assert.equal(rEmpty.available, false);
  if (!rEmpty.available) assert.match(rEmpty.reason, /响应为空/);
});
