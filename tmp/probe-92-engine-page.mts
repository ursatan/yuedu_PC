/**
 * #92 关键取证：把**引擎实际拿到的正文页**落盘，看它与我直接 fetch 的有什么不同。
 *
 * 已知：
 *   · 引擎链路：搜索 23 → 详情 119 章 → 正文 **RULE_PARSE** `document is not defined｜运行期 1:7`
 *     （错误发生在 `nonce=eval(nonce)` 的**内层 eval** 里，位置 1:7 是内层代码的位置）
 *   · 我直接 fetch（UA-only / 带源 header）两次，页面分别 137477 / 137459 字符，
 *     `nonce` 捕获都是**纯算术表达式**，规则跑通并输出 `<img src="https://manhua.acimg.cn/...">`
 *   · 但引擎那次拿到的页面是 **137447** 字符 ⇒ 第三种变体 ⇒ 页面里 `window…=<RHS>` 的 RHS
 *     可能自带 `document.`
 *
 * 本探针：走引擎的 content()，把 `ctx.http.request` 里正文页的 body 原样落盘 + 打印
 * 两次正则捕获，最后用同一份内容跑一次规则（复现「document is not defined」）。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import {
  AnalyzeRule,
  createJsEvaluator,
  createTraceSink,
  createVariableStore,
  createMemoryKeyValueStore,
} from '../packages/core/src/index';

const raw = JSON.parse(readFileSync('data/sources/book-482/https___ac.qq.com.json', 'utf8')) as Record<string, unknown>;
const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) throw new Error('compile 失败');

const bodies = new Map<string, string>();
const ctx = {
  reqId: 'p92',
  sourceId: String(raw['bookSourceUrl']),
  signal: new AbortController().signal,
  http: {
    async request(url: string, opts?: { headers?: Record<string, string>; method?: string; body?: unknown }) {
      const r = await fetch(url, {
        method: opts?.method ?? 'GET',
        headers: (opts?.headers ?? {}) as Record<string, string>,
        ...(typeof opts?.body === 'string' ? { body: opts.body } : {}),
        signal: AbortSignal.timeout(30_000),
        redirect: 'follow',
      });
      const t = await r.text();
      bodies.set(url, t);
      console.log(`  ← ${r.status} len=${t.length} ${url.slice(0, 96)}`);
      return { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? '' }, body: t, url };
    },
  },
  sandbox: { async eval() { return ''; } },
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
} as never;

const eng = new LegadoEngine();
const res = (await eng.search(compiled.rule, { action: 'search', keyword: '剑' }, ctx)) as unknown as {
  items?: Array<{ payload?: Record<string, unknown> }>;
};
const book = res.items?.[0]?.payload;
console.log(`搜索 ${res.items?.length ?? 0} 条；首条 ${JSON.stringify(book).slice(0, 90)}`);
const det = (await eng.detail(compiled.rule, { action: 'detail', id: JSON.stringify(book) }, ctx)) as unknown as {
  chapters?: Array<Record<string, unknown>>;
};
const ch = det.chapters?.[0];
console.log(`详情 ${det.chapters?.length ?? 0} 章；首章 ${JSON.stringify(ch).slice(0, 90)}`);

try {
  // ⚠️ content 的 `id` 要传**章节 payload**（`ch.payload`），不是整个章节对象：
  //    传整对象时引擎会把它 URL 编码后拼到 baseUrl 上（实测请求
  //    `https://ac.qq.com/%7B%22title%22...`），拿到 2057 字符的错误页 —— 这是探针自身缺陷。
  const c = (await eng.content(compiled.rule, { action: 'content', id: JSON.stringify(ch?.payload) }, ctx)) as unknown as {
    paragraphs?: string[];
  };
  console.log(`正文成功：${c.paragraphs?.length ?? 0} 段`);
} catch (e) {
  console.log(`正文失败：${String((e as Error).message).slice(0, 150)}`);
}

// 落盘正文页 + 复算两个捕获
const chapterBody = [...bodies.entries()].find(([u]) => u.includes('ComicView'))?.[1] ?? '';
console.log(`\n正文页 ${chapterBody.length} 字符 → tmp/srv-92-chapter.html`);
writeFileSync('tmp/srv-92-chapter.html', chapterBody, 'utf8');

const mData = chapterBody.match(/DATA = '(.*?)'/);
console.log(`① DATA 捕获 ${mData ? `${mData[1].length} 字符` : '★未命中'}`);
const mNonce = chapterBody.match(/<script>\s*window.*?=(.*?)\s*<\/script>/);
console.log(`② nonce 捕获：${mNonce ? `${mNonce[1].length} 字符；含 document=${mNonce[1].includes('document')}` : '★未命中'}`);
if (mNonce) console.log(`   原文：${mNonce[1].slice(0, 260).replace(/\n/g, '\\n')}`);

// 手动跑「nonce=eval(nonce)」这一步，看是否复现 document is not defined
if (mNonce) {
  const variables = createVariableStore();
  const jsEval = createJsEvaluator({ variables });
  const env = { baseUrl: 'https://ac.qq.com/', variables, jsEval, jsEvalSync: jsEval } as never;
  try {
    const v = await new AnalyzeRule(env).runJs(`var n=result.match(/<script>\\s*window.*?=(.*?)\\s*<\\/script>/)[1]; String(eval(n))`, {
      result: chapterBody,
    });
    console.log(`③ eval(nonce) → ${String(v).slice(0, 60)}`);
  } catch (e) {
    console.log(`③ eval(nonce) 抛错 → ${String((e as Error).message).slice(0, 200)}`);
  }
}
