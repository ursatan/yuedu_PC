/**
 * MacCMS（苹果CMS）引擎离线测试（mock http，不触网）
 *
 * 覆盖：detect/compile、播放链解析（§6.4）、五个动作、封面降级（§6.3）、ac=list 降级（§6.1）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createTraceSink,
  createVariableStore,
  createMemoryKeyValueStore,
  type EngineContext,
  type HttpClient,
  type JsSandboxPool,
} from '@yuedu/core';
import { MacCmsEngine } from '../engine';
import { parsePlayList, inferFormat } from '../playlist';
import type { CmsResponse } from '../model/cms-source';

const noopSandbox = { eval: async () => undefined } as unknown as JsSandboxPool;

function makeCtx(http: HttpClient): EngineContext {
  return {
    reqId: 't',
    sourceId: 't',
    signal: new AbortController().signal,
    http,
    sandbox: noopSandbox,
    trace: createTraceSink(),
    variables: createVariableStore(),
    storage: createMemoryKeyValueStore(),
  };
}

/** mock http：url 命中某个 key 子串即返回对应内容（CmsResponse 自动 JSON 序列化，string 原样返回用于模拟 HTML 反爬页） */
function mockHttp(map: Record<string, CmsResponse | string>): HttpClient {
  return {
    async request(url: string) {
      for (const key of Object.keys(map)) {
        if (url.includes(key)) {
          const v = map[key];
          const body = typeof v === 'string' ? v : JSON.stringify(v);
          return { status: 200, headers: {}, body, url };
        }
      }
      throw new Error(`no mock for ${url}`);
    },
  };
}

const SOURCE = { name: '测试站', api: 'https://api.example.com/api.php/provide/vod/' };

const engine = new MacCmsEngine();

test('detect / compile：识别 MacCMS（苹果CMS）源，归一 api→apiUrl', () => {
  assert.equal(engine.detect(SOURCE), true);
  assert.equal(engine.detect({ bookSourceUrl: 'x', searchUrl: 'y' }), false); // Legado
  assert.equal(engine.detect({ rule: 'function search(){}' }), false); // ZYFun
  const c = engine.compile(SOURCE);
  assert.equal(c.ok, true);
  assert.equal(c.rule?.apiUrl, 'https://api.example.com/api.php/provide/vod');
});

test('parsePlayList：$$$ / # / $ 三层，只切第一个 $', () => {
  const from = 'm3u8$$$mp4';
  const url = '第1集$https://a.com/1.m3u8#第2集$https://a.com/2.m3u8$$$第1集$https://a.com/1.mp4#第2集$https://a.com/2.mp4';
  const plays = parsePlayList(from, url);
  assert.equal(plays.length, 2);
  assert.equal(plays[0]!.from, 'm3u8');
  assert.equal(plays[0]!.episodes.length, 2);
  assert.equal(plays[0]!.episodes[0]!.text, '第1集');
  assert.equal(plays[0]!.episodes[0]!.link, 'https://a.com/1.m3u8');
  // 关键：URL 自带 $ 不被截断
  const trickyUrl = '正片$https://b.com/play?t=1$sign=abc';
  const p2 = parsePlayList('m3u8', trickyUrl);
  assert.equal(p2[0]!.episodes[0]!.link, 'https://b.com/play?t=1$sign=abc');
  // 无 $ 默认「正片」
  const p3 = parsePlayList('m3u8', 'https://c.com/x.mp4');
  assert.equal(p3[0]!.episodes[0]!.text, '正片');
});

test('inferFormat：按后缀判断', () => {
  assert.equal(inferFormat('https://a.com/1.m3u8'), 'm3u8');
  assert.equal(inferFormat('https://a.com/1.mp4'), 'mp4');
  assert.equal(inferFormat('https://a.com/1.mp3'), 'audio');
  assert.equal(inferFormat('https://a.com/parse?id=9'), 'unknown');
});

test('home：ac=class 返回分类 + 推荐', async () => {
  const http = mockHttp({
    'ac=class': {
      code: 1,
      class: [{ type_id: '1', type_name: '电影' }, { type_id: '2', type_name: '电视剧' }],
      list: [{ vod_id: 100, vod_name: '推荐片', vod_pic: 'https://p/1.jpg' }],
    },
  });
  const r = await engine.home(engine.compile(SOURCE).rule!, { action: 'home' }, makeCtx(http));
  assert.equal(r.filters?.[0]!.key, 't');
  assert.equal(r.filters?.[0]!.options.length, 2);
  assert.equal(r.items[0]!.title, '推荐片');
});

