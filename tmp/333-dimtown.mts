// #333 真数据端到端：次元小镇 ruleContent（真实源脚本 + 真实页面），跑 L1 与 worker 两条路径
import { createHybridJsEvaluator } from '../packages/core/src/selector/js';
import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool';
import { createVariableStore } from '../packages/core/src/store';
import { jsoupSelect } from '../packages/core/src/selector/js';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

async function get(url: string): Promise<string> {
  let last = '';
  for (let i = 0; i < 4; i++) {
    const r = await fetch(url, {
      headers: {
        'user-agent': UA,
        accept: 'text/html,application/xhtml+xml',
        referer: 'https://dimtown.com/',
        'accept-language': 'zh-CN,zh;q=0.9',
      },
    });
    const t = await r.text();
    console.log(`[get] ${r.status} ${url} len=${t.length}`);
    if (r.status === 200 && t.length > 1000) return t;
    last = `${r.status}/${t.length}`;
    await new Promise((s) => setTimeout(s, 3000 * (i + 1)));
  }
  console.log('[get] 放弃，最后状态', last);
  return '';
}

let RULE = '';

function jsPart(rule: string): string {
  const i = rule.indexOf('@js:');
  return i < 0 ? '' : rule.slice(i + 4);
}

async function run(tag: string, pool?: unknown): Promise<string> {
  const ev = createHybridJsEvaluator({
    variables: createVariableStore(),
    ...(pool ? { pool: pool as never } : {}),
    http: async () => ({ status: 200, headers: {}, body: '' }),
  }) as (code: string, bindings: Record<string, unknown>) => unknown | Promise<unknown>;
  console.log(`[${tag}] js 代码 len=${jsPart(RULE).length}`);
  try {
    const out = await Promise.resolve(ev(jsPart(RULE), { result: new String(PAGE), baseUrl: URL0 }));
    return String(out ?? '');
  } catch (e) {
    console.log(`[${tag}] 抛错:`, String(e));
    return '<<ERR>> ' + String(e);
  }
}

let PAGE = '';
let URL0 = '';

async function main() {
  const src = JSON.parse(readFileSync('data/imported-sources.json', 'utf-8')) as {
    sources: Array<{ name?: string; raw?: unknown }>;
  };
  const hit = src.sources.find((s) => String(s.name ?? '').includes('次元'));
  const raw = (typeof hit?.raw === 'string' ? JSON.parse(hit.raw) : hit?.raw) as Record<string, unknown>;
  RULE = String(raw.ruleContent ?? '');
  writeFileSync('tmp/333-rule-content.txt', RULE, 'utf-8');
  console.log('ruleContent len=', String(raw.ruleContent ?? '').length);

  // ① 搜索页 → 取第一个内容页 URL
  const searchUrl = String(raw.searchUrl ?? '').replace('{{key}}', encodeURIComponent('漫画'));
  const listHtml =
    existsSync('tmp/333-list.html') && readFileSync('tmp/333-list.html', 'utf-8').length > 10000
      ? readFileSync('tmp/333-list.html', 'utf-8')
      : await get(searchUrl);
  writeFileSync('tmp/333-list.html', listHtml, 'utf-8');
  const links = jsoupSelect(listHtml, 'a').map((a) => a.attrs['href'] ?? '');
  const cand = links.filter((h) => /^https?:\/\/dimtown\.com\/\d+\.html$/.test(h));
  console.log('候选链接', cand.slice(0, 5));
  const url = cand[0] ?? links.find((h) => /dimtown\.com\/\d+/.test(h)) ?? '';
  if (!url) {
    console.log('FAIL 未找到内容页链接');
    return;
  }
  URL0 = url;
  // ② 内容页 → 先 @css:.content_left@html 取 result，再跑 @js:（站点限流 ⇒ 抓到一次就落盘缓存）
  PAGE =
    existsSync('tmp/333-page.html') && readFileSync('tmp/333-page.html', 'utf-8').length > 10000
      ? readFileSync('tmp/333-page.html', 'utf-8')
      : await get(url);
  writeFileSync('tmp/333-page.html', PAGE, 'utf-8');
  // 上游 `@html` = elements.outerHtml()（AnalyzeByJSoup.kt:255-262，且先删 script/style）⇒ 用 outerHTML
  const sel = jsoupSelect(PAGE, '.content_left')[0];
  console.log('content_left outerHTML len=', String(sel?.outerHTML ?? '').length);
  PAGE = String(sel?.outerHTML ?? '');

  const l1 = await run('L1');
  writeFileSync('tmp/333-out-l1.html', l1, 'utf-8');
  console.log('L1 out len=', l1.length, '| 含正文?', /正文|章节|<p>/.test(l1));

  const pool = createWorkerSandboxPool({ size: 1 });
  const w = await run('worker', pool);
  writeFileSync('tmp/333-out-worker.html', w, 'utf-8');
  console.log('worker out len=', w.length, '| 与 L1 一致?', w === l1);
  await (pool as unknown as { destroy?: () => Promise<void> }).destroy?.();
  console.log('L1 head:', JSON.stringify(l1.slice(0, 300)));
  console.log('W  head:', JSON.stringify(w.slice(0, 300)));
}

main().catch((e) => {
  console.error('ERR', e);
  process.exit(1);
});
