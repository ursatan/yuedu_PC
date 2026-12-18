/**
 * `B-1` **`ruleContent.sourceRegex` 接线**（Legado `ContentRule.sourceRegex`）。
 *
 * 上游语义：正文页交给 WebView 加载时，用该正则拦截**子资源请求**，命中的资源 URL 即正文
 * （音频/视频/图片直链的常见写法）。本仓的等价物是渲染器钩子的 `sourceRegex` 参数：
 *   `WebRendererHook.opts.sourceRegex` → `apps/server/src/renderer.ts` →
 *   core `net/render.ts` 的 `SyncRenderOptions.sourceRegex`（参数路径**已存在**）。
 *
 * 本轮只接线，判据：
 *  · 只在 **webView 分支**（章节 URL 带 `,{"webView":true}` / `webJs`）把 `ruleContent.sourceRegex`
 *    作为渲染参数传下去；非 webView 分支**不读**该字段，行为与改前逐字相同；
 *  · 未配置 ⇒ 渲染参数与改前一致（不出现 `sourceRegex` 键）；
 *  · 正则非法 ⇒ 抛可读 `RULE_PARSE`，不把 `SyntaxError` 丢给调用方、更不静默当普通页面。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createTraceSink,
  createVariableStore,
  type EngineContext,
  type HttpClient,
  type HttpResponse,
} from '@yuedu/core';
import { LegadoEngine, type CompiledBookSource } from './index';

const CHAPTER_URL = 'https://site.test/ch/1.html';
const WEBVIEW_CHAPTER_URL = `${CHAPTER_URL},{"webView":true}`;
const REGEX = 'https?://cdn\\.test/[^"\\s]+\\.mp3';
const RESOURCE_URL = 'https://cdn.test/audio/a.mp3';

const CONTENT_HTML = `<!DOCTYPE html><html><body>
  <div id="chapter"><p>第一段正文。</p><p>第二段正文。</p></div>
</body></html>`;

interface RenderCall {
  url: string;
  opts?: { js?: string; sourceRegex?: string };
}

function makeCtx(opts: { render?: (url: string, o?: { js?: string; sourceRegex?: string }) => Promise<string> }): {
  ctx: EngineContext;
  httpCalls: string[];
  renderCalls: RenderCall[];
} {
  const httpCalls: string[] = [];
  const renderCalls: RenderCall[] = [];
  const http: HttpClient = {
    async request(url: string): Promise<HttpResponse> {
      httpCalls.push(url);
      return { status: 200, headers: {}, body: CONTENT_HTML, url };
    },
  };
  const ctx: EngineContext = {
    reqId: 't',
    sourceId: 'site.test',
    signal: new AbortController().signal,
    http,
    sandbox: { async eval<T = unknown>() { return undefined as T; } },
    trace: createTraceSink(),
    variables: createVariableStore(),
    storage: { async get() { return null; }, async set() {}, async delete() {} },
    ...(opts.render
      ? {
          webRenderer: async (url: string, o?: { js?: string; sourceRegex?: string }) => {
            renderCalls.push({ url, opts: o });
            return opts.render!(url, o);
          },
        }
      : {}),
  };
  return { ctx, httpCalls, renderCalls };
}

function makeRule(sourceRegex?: string): CompiledBookSource {
  return {
    bookSourceName: '正文正则源',
    bookSourceUrl: 'https://site.test',
    searchUrl: 'https://site.test/s?q={{key}}',
    ruleSearch: { bookList: '.item', name: '.name', bookUrl: '.name@href' },
    ruleContent: {
      // 渲染器返回的「内容」原样交给正文规则：命中 sourceRegex 时是资源 URL
      content: '@js:result',
      ...(sourceRegex ? { sourceRegex } : {}),
    },
  };
}

test('B-1 ① 配了 sourceRegex：webView 分支把它作为渲染参数传下去，正文取到资源地址', async () => {
  const engine = new LegadoEngine();
  const rule = engine.compile(makeRule(REGEX)).rule!;
  const { ctx, httpCalls, renderCalls } = makeCtx({ render: async () => RESOURCE_URL });

  const out = await engine.content(rule, { action: 'content', id: WEBVIEW_CHAPTER_URL }, ctx);

  assert.equal(renderCalls.length, 1, 'webView 分支必须走渲染器');
  assert.equal(renderCalls[0]!.opts?.sourceRegex, REGEX, 'sourceRegex 必须原样透传给渲染器');
  assert.equal(httpCalls.length, 0, 'webView 分支不得再发普通 HTTP 请求');
  // 命中的是音频直链 ⇒ 引擎按内容形态给出 media（而不是当正文文本）
  assert.equal(out.media?.url, RESOURCE_URL, `正文应取到资源地址：${JSON.stringify(out)}`);
});

test('B-1 ② 未配 sourceRegex：渲染参数与改前一致（不出现该键），正文照常解析', async () => {
  const engine = new LegadoEngine();
  const rule = engine.compile({ ...makeRule(), ruleContent: { content: '#chapter' } }).rule!;
  const { ctx, renderCalls } = makeCtx({ render: async () => CONTENT_HTML });

  const out = await engine.content(rule, { action: 'content', id: WEBVIEW_CHAPTER_URL }, ctx);

  assert.equal(renderCalls.length, 1);
  assert.equal(renderCalls[0]!.opts, undefined, `未配置时渲染参数应与改前一致（undefined），实得 ${JSON.stringify(renderCalls[0]!.opts)}`);
  assert.match(out.paragraphs.join(''), /第一段正文/);
});

test('B-1 ③ 非法正则：抛可读 RULE_PARSE，不崩、不静默', async () => {
  const engine = new LegadoEngine();
  const rule = engine.compile(makeRule('([')).rule!;
  const { ctx, renderCalls } = makeCtx({ render: async () => RESOURCE_URL });

  await assert.rejects(
    () => engine.content(rule, { action: 'content', id: WEBVIEW_CHAPTER_URL }, ctx),
    (e: unknown) => {
      assert.equal((e as { code?: string }).code, 'RULE_PARSE', `应为 RULE_PARSE，实际 ${String(e)}`);
      assert.match(String((e as { detail?: { rule?: string } }).detail?.rule ?? ''), /sourceRegex.*不是合法正则/);
      return true;
    },
  );
  assert.equal(renderCalls.length, 0, '非法正则在调用渲染器之前就该拦下（不把 SyntaxError 丢给宿主）');
});

test('B-1 ④ 非 webView 分支：配了 sourceRegex 也不影响普通 HTTP 抓取', async () => {
  const engine = new LegadoEngine();
  const rule = engine.compile({ ...makeRule(REGEX), ruleContent: { content: '#chapter', sourceRegex: REGEX } }).rule!;
  const { ctx, httpCalls, renderCalls } = makeCtx({ render: async () => RESOURCE_URL });

  const out = await engine.content(rule, { action: 'content', id: CHAPTER_URL }, ctx);

  assert.equal(httpCalls.length, 1, '非 webView 分支照旧发普通请求');
  assert.equal(renderCalls.length, 0, '非 webView 分支不得触发渲染器');
  assert.match(out.paragraphs.join(''), /第二段正文/);
});