test('category：ac=videolist&t=1', async () => {
  const http = mockHttp({
    'ac=videolist&pg=1&t=1': {
      code: 1,
      page: 1,
      pagecount: 3,
      total: 60,
      list: [
        { vod_id: 1, vod_name: '电影A', vod_pic: 'https://p/a.jpg', vod_remarks: 'HD' },
        { vod_id: 2, vod_name: '电影B', vod_pic: 'https://p/b.jpg' },
      ],
    },
  });
  const r = await engine.category(
    engine.compile(SOURCE).rule!,
    { action: 'category', filters: { t: '1' }, page: 1 },
    makeCtx(http),
  );
  assert.equal(r.items.length, 2);
  assert.equal(r.items[0]!.subtitle, 'HD');
  assert.equal(r.page.pageCount, 3);
  assert.equal(r.page.hasMore, true);
});

test('search：ac=videolist&wd=关键词', async () => {
  const http = mockHttp({
    'ac=videolist&wd=': {
      code: 1,
      list: [{ vod_id: 9, vod_name: '搜到的片', vod_pic: 'https://p/s.jpg' }],
    },
  });
  const r = await engine.search(
    engine.compile(SOURCE).rule!,
    { action: 'search', keyword: '关键词' },
    makeCtx(http),
  );
  assert.equal(r.items[0]!.title, '搜到的片');
});

test('search 缺少 keyword 抛 SOURCE_INVALID', async () => {
  const http = mockHttp({});
  await assert.rejects(
    () => engine.search(engine.compile(SOURCE).rule!, { action: 'search' }, makeCtx(http)),
    (e: any) => e.code === 'SOURCE_INVALID',
  );
});

test('detail：解析播放链为 chapters', async () => {
  const http = mockHttp({
    'ac=detail&ids=5': {
      code: 1,
      list: [
        {
          vod_id: 5,
          vod_name: '某剧',
          vod_pic: 'https://p/5.jpg',
          vod_remarks: '更新至10集',
          vod_year: '2024',
          vod_area: '美国',
          vod_director: '张三',
          vod_actor: '李四',
          vod_play_from: 'm3u8$$$mp4',
          vod_play_url: '第1集$https://a/1.m3u8#第2集$https://a/2.m3u8$$$第1集$https://a/1.mp4',
        },
      ],
    },
  });
  const d = await engine.detail(engine.compile(SOURCE).rule!, { action: 'detail', id: '5' }, makeCtx(http));
  assert.equal(d.title, '某剧');
  assert.equal(d.meta?.['年份'], '2024');
  assert.equal(d.meta?.['地区'], '美国');
  assert.equal(d.chapters?.length, 3);
  assert.equal(d.chapters?.[0]!.title, '第1集');
  assert.equal((d.chapters?.[0]!.payload as any).from, 'm3u8');
  assert.equal((d.chapters?.[1]!.payload as any).from, 'm3u8');
  assert.equal((d.chapters?.[2]!.payload as any).from, 'mp4');
});

test('play：直链 m3u8 直接返回', async () => {
  const http = mockHttp({});
  const p = await engine.play(
    engine.compile(SOURCE).rule!,
    { action: 'play', extra: { playRaw: 'https://a/1.m3u8' } },
    makeCtx(http),
  );
  assert.equal(p.url, 'https://a/1.m3u8');
  assert.equal(p.format, 'm3u8');
});

test('play：json: 前缀再解析', async () => {
  const http = mockHttp({
    'resolve.example.com/?url=': { code: 1, url: 'https://real.com/stream.m3u8' },
  });
  const p = await engine.play(
    engine.compile({ ...SOURCE, playUrl: 'json:https://resolve.example.com/?url=' }).rule!,
    { action: 'play', extra: { playRaw: 'encXYZ' } },
    makeCtx(http),
  );
  assert.equal(p.url, 'https://real.com/stream.m3u8');
});

