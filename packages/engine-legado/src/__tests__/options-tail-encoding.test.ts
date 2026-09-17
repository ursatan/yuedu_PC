/**
 * 回归锁：**,{options} 尾巴被百分号编码后仍必须解析出 method/body**（类别性缺陷）。
 *
 * 实测（点众阅读）：搜索结果 payload 的 bookUrl 是
 *   `https://asgportal.kkyd.cn/asg-portal/portal/client/1111,%7B%22method%22:%20%22post%22,%20body:%20%22c404…%22%7D`
 * 旧实现只还原 `%7B/%7D/%22`，**`%20` 残留** → 宽松解析把键值切成 `%20body` / `%20"post"`
 * → `reqOpts['method']` 取不到 POST → **请求静默退化为 GET** → 站点 405
 * → 详情 `$.bookDetail` 取不到对象 → kind 规则再报 `result.get is not a function`（#76 的表象之一）。
 *
 * 修法：按 `,{` 定位尾巴 → **整体 decodeURIComponent** → 再宽松解析。
 * （Legado `AnalyzeUrl` 收到的尾巴本就是原始 JSON，不存在编码残留。）
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LegadoEngine } from '../engine';
import { compileBookSource } from '../model/book-source';
import type { EngineContext, HttpRequestOptions, HttpResponse } from '@yuedu/core';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '@yuedu/core';

const BASE = 'https://d.test';

function makeSrc(over: Record<string, unknown> = {}) {
  const out = compileBookSource({
    bookSourceUrl: `${BASE}/`,
    bookSourceName: '选项尾巴回归源',
    bookSourceType: 0,
    searchUrl: `${BASE}/s?q={{key}}`,
    ruleSearch: { bookList: '.i', name: 'a@text', bookUrl: 'a@href' },
    ruleBookInfo: { name: 'bookName' },
    ...over,
  });
  assert.ok(out.ok && out.rule, 'compile 失败');
  return out.rule!;
}

/** 记录每次请求的 method / body / url */
function makeCtx() {
  const reqs: Array<{ url: string; method: string; body?: string }> = [];
  const ctx: EngineContext = {
    reqId: 'tail',
    sourceId: 'test',
    signal: new AbortController().signal,
    http: {
      async request(url: string, opts?: HttpRequestOptions): Promise<HttpResponse> {
        const body = typeof opts?.body === 'string' ? opts.body : undefined;
        reqs.push({ url, method: opts?.method ?? 'GET', ...(body !== undefined ? { body } : {}) });
        return { status: 200, headers: { 'content-type': 'application/json' }, body: '{"bookName":"书名"}', url };
      },
    },
    sandbox: { async eval() { return ''; } } as never,
    trace: createTraceSink(),
    variables: createVariableStore(),
    storage: createMemoryKeyValueStore(),
  };
  return { ctx, reqs };
}

const ENCODED_TAIL = `%7B%22method%22:%20%22post%22,%20body:%20%22abc%22%7D`;

test('选项尾巴被百分号编码：detail 请求必须仍是 POST 且带 body（实测点众阅读 405）', async () => {
  const rule = makeSrc();
  const { ctx, reqs } = makeCtx();
  await new LegadoEngine().detail(
    rule,
    { action: 'detail', id: JSON.stringify({ bookUrl: `${BASE}/api/1,${ENCODED_TAIL}` }) },
    ctx,
  );
  const r = reqs[0];
  assert.ok(r, '必须发出详情请求');
  assert.equal(r.url, `${BASE}/api/1`, `URL 主体必须切掉尾巴：${r.url}`);
  assert.equal(r.method, 'POST', `method 必须解析为 POST（旧实现退化成 GET）：${JSON.stringify(r)}`);
  assert.equal(r.body, 'abc', `body 必须解析出来：${JSON.stringify(r)}`);
});

test('@js: 模板块里的 `,{` 字面量不得被当成选项尾巴切走（否则 JS 源码被截断）', async () => {
  // 实测回归：番茄听书[官方] searchUrl = `@js: … url + ',{"method":"POST","body":' + … '}'`
  //   —— 在整段上切 `,{` 会把 JS 从字符串中间截断 → `Invalid or unexpected token`（搜索 20 → 0）。
  const rule = makeSrc({
    searchUrl: [
      '@js:',
      "var url = 'https://d.test/api/search';",
      "var body = JSON.stringify({ q: key });",
      "url + ',{\"method\":\"POST\",\"body\":' + JSON.stringify(body) + '}'",
    ].join('\n'),
    ruleSearch: { bookList: '.i', name: 'a@text', bookUrl: 'a@href' },
  });
  const { ctx, reqs } = makeCtx();
  const s = (await new LegadoEngine().search(rule, { action: 'search', keyword: 'x' }, ctx)) as unknown as {
    items?: unknown[];
  };
  const r = reqs[0];
  assert.ok(r, `必须发出请求（不得因 JS 被截断而报语法错）`);
  assert.equal(r.url, 'https://d.test/api/search', `URL 主体：${r.url}`);
  assert.equal(r.method, 'POST', `JS 返回的尾巴仍要解析出 POST：${JSON.stringify(r)}`);
  assert.equal(r.body, JSON.stringify({ q: 'x' }), `body 要正确：${r.body}`);
  void s;
});

test('未编码的选项尾巴（原有能力）不得被这次修复破坏', async () => {
  const rule = makeSrc();
  const { ctx, reqs } = makeCtx();
  await new LegadoEngine().detail(
    rule,
    { action: 'detail', id: JSON.stringify({ bookUrl: `${BASE}/api/2,{"method":"POST",body:"xyz"}` }) },
    ctx,
  );
  const r = reqs[0];
  assert.equal(r?.url, `${BASE}/api/2`, `URL 主体：${r?.url}`);
  assert.equal(r?.method, 'POST', '明文尾巴仍要能解析出 POST');
  assert.equal(r?.body, 'xyz');
});
