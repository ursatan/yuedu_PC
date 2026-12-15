/**
 * `#1079` 墨阅系聚合站正文「render-panel 伪标签」回归锁。
 *
 * 现场（用户原话「我看正文还是带 comment」）：
 * 章节接口给的 `<p>正文<comment ident="/get_para_review?…" count="64" /></p>`，经站点
 * `/legado/render` 后**尖括号被去掉**，变成
 * `p正文… comment ident="/get_para_review?…" count="64" //p`。
 * `extractFromRaw` 原来只剥 `<…>`，于是这串标记原文进了段落 ⇒ 阅读区出现 `comment ident=… //p`。
 *
 * 本测试锁三件事：
 *  ① 伪标签行还原成纯正文（首 `p` 与尾 `//p` 都去掉）；
 *  ② 标准 HTML 形态的 `<comment … />` 同样不进正文（既有行为不变）；
 *  ③ 行首是英文 `p` 的正常正文**不被误吃**；`rawHtml` 仍原样保留（段评统计要用）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { EngineContext, HttpResponse } from '@yuedu/core';
import { createMemoryKeyValueStore, createTraceSink, createVariableStore } from '@yuedu/core';

import { LegadoEngine } from '../engine';
import { compileBookSource } from '../model/book-source';

const BASE = 'https://render-panel.test';

function makeCtx(): EngineContext {
  return {
    reqId: 'render-panel-1079',
    sourceId: 'test',
    signal: new AbortController().signal,
    http: {
      async request(url: string): Promise<HttpResponse> {
        return { status: 200, headers: { 'content-type': 'text/html' }, body: '<html></html>', url };
      },
    },
    sandbox: { async eval() { return ''; } } as never,
    trace: createTraceSink(),
    variables: createVariableStore(),
    storage: createMemoryKeyValueStore(),
  };
}

function makeRule(raw: string) {
  const out = compileBookSource({
    bookSourceUrl: BASE,
    bookSourceName: 'render-panel 测试',
    bookSourceType: 0,
    searchUrl: `${BASE}/s?q={{key}}`,
    ruleSearch: { bookList: '.item', name: 'a@text', bookUrl: 'a@href' },
    ruleBookInfo: { name: 'h1@text' },
    ruleToc: { chapterList: '#l li', chapterName: 'a@text', chapterUrl: 'a@href' },
    ruleContent: { content: `@js:${JSON.stringify(raw)}` },
  });
  assert.ok(out.ok && out.rule, `compile 失败：${JSON.stringify(out.issues)}`);
  return out.rule!;
}

const MARK = ' comment ident="/get_para_review?book_id=107580&item_id=107580_20901221&para=1&source=精品限免" count="64" //p';

test('`#1079` 伪标签行（p…//p）⇒ 正文只留正文，标记不进段落', async () => {
  const raw = `【广告】聚合站会一直更新\np上架了，忘语也不说什么废话！${MARK}\n【公告】聚合站会一直更新`;
  const c = (await new LegadoEngine().content(
    makeRule(raw),
    { action: 'content', id: JSON.stringify({ chapterUrl: `${BASE}/c/1`, title: '第1章' }) },
    makeCtx(),
  )) as { paragraphs?: string[] };
  assert.deepEqual(c.paragraphs, [
    '【广告】聚合站会一直更新',
    '上架了，忘语也不说什么废话！',
    '【公告】聚合站会一直更新',
  ]);
});

test('`#1079` 标准 HTML 形态（<p>…<comment/></p>）同样只留正文', async () => {
  const raw = '<p>上架了，忘语也不说什么废话！ <comment ident="/get_para_review?book_id=1&para=1" count="64" /></p>';
  const c = (await new LegadoEngine().content(
    makeRule(raw),
    { action: 'content', id: JSON.stringify({ chapterUrl: `${BASE}/c/1`, title: '第1章' }) },
    makeCtx(),
  )) as { paragraphs?: string[] };
  assert.deepEqual(c.paragraphs, ['上架了，忘语也不说什么废话！']);
});

test('`#1079` 行首是英文 p 的正常正文不被误吃', async () => {
  const raw = 'please read the next line.\npandora box is open.';
  const c = (await new LegadoEngine().content(
    makeRule(raw),
    { action: 'content', id: JSON.stringify({ chapterUrl: `${BASE}/c/1`, title: '第1章' }) },
    makeCtx(),
  )) as { paragraphs?: string[] };
  assert.deepEqual(c.paragraphs, ['please read the next line.', 'pandora box is open.']);
});

test('`#1079` wantRaw 时 rawHtml 仍保留原始标记（段评统计依赖它）', async () => {
  const raw = `p上架了，忘语也不说什么废话！${MARK}`;
  const c = (await new LegadoEngine().content(
    makeRule(raw),
    { action: 'content', id: JSON.stringify({ chapterUrl: `${BASE}/c/1`, title: '第1章', wantRaw: true }) },
    makeCtx(),
  )) as { paragraphs?: string[]; rawHtml?: string };
  assert.equal(c.rawHtml, raw, 'rawHtml 必须是规则原样输出（含 comment 标记）');
  assert.deepEqual(c.paragraphs, ['上架了，忘语也不说什么废话！']);
});

test('`#1079` 段评标记还原成段尾数字气泡（uiMarks，点击开源面板）', async () => {
  const raw = `第一段正文。\np上架了，忘语也不说什么废话！${MARK}`;
  const c = (await new LegadoEngine().content(
    makeRule(raw),
    { action: 'content', id: JSON.stringify({ chapterUrl: `${BASE}/c/1`, title: '第1章' }) },
    makeCtx(),
  )) as { paragraphs?: string[]; uiMarks?: Array<{ para: number; type?: string; label?: string; img?: string; click?: string }> };
  assert.deepEqual(c.paragraphs, ['第一段正文。', '上架了，忘语也不说什么废话！']);
  const m = (c.uiMarks ?? []).find((x) => x.type === 'qmpl');
  assert.ok(m, '必须生成 qmpl 段评气泡');
  assert.equal(m!.para, 1, '气泡挂在该段（0 起）');
  assert.equal(m!.label, '64 条段评');
  assert.match(String(m!.img), /^data:image\/svg\+xml;base64,/);
  assert.match(String(m!.click), /java\.showBrowser\("https:\/\/render-panel\.test\/get_para_review\?/);
});

test('`#1079` 章末「本章说」伪标签还原成章末整宽条（para=-1）', async () => {
  const raw =
    '正文一段。\n' +
    'img ident="/static/para_review.html?mode=chapter&tag=%E6%9C%AC%E7%AB%A0%E8%AF%B4&book_id=107580" src="data:image/svg+xml;base64';
  const c = (await new LegadoEngine().content(
    makeRule(raw),
    { action: 'content', id: JSON.stringify({ chapterUrl: `${BASE}/c/1`, title: '第1章' }) },
    makeCtx(),
  )) as { paragraphs?: string[]; uiMarks?: Array<{ para: number; type?: string; label?: string }> };
  assert.deepEqual(c.paragraphs, ['正文一段。'], '章末入口不能当成正文段落');
  const m = (c.uiMarks ?? []).find((x) => x.type === 'qmpl-chapter-preview');
  assert.ok(m, '必须生成本章说入口');
  assert.equal(m!.para, -1);
  assert.equal(m!.label, '本章说');
});