test('封面降级（§6.3）：列表无封面 → 批量补 detail', async () => {
  const http = mockHttp({
    'ac=videolist&wd=': {
      code: 1,
      list: [
        { vod_id: 1, vod_name: '无封面片' }, // 注意：无 vod_pic
      ],
    },
    'ac=detail&ids=1': {
      code: 1,
      list: [{ vod_id: 1, vod_name: '无封面片', vod_pic: 'https://p/fixed.jpg' }],
    },
  });
  const r = await engine.search(
    engine.compile(SOURCE).rule!,
    { action: 'search', keyword: 'x' },
    makeCtx(http),
  );
  assert.equal(r.items[0]!.cover, 'https://p/fixed.jpg');
});

test('ac=list 降级（§6.1）：videolist 失败 → list 成功', async () => {
  const http = mockHttp({
    'ac=videolist&wd=': { code: 0, msg: 'fail' }, // 模拟主接口失败
    'ac=list&wd=': {
      code: 1,
      list: [{ vod_id: 7, vod_name: 'list降级片', vod_pic: 'https://p/l.jpg' }],
    },
  });
  const r = await engine.search(
    engine.compile(SOURCE).rule!,
    { action: 'search', keyword: 'x' },
    makeCtx(http),
  );
  assert.equal(r.items[0]!.title, 'list降级片');
});

test('兼容性 V4：status:200 + page 对象 + data 数组（用户现场形态）', async () => {
  const http = mockHttp({
    'ac=videolist&wd=': {
      status: 200,
      page: { pageindex: '1', pagecount: '122', pagesize: '20', recordcount: '2438' },
      data: [{ vod_id: 285277, vod_name: '现场片', vod_pic: 'https://p/v4.jpg' }],
    } as any,
  });
  const r = await engine.search(engine.compile(SOURCE).rule!, { action: 'search', keyword: 'x' }, makeCtx(http));
  assert.equal(r.items[0]!.title, '现场片');
  assert.equal(r.page.pageCount, 122);
  assert.equal(r.page.total, 2438);
});

test('兼容性 V3：status:200 + data.list 嵌套', async () => {
  const http = mockHttp({
    'ac=videolist&pg=1&t=1': {
      status: 200,
      data: { page: 1, pagecount: 5, total: 100, list: [{ vod_id: 1, vod_name: '嵌套片', vod_pic: 'https://p/n.jpg' }] },
    } as any,
  });
  const r = await engine.category(
    engine.compile(SOURCE).rule!,
    { action: 'category', filters: { t: '1' }, page: 1 },
    makeCtx(http),
  );
  assert.equal(r.items[0]!.title, '嵌套片');
  assert.equal(r.page.pageCount, 5);
});

test('兼容性 V1：code:1 + data.list 嵌套（详情）', async () => {
  const http = mockHttp({
    'ac=detail&ids=9': {
      code: 1,
      data: {
        list: [{ vod_id: 9, vod_name: 'v1片', vod_pic: 'https://p/v1.jpg', vod_play_from: 'm3u8', vod_play_url: 'E1$https://a/1.m3u8' }],
      },
    } as any,
  });
  const d = await engine.detail(engine.compile(SOURCE).rule!, { action: 'detail', id: '9' }, makeCtx(http));
  assert.equal(d.title, 'v1片');
  assert.equal(d.chapters?.length, 1);
});

test('反爬/验证页：返回 HTML → 抛 ANTI_BOT', async () => {
  const http = mockHttp({
    'ac=videolist&wd=':
      '<html><body>本网站使用安全服务防护恶意自动程序。在验证您不是自动程序期间，将显示此页面。</body></html>',
  });
  await assert.rejects(
    () => engine.search(engine.compile(SOURCE).rule!, { action: 'search', keyword: 'x' }, makeCtx(http)),
    (e: any) => e.code === 'ANTI_BOT',
  );
});

test('搜索被禁：code=1002 / 暂不支持搜索 → 优雅返回空', async () => {
  const http = mockHttp({ 'ac=videolist&wd=': { code: 1002, msg: 'Current API forbids keyword search.' } });
  const r = await engine.search(engine.compile(SOURCE).rule!, { action: 'search', keyword: 'x' }, makeCtx(http));
  assert.equal(r.items.length, 0);

  const http2 = mockHttp({ 'ac=videolist&wd=': { code: 0, msg: '暂不支持搜索' } });
  const r2 = await engine.search(engine.compile(SOURCE).rule!, { action: 'search', keyword: 'x' }, makeCtx(http2));
  assert.equal(r2.items.length, 0);
});

