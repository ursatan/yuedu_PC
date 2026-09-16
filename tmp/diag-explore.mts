/**
 * 诊断脚本：用真实语料源的 exploreUrl 跑一遍 home，抓真实报错。
 * 目的：定位「发现页 JS 动态生成分类失败」的确切原因（不靠猜）。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LegadoEngine } from '../packages/engine-legado/src/index';
import {
  createTraceSink,
  createVariableStore,
  createMemoryKeyValueStore,
  type EngineContext,
  type HttpClient,
  type JsSandboxPool,
} from '../packages/core/src/index';

const noopSandbox: JsSandboxPool = { async eval() { throw new Error('no sandbox'); } };

const DIR = join(process.cwd(), 'apps', 'desktop', 'book-482');

/** mock http：记录所有被请求的 URL；按子串给固定 body */
function makeMock(): { http: HttpClient; urls: string[] } {
  const urls: string[] = [];
  const routes: Array<[string, string]> = [
    // 51漫画 /category → 含「类别列表」的 script（JSON: itemListElement）
    ['/category', `<html><body><script type="application/ld+json">{"itemListElement":[{"name":"热血","url":"/browser/comic?c=1&page={{page}}"}]}</script></body></html>`],
    // asmr /api/tags/
    ['/api/tags/', JSON.stringify([{ name: '耳语', count: 12 }])],
    // 星空小说 leader-board / category
    ['leader-board', JSON.stringify({ data: { books: [] } })],
    ['category/index', JSON.stringify({ data: { category_list: [{ show_title: '玄幻', list: [{ category_id: 1, category_type: 1, title: 'A' }] }] } })],
    // 独阅读网 get_category_list
    ['get_category_list', JSON.stringify({ code: '100000', data: { category_list: [{ category_index: 1, category_name: '都市' }], tag_list: [] } })],
    // 禁漫天堂
    ['jmcomicui.net', `<html><body><div class="international"><span>18comic.vip</span></div><div class="southeast_asia"><span>jmcomic-zzz.one</span></div></body></html>`],
  ];
  return {
    urls,
    http: {
      async request(url: string) {
        urls.push(url);
        for (const [k, body] of routes) if (url.includes(k)) return { status: 200, headers: {}, body, url };
        return { status: 200, headers: {}, body: '{}', url };
      },
    },
  };
}

function makeCtx(http: HttpClient): EngineContext {
  return {
    reqId: 'diag', sourceId: 'diag', signal: new AbortController().signal,
    http, sandbox: noopSandbox, trace: createTraceSink(),
    variables: createVariableStore(), storage: createMemoryKeyValueStore(),
  };
}

const FILES = [
  'https___51acgs.com.json',
  'https___api-bc.zonghengxiaoshuo.com.json',
  'https___api.asmr-200.com.json',
  'https___app.cddaoyue.cn.json',
  'https___jmcomicui.net.json',
];

const engine = new LegadoEngine();

for (const f of FILES) {
  const raw = JSON.parse(readFileSync(join(DIR, f), 'utf-8')) as Record<string, unknown>;
  const name = String(raw['bookSourceName'] ?? f);
  console.log('\n' + '='.repeat(70));
  console.log(`源：${name}  (${f})`);
  const c = engine.compile(raw);
  if (!c.ok || !c.rule) {
    console.log('  compile 失败：', c.issues?.map((i) => i.message).join('；'));
    continue;
  }
  const { http, urls } = makeMock();
  try {
    const r = await engine.home(c.rule, { action: 'home', page: 1 }, makeCtx(http));
    const cats = (r.filters ?? []).flatMap((fl) => fl.options.map((o) => o.name));
    console.log(`  分类数=${cats.length}`);
    console.log('  分类：', JSON.stringify(cats.slice(0, 12)));
    console.log(`  条目数=${r.items.length}`);
  } catch (e) {
    console.log('  ❌ home 抛错：', e instanceof Error ? e.message : String(e));
  }
  console.log('  脚本请求过的 URL（前 8 条）：');
  for (const u of urls.slice(0, 8)) console.log('    ·', u.slice(0, 160));
}
