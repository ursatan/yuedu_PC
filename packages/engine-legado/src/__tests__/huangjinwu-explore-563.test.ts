/** `#563` 引擎级对照：黄金屋 bookList（`<js>` + `Jsoup.parse(h, base)` + `abs:href`）在引擎里也应出 30 项 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LegadoEngine } from '../index';
import {
  createTraceSink,
  createVariableStore,
  createMemoryKeyValueStore,
  createWorkerSandboxPool,
  type EngineContext,
  type HttpClient,
  type UnifiedRequest,
} from '@yuedu/core';

const PAGE = fs.readFileSync('F:/yuedu_PC/.tmp-hj-page.html', 'utf8');

const http: HttpClient = {
  async request(url: string) {
    if (url.includes('huangjinwu.org')) {
      return { status: 200, headers: {}, body: PAGE, url };
    }
    throw new Error(`no mock for ${url}`);
  },
};

function makeCtx(h: HttpClient): EngineContext {
  return {
    reqId: 't', sourceId: 'src', signal: new AbortController().signal,
    http: h, sandbox: { async eval() { throw new Error('no sandbox'); } }, trace: createTraceSink(),
    variables: createVariableStore(), storage: createMemoryKeyValueStore(),
  };
}

const hj = JSON.parse(fs.readFileSync('F:/yuedu_PC/data/imported-sources.json', 'utf8'));
const rows: Array<{ raw: Record<string, unknown> }> = Array.isArray(hj.rows ?? hj.sources)
  ? (hj.rows ?? hj.sources)
  : Object.values(hj.rows ?? hj.sources ?? {});
const raw = rows.filter((r) => JSON.stringify(r).includes('黄金屋'))[0]!.raw;

test('引擎 category（mock 页面 = 真实榜单页）应命中 30 项', async () => {
  const engine = new LegadoEngine();
  const r = engine.compile(raw);
  assert.ok(r.ok && r.rule !== undefined, 'compile 应通过');
  // 真 worker 池：黄金屋 bookList 含 `org.jsoup.*` ⇒ 引擎会路由进 worker（与线上同一条路）
  const pool = createWorkerSandboxPool({ size: 1 });
  try {
    const ctx = makeCtx(http);
    ctx.sandbox = pool;
    const out = await engine.category(r.rule!, { action: 'category', page: 1, filters: { explore: '/rank/allvisit/{{page}}.html' } }, ctx);
    assert.equal(out.items.length, 30, `应命中 30 项，实际 ${out.items.length}；error=${JSON.stringify(out.error ?? '')}`);
    // 引擎把 name 归一成 `title`（卡片上显示的就是它）；以前这里是空串 ⇒ 卡片一片空白
    assert.match(String(out.items[0]?.title ?? ''), /开局一座神秘岛/);
    assert.match(String(out.items[0]?.cover ?? ''), /^https:\/\/www\.huangjinwu\.org\//, `封面也应解出绝对地址：${out.items[0]?.cover}`);
  } finally {
    await (pool as { destroy?: () => Promise<void> }).destroy?.();
  }
});
