/**
 * R120（F-26 一期）：**目录渐进推送**的回归锁。
 *
 * 缺陷形态（用户 2026-12-28）：书架书《太荒吞天诀》5,469 章，整段目录要 3.7~21 s，
 * 前端要等**全部**解析完才看到目录（`/api/run/stream` 的 info 帧原先只带书籍信息）。
 *
 * 本轮契约（`core/contract/engine.ts` 的 `onPartial`）：边装配边回调，`chapters` 是
 * **已累积**的章节（只增不减）；节奏 = 首帧 600 章、之后每 +1,800 章一帧；
 * 普通 JSON 请求不传它 ⇒ 行为零变化。
 *
 * 两条断言：
 *  ① 3,000 章 ⇒ 帧内章节数 = 600 → 2,400（递增），最终返回值 3,000，所有帧 `id/title` 一致；
 *  ② 回调抛错（SSE 已断）**不得**影响目录解析与返回值。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EngineContext, HttpResponse, UnifiedDetail } from '@yuedu/core';
import { createEngineCtx } from '@yuedu/testkit';
import { LegadoEngine } from '../engine';
import { compileBookSource } from '../model/book-source';

const BASE = 'https://tocstream.test';

/** 每页 1,000 章 × 3 页 = 3,000 章（跨过 600 / 2,400 两个推送门槛） */
const PAGE_SIZE = 1_000;
const PAGES = 3;

function page(start: number): string {
  const items: string[] = [];
  for (let i = start; i < start + PAGE_SIZE; i++) items.push(`<li><a href="/c/${i}.html">第${i}章</a></li>`);
  return `<html><body><h1>流式目录</h1><ul id="list">${items.join('')}</ul></body></html>`;
}

function makeRule() {
  const raw = {
    bookSourceUrl: BASE,
    bookSourceName: '流式目录测试源',
    bookSourceType: 0,
    searchUrl: `${BASE}/s?q={{key}}`,
    ruleSearch: { bookList: '.item', name: 'a@text', bookUrl: 'a@href' },
    ruleBookInfo: { name: 'h1@text', tocUrl: '/book/1/' },
    ruleToc: {
      chapterList: '#list li',
      chapterName: 'a@text',
      chapterUrl: 'a@href',
      // 两页并发（Legado `getStringList` 多页分支）
      nextTocUrl: `<js>JSON.stringify(['${BASE}/book/1/p2/', '${BASE}/book/1/p3/'])</js>`,
    },
    ruleContent: { content: '.con@html' },
  };
  const out = compileBookSource(raw);
  assert.ok(out.ok && out.rule, 'compile 失败');
  return out.rule!;
}

function makeCtx(extra: Record<string, unknown> = {}): EngineContext {
  return createEngineCtx({
    reqId: 'toc-stream-120',
    sourceId: 'test',
    http: {
      async request(url: string): Promise<HttpResponse> {
        const m = /\/book\/1\/(p(\d)\/)?$/.exec(url);
        if (m) {
          const idx = m[2] ? Number(m[2]) - 1 : 0;
          return { status: 200, headers: {}, body: page(idx * PAGE_SIZE + 1), url };
        }
        return { status: 200, headers: {}, body: '<html><body><h1>流式目录</h1></body></html>', url };
      },
    },
    sandbox: { async eval() { return ''; } } as never,
    extra,
  });
}

const TOTAL = PAGE_SIZE * PAGES;
const REQ = { action: 'detail' as const, id: JSON.stringify({ bookUrl: `${BASE}/book/1/` }) };

test('R120 ① 3,000 章目录 ⇒ 首帧 300 章、之后逐帧递增', async () => {
  const frames: UnifiedDetail[] = [];
  const ctx = makeCtx({ onPartial: (d: UnifiedDetail) => frames.push(d) });
  const d = await new LegadoEngine().detail(makeRule() as never, REQ, ctx);

  assert.equal(d.chapters?.length, TOTAL, '最终目录 = 三页合计');
  const withToc = frames.filter((f) => (f.chapters?.length ?? 0) > 0);
  assert.ok(withToc.length >= 2, `至少要有多帧渐进目录，实得 ${withToc.length}`);
  assert.equal(withToc[0]?.chapters?.length, 300, '首帧 = 首帧门槛（300 章）');
  const lens = withToc.map((f) => f.chapters?.length ?? 0);
  for (let i = 1; i < lens.length; i++) {
    assert.ok(lens[i]! > lens[i - 1]!, `帧内章节数必须递增（累积，不是增量也不是全空）：${lens.join(' → ')}`);
  }
  assert.ok(lens.at(-1)! <= TOTAL, '中间帧不得超过最终目录');
  for (const f of frames) {
    assert.equal(f.id, `${BASE}/book/1/`, '每帧都必须带同一本书的 id（前端 mergeDetail 靠它判同书）');
    assert.equal(f.title, '流式目录', '每帧都要带详情头部（标题）');
  }
});

test('R120 ② 回调抛错（SSE 已断）不影响目录解析与返回值', async () => {
  const ctx = makeCtx({
    onPartial: () => {
      throw new Error('sse closed');
    },
  });
  const d = await new LegadoEngine().detail(makeRule() as never, REQ, ctx);
  assert.equal(d.chapters?.length, TOTAL, '推送失败不得影响完整目录');
  assert.equal(d.tocError ?? '', '', '推送失败不该被记成目录错误');
});
