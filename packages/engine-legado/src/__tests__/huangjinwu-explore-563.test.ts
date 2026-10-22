/**
 * `#563` 引擎级对照锁：黄金屋 bookList（`<js>` + `Jsoup.parse(h, base)` + `abs:href`）
 * 在**引擎**里也应出 30 项 —— 探针修好不代表引擎好，两边都必须锁。
 *
 * ★ `#566` 自包含化：旧版读 `F:/yuedu_PC/.tmp-hj-page.html`（根级一次性探针产物，
 * 被 `.gitignore` 的 `.tmp-*` 规则忽略）与 `data/imported-sources.json`（`data/*.json`
 * 同样不入库）⇒ 这两个文件任一被清理/在新克隆缺失，本锁就整文件 ENOENT 假失败
 * （10-22 全量实测中招：`.tmp-hj-page.html` 已被 10-21 清理删掉）。现改为读**同目录
 * fixtures/** 的两份快照（均在 git 内）：
 *   · `hj-rank-allvisit-1.html` —— 2026-10-22 实拉的真实榜单页（30 张 `a.book-card`）；
 *   · `hj-source.json` —— 当日 `imported-sources.json` 里的黄金屋源规则快照。
 * 快照的意义：断言值随快照稳定（线上排行榜会变，快照不会）；本锁锁的是**引擎的
 * abs:/baseUri 行为**，不是源的时效 —— 改源要同步改快照，别让锁去追线上。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LegadoEngine } from '../index';
import {
  createTraceSink,
  createVariableStore,
  createMemoryKeyValueStore,
  createWorkerSandboxPool,
  type EngineContext,
  type HttpClient,
} from '@yuedu/core';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name: string): string => fs.readFileSync(path.join(here, 'fixtures', name), 'utf8');
const PAGE = fixture('hj-rank-allvisit-1.html');
const raw = JSON.parse(fixture('hj-source.json')) as Record<string, unknown>;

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

test('引擎 category（mock 页面 = fixtures 里的真实榜单页快照）应命中 30 项', async () => {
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
    assert.match(String(out.items[0]?.title ?? ''), /从五禽拳开始肉身成圣/);
    // ★ abs:href 回归锁：bookUrl 来自 `e.attr('abs:href')` —— 缺基址时它恒空串，
    // 规则里 `if(!u) continue` 把每项跳过（#563 的病根：0 项）。
    const bookUrl = String((out.items[0]?.payload as { bookUrl?: string } | undefined)?.bookUrl ?? '');
    assert.match(bookUrl, /^https:\/\/www\.huangjinwu\.org\/novel\/\d+$/, `bookUrl 应解出绝对地址，实际：${bookUrl}`);
    // 封面由 jsLib 的 HJ_B（绝对基址）拼出 ⇒ 同样必须是绝对地址
    assert.match(String(out.items[0]?.cover ?? ''), /^https:\/\/www\.huangjinwu\.org\//, `封面也应解出绝对地址：${out.items[0]?.cover}`);
  } finally {
    await (pool as { destroy?: () => Promise<void> }).destroy?.();
  }
});
