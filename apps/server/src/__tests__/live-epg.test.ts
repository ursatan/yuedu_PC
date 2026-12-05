/**
 * `#914`/`#921` EPG：XMLTV 解析（含 .gz）、tvg-id/频道名匹配、当前/下一档、缓存与回退链。
 *
 * 这些点任意一条错都会让用户看到「节目单整片空白 / 时间差 8 小时 / 频道播的是别的台」，
 * 而 EPG 失败又不能让页面误报，所以全部在纯函数与注入式 fetch 上锁死，不依赖外网。
 */
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { test } from 'node:test';

import {
  createEpgService,
  fetchXmltvText,
  matchEpg,
  normalizeChannelName,
  parseXmltvGuide,
  parseXmltvTime,
  resolveEpgLookup,
  type EpgFallbackSource,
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
  assert.equal(normalizeChannelName(' ＣＣＴＶ-１ '), 'cctv1', 'NFKC 抹平全角，连字符/空白一并去掉');
});

test('真实写法归一：CCTV-1 / CCTV1 / 综合 / 中央1套 能互相命中，且歧义号不误配', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<tv>
  <channel id="CCTV1"><display-name>CCTV-1 综合</display-name><display-name>CCTV1</display-name><display-name>中央1套</display-name></channel>
  <channel id="america"><display-name>CCTV4美洲</display-name></channel>
  <channel id="europe"><display-name>CCTV4欧洲</display-name></channel>
  <programme start="20261202120000 +0800" stop="20261202130000 +0800" channel="CCTV1"><title>综合频道节目</title></programme>
  <programme start="20261202120000 +0800" stop="20261202130000 +0800" channel="america"><title>美洲节目</title></programme>
  <programme start="20261202120000 +0800" stop="20261202130000 +0800" channel="europe"><title>欧洲节目</title></programme>
</tv>`;
  const guide = parseXmltvGuide(xml);
  const at = Date.UTC(2026, 11, 2, 4, 30); // 12:30 +0800
  const slots = matchEpg(
    guide,
    [
      { name: 'CCTV1综合' },
      { name: 'CCTV-1' },
      { name: 'CCTV 1 综合' },
      { name: 'CCTV4' }, // 4 号有美洲/欧洲两条，核心号有歧义，不能瞎配
      { name: 'CCTV4欧洲' },
      { tvgId: 'CCTV-1' }, // tvg-id 归一后命中节目单 id CCTV1
    ],
    at,
  );
  assert.equal(slots[0]?.now?.title, '综合频道节目', 'CCTV1综合 ↔ CCTV-1 综合');
  assert.equal(slots[1]?.now?.title, '综合频道节目');
  assert.equal(slots[2]?.now?.title, '综合频道节目');
  assert.equal(slots[3], null, 'CCTV4 有歧义时不得猜一个');
  assert.equal(slots[4]?.now?.title, '欧洲节目', '完整名称仍应精确命中');
  assert.equal(slots[5]?.now?.title, '综合频道节目', 'tvg-id CCTV-1 ↔ 节目单 id CCTV1');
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

test('抓取：超时中止后服务返回 available:false（页面如实提示），原因可读', async () => {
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

test('缓存：成功 TTL 内复用；坏地址负缓存；invalidate 立即失效；不同地址互不覆盖', async () => {
  let calls = 0;
  const ok: typeof fetch = async () => {
    calls += 1;
    return new Response(XML, { status: 200 });
  };
  const service = createEpgService({ fetchImpl: ok, ttlMs: 10 * 60_000, failTtlMs: 60_000 });
  const t0 = 1_000_000;
  const first = await service.lookup('s1', 'http://epg.test/a.xml', [{ tvgId: 'cctv1' }], t0);
  assert.ok(first.available);
  assert.equal(first.cached, false);
  assert.equal(first.matched, 1);
  const second = await service.lookup('s1', 'http://epg.test/a.xml', [{ tvgId: 'cctv1' }], t0 + 1000);
  assert.ok(second.available);
  assert.equal(second.cached, true);
  assert.equal(calls, 1, 'TTL 内不得重复抓取');

  // 同一源换地址：必须重新抓取，不能被上一个地址的缓存顶掉
  await service.lookup('s1', 'http://epg.test/b.xml', [{ tvgId: 'cctv1' }], t0 + 1500);
  assert.equal(calls, 2, '不同地址使用独立缓存');

  service.invalidate('s1');
  await service.lookup('s1', 'http://epg.test/a.xml', [{ tvgId: 'cctv1' }], t0 + 2000);
  assert.equal(calls, 3);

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

test('回退链：显式地址成功 → configured；失败 → 用户启用的自定义源 custom + fallbackFrom', async () => {
  const fake: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('primary-ok')) return new Response(XML, { status: 200 });
    if (url.includes('custom-ok')) return new Response(XML, { status: 200 });
    return new Response('bad', { status: 503 });
  };
  const service = createEpgService({ fetchImpl: fake, failTtlMs: 0 });
  const active: EpgFallbackSource = { id: 'e1', name: '我的 EPG', url: 'http://epg.test/custom-ok.xml' };

  const at = Date.UTC(2026, 11, 1, 4, 30); // 2026-12-01 12:30 +0800
  const primary = await resolveEpgLookup(
    service,
    { sourceId: 's1', primaryUrl: 'http://epg.test/primary-ok.xml', active },
    [{ tvgId: 'cctv1' }],
    at,
  );
  assert.equal(primary.available, true);
  assert.equal(primary.mode, 'configured');
  assert.equal(primary.fallbackFrom, undefined);

  const fallback = await resolveEpgLookup(
    service,
    { sourceId: 's2', primaryUrl: 'http://epg.test/primary-bad.xml', active },
    [{ tvgId: 'cctv1' }],
    at,
  );
  assert.equal(fallback.available, true);
  assert.equal(fallback.mode, 'custom');
  if (fallback.available) {
    assert.equal(fallback.items[0]?.now?.title, '新闻30分 & 天气预报');
    assert.match(fallback.fallbackFrom ?? '', /HTTP 503/);
  }
});

test('回退链：没有显式地址时直接用启用的自定义源；两者都没有则 mode=none', async () => {
  const fake: typeof fetch = async () => new Response(XML, { status: 200 });
  const service = createEpgService({ fetchImpl: fake });
  const active: EpgFallbackSource = { id: 'e1', name: '我的 EPG', url: 'http://epg.test/custom.xml' };

  const onlyCustom = await resolveEpgLookup(service, { sourceId: 's1', active }, [{ tvgId: 'cctv1' }]);
  assert.equal(onlyCustom.available, true);
  assert.equal(onlyCustom.mode, 'custom');

  const none = await resolveEpgLookup(service, { sourceId: 's2' }, [{ tvgId: 'cctv1' }]);
  assert.equal(none.available, false);
  assert.equal(none.mode, 'none');
  if (!none.available) assert.match(none.reason, /还没有添加 EPG 源/);
});

test('无可用源时区分「未添加」与「已添加但未启用」，不落到同一句提示', async () => {
  const fake: typeof fetch = async () => new Response(XML, { status: 200 });
  const service = createEpgService({ fetchImpl: fake });

  const notAdded = await resolveEpgLookup(service, { sourceId: 's1', sourceCount: 0 }, [{ name: 'CCTV1' }]);
  assert.equal(notAdded.available, false);
  if (!notAdded.available) assert.match(notAdded.reason, /还没有添加 EPG 源/);

  const addedDisabled = await resolveEpgLookup(service, { sourceId: 's1', sourceCount: 3 }, [{ name: 'CCTV1' }]);
  assert.equal(addedDisabled.available, false);
  if (!addedDisabled.available) {
    assert.match(addedDisabled.reason, /已添加 3 个/);
    assert.match(addedDisabled.reason, /都没有启用/);
  }
});

test('多条启用：按优先级依次尝试，第一个真正匹配到频道的源胜出', async () => {
  const fake: typeof fetch = async (input) => {
    const url = String(input);
    // 第一条只提供湖南卫视，第二条才提供 CCTV1
    if (url.includes('hunan')) {
      return new Response(
        `<tv><channel id="hunan"><display-name>湖南卫视</display-name></channel>
         <programme start="20261202120000 +0800" stop="20261202130000 +0800" channel="hunan"><title>湖南节目</title></programme></tv>`,
        { status: 200 },
      );
    }
    return new Response(XML, { status: 200 });
  };
  const service = createEpgService({ fetchImpl: fake });
  const r = await resolveEpgLookup(
    service,
    {
      sourceId: 's1',
      actives: [
        { id: 'e1', name: '只有湖南', url: 'http://epg.test/hunan.xml' },
        { id: 'e2', name: '央视全', url: 'http://epg.test/cctv.xml' },
      ],
      sourceCount: 2,
    },
    [{ name: 'CCTV1综合' }],
    Date.UTC(2026, 11, 1, 4, 30),
  );
  assert.equal(r.available, true);
  assert.equal(r.mode, 'custom');
  if (r.available) {
    assert.equal(r.matched, 1);
    assert.equal(r.items[0]?.now?.title, '新闻30分 & 天气预报', '第一条没匹配到时应继续试下一条');
  }
});

test('回退链：显式地址与自定义源都失败时，理由同时包含两层原因', async () => {
  const fake: typeof fetch = async (input) =>
    String(input).includes('custom')
      ? new Response('bad', { status: 502 })
      : new Response('nope', { status: 503 });
  const service = createEpgService({ fetchImpl: fake, failTtlMs: 0 });
  const active: EpgFallbackSource = { id: 'e1', name: '备用 EPG', url: 'http://epg.test/custom.xml' };
  const r = await resolveEpgLookup(
    service,
    { sourceId: 's1', primaryUrl: 'http://epg.test/primary.xml', active },
    [{ tvgId: 'cctv1' }],
  );
  assert.equal(r.available, false);
  assert.equal(r.mode, 'custom');
  if (!r.available) {
    assert.match(r.reason, /HTTP 503/);
    assert.match(r.reason, /备用 EPG/);
    assert.match(r.reason, /HTTP 502/);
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

test('上游 204 / 空响应：如实返回 available:false，原因不是「未匹配频道」', async () => {
  const noContent: typeof fetch = async () => new Response(null, { status: 204 });
  const a = createEpgService({ fetchImpl: noContent });
  const r204 = await a.lookup('s1', 'http://epg.test/e.xml', [{ name: 'CCTV1' }], Date.UTC(2026, 11, 2, 4, 30));
  assert.equal(r204.available, false);
  if (!r204.available) assert.match(r204.reason, /HTTP 204/);

  const empty: typeof fetch = async () => new Response('', { status: 200 });
  const b = createEpgService({ fetchImpl: empty });
  const rEmpty = await b.lookup('s1', 'http://epg.test/e.xml', [{ name: 'CCTV1' }], Date.UTC(2026, 11, 2, 4, 30));
  assert.equal(rEmpty.available, false);
  if (!rEmpty.available) assert.match(rEmpty.reason, /EPG 内容为空/);
});

test('地址返回网页（文件名写错常见）：提示不是 XMLTV，而不是「未匹配频道」', async () => {
  const html: typeof fetch = async () =>
    new Response('<!DOCTYPE html><html><body>404 Not Found</body></html>', {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  const service = createEpgService({ fetchImpl: html });
  const r = await service.lookup('s1', 'http://epg.test/epg_CN.gz', [{ name: 'CCTV1' }], Date.UTC(2026, 11, 2, 4, 30));
  assert.equal(r.available, false);
  if (!r.available) {
    assert.match(r.reason, /网页而不是 XMLTV/);
    assert.match(r.reason, /\.xml/);
  }
});

test('已启用多条且全部抓取失败：原因逐条列出源名与 HTTP 状态', async () => {
  const fake: typeof fetch = async (input) =>
    String(input).includes('a.xml')
      ? new Response('bad', { status: 404 })
      : new Response('bad', { status: 503 });
  const service = createEpgService({ fetchImpl: fake, failTtlMs: 0 });
  const r = await resolveEpgLookup(
    service,
    {
      sourceId: 's1',
      actives: [
        { id: 'e1', name: '源A', url: 'http://epg.test/a.xml' },
        { id: 'e2', name: '源B', url: 'http://epg.test/b.xml' },
      ],
      sourceCount: 2,
    },
    [{ name: 'CCTV1' }],
  );
  assert.equal(r.available, false);
  assert.equal(r.mode, 'custom');
  if (!r.available) {
    assert.match(r.reason, /源A/);
    assert.match(r.reason, /HTTP 404/);
    assert.match(r.reason, /源B/);
    assert.match(r.reason, /HTTP 503/);
  }
});
