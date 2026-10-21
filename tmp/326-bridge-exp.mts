/**
 * #326 桥级实验：真详情页 HTML 求值饭团动漫 ruleContent（@js: 25851 字），
 * 拿生成的播放器 HTML，看播放列表 data-url（= changePlay fetch 的 playUrl）形态。
 */
import { readFileSync } from 'node:fs';
import {
  AnalyzeRule,
  createTraceSink,
  createVariableStore,
  type EngineContext,
} from '../packages/core/src/index.ts';
import { makeRssEnv } from '../packages/engine-rss/src/env.ts';
import { compileRssSource } from '../packages/engine-rss/src/model/rss-source.ts';

const detail = readFileSync('F:/yuedu_PC/tmp/326-detail.html', 'utf8');
const ruleContent = readFileSync('F:/yuedu_PC/tmp/326-ruleContent.txt', 'utf8');
const detailUrl = 'https://acgfta.com/anime/12924.html';

function makeCtx(): EngineContext {
  return {
    reqId: 'exp',
    sourceId: 'acgfta.com',
    signal: new AbortController().signal,
    http: { async request() { return { status: 200, headers: {}, body: '', url: '' }; } },
    sandbox: { async eval<T = unknown>() { return undefined as T; } },
    trace: createTraceSink(),
    variables: createVariableStore(),
    storage: { async get() { return null; }, async set() {}, async delete() {} },
    toastSink: [],
  } as unknown as EngineContext;
}

const rule = compileRssSource({
  sourceUrl: 'https://acgfta.com/',
  sourceName: '饭团动漫',
  ruleContent,
} as never);

const env = makeRssEnv(makeCtx(), rule, detailUrl);
const ar = new AnalyzeRule(env).setContent(detail, detailUrl);
const html = await ar.getString(rule.ruleContent);
console.log('生成 HTML len:', html.length);

// 播放列表 data-url 形态
const urls = [...html.matchAll(/data-url='([^']+)'/g)].map((m) => m[1]);
console.log('data-url 数:', urls.length);
[...new Set(urls)].slice(0, 6).forEach((u) => console.log('  ', u));

// fetch 调用形态
const f = html.match(/fetch\(([^)]+)\)/g);
console.log('fetch 调用:', f?.slice(0, 3));

// video/Hls
console.log('含 Hls CDN 引用:', /hls\.(js|min\.js)/i.test(html), '| hls.js script src:', html.match(/src="[^"]*hls[^"]*"/i)?.[0] ?? '(无)');
