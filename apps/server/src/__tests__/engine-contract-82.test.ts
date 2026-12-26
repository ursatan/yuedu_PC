/**
 * `R82` **跨引擎契约测试**（B④「引擎 4 函数合并」的前置条件）
 *
 * ## 这份用例为什么存在
 * [R67 §4](../ref/R67-b6-architecture-review.md) 判「17 个同名实现不合并」，理由是
 * 「跨引擎行为等价性没有契约测试保障」。没有测试，「不合并」就只是判断题；有了它，
 * 结论才变成**可复算的判定**：
 *   · 同一份动作（home / search / detail）跑 4 个引擎，断言的是**同一份形状契约**
 *     （`UnifiedListResult` / `UnifiedDetail` / `UnifiedItem` 的字段与语义边界）；
 *   · 同时在用例里**显式记下**它们「合理的不同」（home 语义、分页判据、错误语义）——
 *     将来谁要合并，必须先改这份用例，于是差异不会被顺手抹平。
 *
 * ## 口径
 *  · 夹具全部 inline（不读别的包的 fixture 文件）：这份用例是**跨包**的，读单包私有
 *    夹具会让「改一个引擎的夹具」意外改动跨引擎结论；
 *  · 请求形状走**真实调用链**：`detail` 的 id 用 `JSON.stringify(item.payload)`
 *    （`facade/hub.ts` 的 `detail(sourceId, JSON.stringify(payload))` 就是这条），
 *    不是手写一个「引擎自己喜欢」的 id；
 *  · 不发真请求、不跑源脚本（`@yuedu/testkit` 的 ctx 默认就拒绝这两件事）。
 *
 * 评审结论与翻案条件见 `docs/ref/R82-cross-engine-contract-review.md`。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import type {
  EngineContext,
  HttpClient,
  HttpResponse,
  UnifiedDetail,
  UnifiedItem,
  UnifiedListResult,
} from '@yuedu/core';
import { createEngineCtx } from '@yuedu/testkit';

import { LegadoEngine } from '@yuedu/engine-legado';
import { MacCmsEngine } from '@yuedu/engine-maccms';
import { RssEngine, compileRssSource, type RssSourceRaw } from '@yuedu/engine-rss';
import { TvBoxEngine } from '@yuedu/engine-tvbox';

// ---------------------------------------------------------------------------
// 基础设施
// ---------------------------------------------------------------------------

/**
 * 路由表 HTTP：命中即 200 + body，未命中 404 空体（与 `@yuedu/testkit` 的 `fakeHttp` 同语义）。
 *
 * 为什么不直接用 `fakeHttp`：它返回的对象**没有 `url` 字段**，而 `HttpResponse.url` 是必填项，
 * 且 legado 的 `env.baseUrl` 直接读它（相对链接补全靠这一项）。夹具比契约少字段 = 用例假绿，
 * 所以这里按 `HttpResponse` 的完整形状返回。
 */
function httpOf(routes: Array<[string | RegExp, string]>): HttpClient {
  return {
    async request(url: string): Promise<HttpResponse> {
      const hit = routes.find(([m]) => (typeof m === 'string' ? url.includes(m) : m.test(url)));
      return hit
        ? { status: 200, headers: {}, body: hit[1], url }
        : { status: 404, headers: {}, body: '', url };
    },
  };
}

function ctxOf(http: HttpClient, sourceId: string): EngineContext {
  return createEngineCtx({
    reqId: 'r82-contract',
    sourceId,
    http,
    // 4 个引擎在这份夹具上都不需要脚本：给「什么也不做」的沙箱（真跑脚本会用例红，不是静默）
    sandbox: {
      async eval<T = unknown>(): Promise<T> {
        return undefined as T;
      },
    },
  });
}

const KINDS: ReadonlyArray<UnifiedItem['kind']> = ['book', 'video', 'article', 'audio', 'image', 'file'];
const LAYOUTS: ReadonlyArray<UnifiedItem['layout']> = ['grid-card', 'wide-card', 'text-row'];
const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/**
 * 列表结果的**形状**断言（不含「应该有几条」「语义是哪一派」——那些按引擎分别断言）。
 *
 * 这些字段是 facade / UI 直接消费的：缺一个就是「这个引擎在某个页面上空白」，
 * 而不是「风格不同」。
 */