test('选集 crlf 格式', () => {
  const url = 'm3u8\r\n第1集,https://a/1.m3u8\r\n第2集,https://a/2.m3u8';
  const plays = parsePlayList('m3u8', url, { split: 'crlf' });
  assert.equal(plays.length, 1);
  assert.equal(plays[0]!.from, 'm3u8');
  assert.equal(plays[0]!.episodes.length, 2);
  assert.equal(plays[0]!.episodes[0]!.link, 'https://a/1.m3u8');
});

test('选集 colon 格式', () => {
  const url = 'm3u8|||第1集:https://a/1.m3u8|||第2集:https://a/2.m3u8';
  const plays = parsePlayList('m3u8', url, { split: 'colon' });
  assert.equal(plays.length, 1);
  assert.equal(plays[0]!.episodes.length, 2);
  assert.equal(plays[0]!.episodes[1]!.link, 'https://a/2.m3u8');
});

test('源开关：searchEnabled=false → search 返回空', async () => {
  const http = mockHttp({});
  const rule = { ...engine.compile(SOURCE).rule!, state: { searchEnabled: false } };
  const r = await engine.search(rule, { action: 'search', keyword: 'x' }, makeCtx(http));
  assert.equal(r.items.length, 0);
});

test('源开关：enabled=false → category 返回空', async () => {
  const http = mockHttp({});
  const rule = { ...engine.compile(SOURCE).rule!, state: { enabled: false } };
  const r = await engine.category(rule, { action: 'category', filters: { t: '1' }, page: 1 }, makeCtx(http));
  assert.equal(r.items.length, 0);
});

test('自定义参数名 + ac 值：acParam=do / wdParam=q / acList=list 站点', async () => {
  const http = mockHttp({
    'do=list&q=': {
      code: 1,
      list: [{ vod_id: 3, vod_name: '自定义参数片', vod_pic: 'https://p/c.jpg' }],
    },
  });
  const rule = { ...engine.compile(SOURCE).rule!, acParam: 'do', wdParam: 'q', acList: 'list' };
  const r = await engine.search(rule, { action: 'search', keyword: 'x' }, makeCtx(http));
  assert.equal(r.items[0]!.title, '自定义参数片');
});

test('vod_url 兜底：vod_play_url 为空时用 vod_url', () => {
  const plays = parsePlayList('默认线路', undefined, { vodUrl: '第1集$https://a/1.m3u8#第2集$https://a/2.m3u8' });
  assert.equal(plays.length, 1);
  assert.equal(plays[0]!.from, '默认线路');
  assert.equal(plays[0]!.episodes.length, 2);
});

test('分类伪装成 list：status:200 + list[].list_id/list_name → 解析为 filters（兼容 Legado 影视聚合源 结构1）', async () => {
  const http = mockHttp({
    'ac=class': {
      status: 200,
      page: { pageindex: '1', pagecount: '1' },
      list: [
        { list_id: 1, list_name: '电影' },
        { list_id: 2, list_name: '电视剧' },
        { list_id: 3, list_name: '综艺', type_pid: 0 },
      ],
    } as any,
  });
  const r = await engine.home(engine.compile(SOURCE).rule!, { action: 'home' }, makeCtx(http));
  assert.equal(r.filters?.[0]!.key, 't');
  assert.equal(r.filters?.[0]!.options.length, 3);
  assert.equal(r.filters?.[0]!.options[0]!.name, '电影');
  assert.equal(r.filters?.[0]!.options[0]!.value, '1');
  // 关键：分类数组不应被误当成 vod 列表
  assert.equal(r.items.length, 0);
});

test('compile：缺协议补全 https + 去尾部斜杠（对齐 Legado 源 cleanApi 处理）', () => {
  const c = engine.compile({ name: 'x', api: 'www.example.com/api/provide/vod/' });
  assert.equal(c.ok, true);
  assert.equal(c.rule?.apiUrl, 'https://www.example.com/api/provide/vod');
});