function assertListShape(who: string, r: UnifiedListResult): void {
  assert.ok(Array.isArray(r.items), `${who}: items 必须是数组`);
  for (const [i, it] of r.items.entries()) {
    const at = `${who}.items[${i}]`;
    assert.equal(typeof it.id, 'string', `${at}.id 必须是字符串（它是下一阶段的入参）`);
    assert.ok(it.id.length > 0, `${at}.id 不得为空`);
    assert.ok(KINDS.includes(it.kind), `${at}.kind 越界：${String(it.kind)}`);
    assert.equal(typeof it.title, 'string', `${at}.title 必须是字符串`);
    assert.ok(LAYOUTS.includes(it.layout), `${at}.layout 越界：${String(it.layout)}`);
    assert.ok(has(it, 'payload'), `${at} 必须带 payload 字段（缺省与 undefined 的语义不同：前端原样回传它）`);
    if (it.cover !== undefined) assert.match(it.cover, /^https?:\/\//, `${at}.cover 必须是绝对地址`);
    if (it.subtitle !== undefined) assert.equal(typeof it.subtitle, 'string', `${at}.subtitle 必须是字符串`);
    if (it.meta !== undefined) {
      for (const [k, v] of Object.entries(it.meta)) assert.equal(typeof v, 'string', `${at}.meta['${k}'] 必须是字符串`);
    }
  }
  assert.equal(typeof r.page.page, 'number', `${who}: page.page 必须是数字`);
  assert.equal(typeof r.page.pageCount, 'number', `${who}: page.pageCount 必须是数字（未知填 0）`);
  assert.equal(typeof r.page.total, 'number', `${who}: page.total 必须是数字（未知填 0）`);
  assert.equal(typeof r.page.hasMore, 'boolean', `${who}: page.hasMore 必须是布尔`);
  if (r.page.nextUrl !== undefined) {
    assert.equal(typeof r.page.nextUrl, 'string', `${who}: page.nextUrl 要么不给，要么是字符串`);
  }
  if (r.filters !== undefined) {
    assert.ok(Array.isArray(r.filters), `${who}: filters 必须是数组`);
    for (const [i, g] of r.filters.entries()) {
      assert.equal(typeof g.key, 'string', `${who}.filters[${i}].key 必须是字符串`);
      assert.ok(Array.isArray(g.options), `${who}.filters[${i}].options 必须是数组`);
      for (const o of g.options) {
        assert.equal(typeof o.name, 'string', `${who}.filters[${i}] 选项 name 必须是字符串`);
        assert.equal(typeof o.value, 'string', `${who}.filters[${i}] 选项 value 必须是字符串`);
      }
    }
  }
  if (r.hint !== undefined) assert.equal(typeof r.hint, 'string', `${who}: hint 必须是字符串`);
}

/** 详情结果的形状断言 */
function assertDetailShape(who: string, d: UnifiedDetail): void {
  assert.equal(typeof d.id, 'string', `${who}.id 必须是字符串`);
  assert.ok(d.id.length > 0, `${who}.id 不得为空（收藏/换源都靠它）`);
  assert.ok(KINDS.includes(d.kind), `${who}.kind 越界：${String(d.kind)}`);
  assert.equal(typeof d.title, 'string', `${who}.title 必须是字符串`);
  if (d.cover !== undefined) assert.match(d.cover, /^https?:\/\//, `${who}.cover 必须是绝对地址`);
  if (d.meta !== undefined) {
    for (const [k, v] of Object.entries(d.meta)) assert.equal(typeof v, 'string', `${who}.meta['${k}'] 必须是字符串`);
  }
  if (d.tocError !== undefined) assert.equal(typeof d.tocError, 'string', `${who}.tocError 必须是字符串`);
  if (d.chapters !== undefined) {
    assert.ok(Array.isArray(d.chapters), `${who}.chapters 必须是数组`);
    for (const [i, ch] of d.chapters.entries()) {
      assert.equal(typeof ch.title, 'string', `${who}.chapters[${i}].title 必须是字符串`);
      assert.ok(has(ch, 'payload'), `${who}.chapters[${i}] 必须带 payload（正文阶段原样回传）`);
      if (ch.order !== undefined) assert.equal(typeof ch.order, 'number', `${who}.chapters[${i}].order 必须是数字`);
    }
  }
}

// ---------------------------------------------------------------------------
// 夹具 ①：legado（HTML 书源）
// ---------------------------------------------------------------------------

const LEGADO_LIST_HTML = `<html><body>
<div class="item"><a class="name" href="/b/1.html">书甲</a><span class="author">作者甲</span><img class="cover" src="/c/1.jpg"><p class="intro">简介甲</p></div>
<div class="item"><a class="name" href="/b/2.html">书乙</a><span class="author">作者乙</span><img class="cover" src="/c/2.jpg"><p class="intro">简介乙</p></div>
</body></html>`;

const LEGADO_DETAIL_HTML = `<html><body>
<h1 class="title">书甲</h1><span class="author">作者甲</span><img class="cover" src="/c/1.jpg"><p class="intro">简介甲</p>
<ul class="toc">
  <li><a href="/ch/1.html">第一章</a></li>
  <li><a href="/ch/2.html">第二章</a></li>
  <li><a href="/ch/3.html">第三章</a></li>
</ul>
</body></html>`;

const LEGADO_RAW = {
  bookSourceName: '契约书源',
  bookSourceUrl: 'https://legado.test',
  exploreUrl: '分类甲::https://legado.test/list?page={{page}}',
  searchUrl: 'https://legado.test/search?q={{key}}',
  ruleSearch: {
    bookList: '.item',
    name: '.name',
    author: '.author',
    coverUrl: '.cover@src',
    intro: '.intro',
    bookUrl: '.name@href',
  },
  ruleBookInfo: { name: '.title', author: '.author', coverUrl: '.cover@src', intro: '.intro' },
  ruleToc: { chapterList: '.toc li', chapterName: 'a', chapterUrl: 'a@href' },
};

const legadoEngine = new LegadoEngine();
const legadoRule = legadoEngine.compile(LEGADO_RAW).rule;
const legadoHttp = () =>
  httpOf([
    ['/search', LEGADO_LIST_HTML],
    [/\/b\/\d+\.html/, LEGADO_DETAIL_HTML],
  ]);

// ---------------------------------------------------------------------------
// 夹具 ②：maccms（JSON 接口）
// ---------------------------------------------------------------------------

const MACCMS_SOURCE = { name: '契约影视站', api: 'https://maccms.test/api.php/provide/vod/' };

const maccmsEngine = new MacCmsEngine();
const maccmsRule = maccmsEngine.compile(MACCMS_SOURCE).rule;
const maccmsHttp = () =>
  httpOf([
    [
      'ac=class',
      JSON.stringify({
        code: 1,
        class: [
          { type_id: '1', type_name: '电影' },
          { type_id: '2', type_name: '电视剧' },
        ],
        list: [{ vod_id: 100, vod_name: '推荐片', vod_pic: 'https://img.test/0.jpg' }],
      }),
    ],
    [
      'ac=videolist&wd=',
      JSON.stringify({
        code: 1,
        page: 1,
        pagecount: 3,
        total: 60,
        list: [
          { vod_id: 5, vod_name: '搜到的片', vod_pic: 'https://img.test/5.jpg', vod_remarks: 'HD' },
          { vod_id: 6, vod_name: '另一片', vod_pic: 'https://img.test/6.jpg' },
        ],
      }),
    ],
    [
      'ac=detail&ids=5',
      JSON.stringify({
        code: 1,
        list: [
          {
            vod_id: 5,
            vod_name: '搜到的片',
            vod_pic: 'https://img.test/5.jpg',
            vod_year: '2024',
            vod_area: '美国',
            vod_play_from: 'm3u8',
            vod_play_url: '第1集$https://cdn.test/1.m3u8#第2集$https://cdn.test/2.m3u8',
          },
        ],
      }),
    ],
  ]);

// ---------------------------------------------------------------------------
// 夹具 ③：rss（feed XML）
// ---------------------------------------------------------------------------

const RSS_FEED = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<title>契约订阅</title>
<item><title>文章甲</title><link>https://rss.test/a/1</link><description><![CDATA[<p>摘要甲</p>]]></description></item>
<item><title>文章乙</title><link>https://rss.test/a/2</link><description><![CDATA[<p>摘要乙</p>]]></description></item>
</channel></rss>`;

const rssEngine = new RssEngine();
const rssRule = compileRssSource({
  sourceUrl: 'https://rss.test/feed.xml',
  sourceName: '契约订阅',
  sortUrl: '最新::https://rss.test/feed.xml',
  searchUrl: 'https://rss.test/search?q={{key}}',
} as RssSourceRaw);
const rssHttp = () => httpOf([['/search', RSS_FEED], ['/feed.xml', RSS_FEED]]);

// ---------------------------------------------------------------------------
// 夹具 ④：tvbox（drpy 本地规则）
// ---------------------------------------------------------------------------

const TVBOX_RULE_TEXT = `
var rule = {
  title: '契约规则',
  host: 'https://tvbox.test',
  url: '/list/{fyclass}/{fypage}.html',
  searchUrl: '/search/**----------fypage---.html',
  detailUrl: '/v/fyid.html',
  一级: '.list li;a&&title;img&&src;.d&&Text;a&&href',
  二级: {
    title: 'h1&&Text',
    img: 'img.poster&&src',
    desc: '.type&&Text',
    tabs: '.tabs li',
    lists: '.play#id li'
  }
};
`;

const TVBOX_LIST_HTML = `<html><body><ul class="list">
<li><a href="/v/1.html" title="片甲">片甲</a><img src="https://img.test/1.jpg"><span class="d">更新至1集</span></li>
<li><a href="/v/2.html" title="片乙">片乙</a><img src="https://img.test/2.jpg"><span class="d">全10集</span></li>
</ul></body></html>`;

const TVBOX_DETAIL_HTML = `<html><body>
<h1>片甲</h1><span class="type">电影</span><img class="poster" src="/p.jpg">
<ul class="tabs"><li>线路甲</li></ul>
<ul class="play0"><li><a href="/p/1.m3u8">第1集</a></li><li><a href="/p/2.m3u8">第2集</a></li></ul>
</body></html>`;

const tvboxEngine = new TvBoxEngine();
const tvboxRule = tvboxEngine.compile({
  key: 'contract',
  name: '契约站点',
  type: 3,
  api: 'localjs://contract/rule.js',
  ext: 'localjs://contract/rule.js',
  _ruleText: TVBOX_RULE_TEXT,
}).rule;
const tvboxHttp = () =>
  httpOf([
    ['/search', TVBOX_LIST_HTML],
    ['/list', TVBOX_LIST_HTML],
    ['/v/1.html', TVBOX_DETAIL_HTML],
  ]);

// ---------------------------------------------------------------------------
// 4 引擎的同一张表
// ---------------------------------------------------------------------------

interface ContractCase {
  /** 断言失败时的前缀（也是评审文档里的行名） */
  label: string;
  engineRef: { kind: string; capabilities: readonly string[] };
  /**
   * `home` 的形态（R82 实测：4 个引擎是**三种**形态，不是「同一种东西的四种写法」）。
   *
   *  · `browse`：只下发**分类条**（items 空）——用户先选分类才出内容（legado / rss）；
   *  · `feed`：直接下发**推荐卡片** + 分类条（maccms）；
   *  · `cards`：只下发卡片、**没有**分类条（tvbox 的 drpy 规则没配 `class_parse` 时就是这样）。
   *
   * 这不是缺陷，是三种产品形态；但它正是「17 个同名实现不能合并」的第一条证据：
   * 合并必须挑一种 ⇒ 一定改变另外两个引擎的用户可见行为。
   */
  homeKind: 'browse' | 'feed' | 'cards';
  runHome(): Promise<UnifiedListResult>;
  runSearch(): Promise<UnifiedListResult>;
  runDetail(id: string): Promise<UnifiedDetail>;
}

const CASES: ContractCase[] = [
  {
    label: 'legado',
    engineRef: legadoEngine,
    homeKind: 'browse',
    runHome: () => legadoEngine.home(need(legadoRule, 'legado'), { action: 'home' }, ctxOf(legadoHttp(), 'legado')),
    runSearch: () =>
      legadoEngine.search(need(legadoRule, 'legado'), { action: 'search', keyword: '书', page: 1 }, ctxOf(legadoHttp(), 'legado')),
    runDetail: (id) => legadoEngine.detail(need(legadoRule, 'legado'), { action: 'detail', id }, ctxOf(legadoHttp(), 'legado')),
  },
  {
    label: 'maccms',
    engineRef: maccmsEngine,
    homeKind: 'feed',
    runHome: () => maccmsEngine.home(need(maccmsRule, 'maccms'), { action: 'home' }, ctxOf(maccmsHttp(), 'maccms')),
    runSearch: () =>
      maccmsEngine.search(need(maccmsRule, 'maccms'), { action: 'search', keyword: '片', page: 1 }, ctxOf(maccmsHttp(), 'maccms')),
    runDetail: (id) => maccmsEngine.detail(need(maccmsRule, 'maccms'), { action: 'detail', id }, ctxOf(maccmsHttp(), 'maccms')),
  },
  {
    label: 'rss',
    engineRef: rssEngine,
    homeKind: 'browse',
    runHome: () => rssEngine.home(need(rssRule, 'rss'), { action: 'home' }, ctxOf(rssHttp(), 'rss')),
    runSearch: () =>
      rssEngine.search(need(rssRule, 'rss'), { action: 'search', keyword: '文章', page: 1 }, ctxOf(rssHttp(), 'rss')),
    runDetail: (id) => rssEngine.detail(need(rssRule, 'rss'), { action: 'detail', id }, ctxOf(rssHttp(), 'rss')),
  },
  {
    label: 'tvbox',
    engineRef: tvboxEngine,
    homeKind: 'cards',
    runHome: () => tvboxEngine.home(need(tvboxRule, 'tvbox'), { action: 'home', page: 1 }, ctxOf(tvboxHttp(), 'tvbox')),
    runSearch: () =>
      tvboxEngine.search(need(tvboxRule, 'tvbox'), { action: 'search', keyword: '片', page: 1 }, ctxOf(tvboxHttp(), 'tvbox')),
    runDetail: (id) => tvboxEngine.detail(need(tvboxRule, 'tvbox'), { action: 'detail', id }, ctxOf(tvboxHttp(), 'tvbox')),
  },
];

/** `compile()` 的 `rule` 是可选字段：夹具不合法时必须在**这里**红，而不是在断言里变成 `undefined.x` */
function need<T>(rule: T | undefined, engine: string): T {
  assert.ok(rule, `${engine} 的夹具编译失败（compile().rule 为空）`);
  return rule as T;
}

// ---------------------------------------------------------------------------
// ① home：形状一致，语义两派
// ---------------------------------------------------------------------------

test('R82 契约①：home —— 4 引擎形状一致，但形态分成「分类条 / 分类条+推荐位 / 纯卡片」三种', async () => {
  const shape: Record<string, string> = {};
  for (const c of CASES) {
    const r = await c.runHome();
    assertListShape(`${c.label}.home`, r);
    const chips = r.filters?.[0]?.options.length ?? 0;
    shape[c.label] = `${c.homeKind}:${r.items.length}卡/${chips}分类`;
    if (c.homeKind === 'browse') {
      assert.equal(r.items.length, 0, `${c.label}: 分类条型 home 不下发卡片（否则前端会把分类当内容渲染）`);
      assert.ok(chips > 0, `${c.label}: 分类条型 home 必须给出 filters`);
    } else {
      assert.ok(r.items.length > 0, `${c.label}: 卡片型 home 必须给出卡片`);
    }
  }
  /**
   * R82 实测矩阵（改这里 = 改用户可见的发现页形态，必须同步评审文档）：
   *  · legado / rss 只给分类条（用户选了分类才出内容）；
   *  · maccms 分类条 + 推荐位（站点 `ac=class` 一次带回 class 与 list）；
   *  · tvbox 只给卡片 —— drpy 规则的分类要 `class_parse` / `class_name` 才有，缺了就不该凭空造。
   */
  assert.deepEqual(shape, {
    legado: 'browse:0卡/1分类',
    maccms: 'feed:1卡/2分类',
    rss: 'browse:0卡/1分类',
    tvbox: 'cards:2卡/0分类',
  });
});

// ---------------------------------------------------------------------------
// ② search：形状一致，分页判据各不相同
// ---------------------------------------------------------------------------

test('R82 契约②：search —— 同一份单页结果，4 引擎给出的分页结论不同（且都合理）', async () => {
  const paging: Record<string, { hasMore: boolean; pageCount: number; nextUrl: string | undefined }> = {};
  for (const c of CASES) {
    const r = await c.runSearch();
    assertListShape(`${c.label}.search`, r);
    assert.ok(r.items.length > 0, `${c.label}: 搜索必须有结果（夹具已保证）`);
    assert.equal(r.page.page, 1, `${c.label}: page.page 必须回显请求页码`);
    paging[c.label] = { hasMore: r.page.hasMore, pageCount: r.page.pageCount, nextUrl: r.page.nextUrl };
  }

  /**
   * 差异矩阵（R82 实测；改这里 = 改用户可见的翻页行为，必须同步评审文档）：
   *  · `maccms` 靠站点回的总页数判（`pagecount=3` ⇒ 还能翻 2 页）；
   *  · `legado` 没有总页数，按「本页有内容就还能翻」判（`pageCount=0`，翻页靠 `page+1` 重放模板）；
   *  · `tvbox` 同样没有总页数，但**不谎称能翻**（`hasMore=false`）；
   *  · `rss` 单页 feed（无 `{{page}}` 模板、无 `ruleNextPage`）⇒ 老实说「不能翻」。
   */
  assert.deepEqual(paging['maccms'], { hasMore: true, pageCount: 3, nextUrl: undefined });
  assert.deepEqual(paging['legado'], { hasMore: true, pageCount: 0, nextUrl: undefined });
  assert.deepEqual(paging['tvbox'], { hasMore: false, pageCount: 0, nextUrl: undefined });
  assert.deepEqual(paging['rss'], { hasMore: false, pageCount: 0, nextUrl: undefined });
  for (const [label, p] of Object.entries(paging)) {
    if (!p.hasMore) assert.equal(p.nextUrl, undefined, `${label}: 说「不能翻」时不得给 nextUrl（给了就是骗前端去请求同一个地址）`);
  }
});

// ---------------------------------------------------------------------------
// ③ detail：payload 原样回传（JSON.stringify）后仍能取到目录
// ---------------------------------------------------------------------------

test('R82 契约③：detail —— 前端原样回传 JSON.stringify(payload) 也能取到目录', async () => {
  for (const c of CASES) {
    const list = await c.runSearch();
    const first = list.items[0];
    assert.ok(first, `${c.label}: 搜索无结果，无法进入详情`);
    // facade 就是这么调的：hub.detail(sourceId, JSON.stringify(payload))
    const d = await c.runDetail(JSON.stringify(first.payload));
    assertDetailShape(`${c.label}.detail`, d);
    assert.ok((d.chapters?.length ?? 0) > 0, `${c.label}: 详情必须给出目录（这是「能不能读/看」的底线）`);
    assert.equal(d.tocError, undefined, `${c.label}: 夹具是正常的，不该有 tocError`);
  }
});

// ---------------------------------------------------------------------------
// ④ 错误语义：同一件事，三种处置
// ---------------------------------------------------------------------------

/** 跑一次「预期失败」的动作，返回错误码（未抛错给 `(未抛错)`） */
async function codeOf(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
    return '(未抛错)';
  } catch (e) {
    return String((e as { code?: unknown }).code ?? '(无 code)');
  }
}

test('R82 契约④：不支持的搜索 —— 2 种错误码 + 1 种「空结果 + hint」，没有统一口径', async () => {
  // legado：源没配 searchUrl ⇒ 抛 SOURCE_INVALID（`runList` 的 tpl 为空分支）
  const legadoNoSearch = legadoEngine.compile({
    bookSourceName: '契约书源（无搜索）',
    bookSourceUrl: 'https://legado.test',
    exploreUrl: LEGADO_RAW.exploreUrl,
    ruleSearch: LEGADO_RAW.ruleSearch,
    ruleBookInfo: LEGADO_RAW.ruleBookInfo,
    ruleToc: LEGADO_RAW.ruleToc,
  }).rule;
  assert.equal(
    await codeOf(() => legadoEngine.search(need(legadoNoSearch, 'legado(no searchUrl)'), { action: 'search', keyword: 'x' }, ctxOf(legadoHttp(), 'legado'))),
    'SOURCE_INVALID',
  );

  // maccms：源支持搜索，但请求缺关键词 ⇒ 抛 SOURCE_INVALID（请求非法）
  assert.equal(
    await codeOf(() => maccmsEngine.search(need(maccmsRule, 'maccms'), { action: 'search' }, ctxOf(maccmsHttp(), 'maccms'))),
    'SOURCE_INVALID',
  );

  // rss：源没配 searchUrl ⇒ 抛 UNSUPPORTED_ACTION（另一套码）
  const rssNoSearch = compileRssSource({ sourceUrl: 'https://rss.test/feed.xml', sourceName: '无搜索订阅' } as RssSourceRaw);
  assert.equal(
    await codeOf(() => rssEngine.search(rssNoSearch, { action: 'search', keyword: 'x' }, ctxOf(rssHttp(), 'rss'))),
    'UNSUPPORTED_ACTION',
  );

  // tvbox：规则没配 searchUrl ⇒ **不抛**，返回空列表 + hint（第三套处置）
  const tvboxNoSearch = tvboxEngine.compile({
    key: 'contract-nosearch',
    type: 3,
    api: 'localjs://contract/rule.js',
    _ruleText: "var rule = { title:'x', host:'https://tvbox.test' };",
  }).rule;
  const r = await tvboxEngine.search(need(tvboxNoSearch, 'tvbox(no searchUrl)'), { action: 'search', keyword: 'x' }, ctxOf(tvboxHttp(), 'tvbox'));
  assert.equal(r.items.length, 0);
  assert.match(r.hint ?? '', /searchUrl/, 'tvbox 用 hint 说明「没配搜索地址」，让用户能自己修源');
});

// ---------------------------------------------------------------------------
// ⑤ 结构：没有共享基类，能力声明各不相同
// ---------------------------------------------------------------------------

test('R82 契约⑤：4 个引擎没有共享基类，capacity 声明也不一样（合并的前置条件尚未成立）', () => {
  for (const c of CASES) {
    /**
     * 这条是**合并绊线**：哪天有人抽出 `BaseEngine` 把 17 个实现收上去，这里会立刻红，
     * 提醒「先看 R82 评审的翻案条件，再改这份契约」。
     * 判据 = 实例的**父类的父类**就是 `Object.prototype`（除自己的 class 外没有基类）。
     */
    assert.equal(
      Object.getPrototypeOf(Object.getPrototypeOf(c.engineRef)),
      Object.prototype,
      `${c.label}: 引擎直接实现 RuleEngine 接口，不继承任何基类`,
    );
    assert.ok(c.engineRef.capabilities.length > 0, `${c.label}: 必须声明能力位`);
  }
  // legado 比契约多声明了几个本仓扩展位（段评 / 批量正文）—— 这正是「能力面不是同一张表」的证据
  const caps = (e: { capabilities: readonly string[] }): string[] => [...e.capabilities];
  for (const a of ['home', 'category', 'search', 'detail', 'content', 'play', 'login']) {
    assert.ok(caps(legadoEngine).includes(a), `legado 必须声明 ${a}`);
  }
  assert.ok(caps(legadoEngine).includes('reviewSummary'), 'legado 还带着本仓扩展位（段评）');
  assert.deepEqual([...maccmsEngine.capabilities].sort(), ['category', 'detail', 'home', 'play', 'search']);
  assert.ok(!caps(maccmsEngine).includes('content'), 'CMS 引擎没有 content（正文在播放器里）');
  assert.ok(!caps(tvboxEngine).includes('content'), 'TVBox 引擎没有 content');
  assert.ok(rssEngine.capabilities.includes('content' as never), 'RSS 引擎有 content（图文正文）');
});
