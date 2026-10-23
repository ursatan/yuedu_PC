/**
 * `#583` **源自绘 UI 渲染通道**（七猫：段评 / 本章说 / 神评 / 书评）。
 *
 * 三段链路里**引擎侧**的两段：
 *  ① 正文「选项图片」（`img` + `,{…click…}`）⇒ 额外下发 `html`，并把图片重写成**合法标签**
 *     （`src` + `data-yuedu-ui`）——源给的裸引号形态在浏览器解析时属性会被截断；
 *  ② `evalUiAction`：把 `click` / `callBackJs` 放进**源的真实环境**（jsLib + 源桩）求值，
 *     把 `java.showBrowser` 记录的面板地址带回来（前端据此开页内浏览器）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { LegadoEngine, optionImagesHtml, parseOptionImageSrc } from '../engine';
import { compileBookSource } from '../model/book-source';
import type { EngineContext, HttpResponse } from '@yuedu/core';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '@yuedu/core';

const OPTION_IMG =
  '<img src="data:image/svg+xml;base64,PHN2Zy8+,{"style":"text","type":"qmpl","click":"qmC_OpenComment(\\"paragraph\\",\\"1\\",\\"2\\",\\"abc\\")"}">';

function makeCtx(body: string): EngineContext {
  return {
    reqId: 'ui-583',
    sourceId: 'https://api-bc.wtzw.com#测试',
    signal: new AbortController().signal,
    http: {
      async request(url: string): Promise<HttpResponse> {
        // 目录页/正文页同一个假服务：/ch/ 走正文，其余走「详情页」
        const isChapter = /\/ch\//.test(url);
        return {
          status: 200,
          headers: { 'content-type': isChapter ? 'text/plain' : 'text/html' },
          body: isChapter ? body : '<html><body><div class="ch"><a href="/ch/1">第1章</a></div></body></html>',
          url,
        };
      },
    },
    sandbox: { async eval() { return ''; } } as never,
    trace: createTraceSink(),
    variables: createVariableStore(),
    storage: createMemoryKeyValueStore(),
    toastSink: [],
  };
}

function compile(raw: Record<string, unknown>) {
  const out = compileBookSource(raw);
  assert.ok(out.ok && out.rule, `compile 失败：${JSON.stringify(out.issues)}`);
  return out.rule!;
}

test('#583 parseOptionImageSrc：按最后一个 ",{" 切分，普通图片不误判', () => {
  const p = parseOptionImageSrc(
    'data:image/svg+xml;base64,AAA,{"style":"text","type":"qmpl","click":"qmC_OpenComment()"}',
  );
  assert.ok(p, '选项图应被识别');
  assert.equal(p!.src, 'data:image/svg+xml;base64,AAA');
  assert.equal(p!.opt['type'], 'qmpl');
  assert.equal(parseOptionImageSrc('https://x.test/a.png'), null, '普通插图不带选项 JSON');
  assert.equal(parseOptionImageSrc('data:image/png;base64,AAA,{bad json}'), null, '坏 JSON 不识别');
});

test('#583 optionImagesHtml：文本逐字保留 + 图片重写成合法标签（裸引号不能进 DOM）', () => {
  const raw = `第一段${OPTION_IMG}\n第二段 & <b>不是标签</b>`;
  const html = optionImagesHtml(raw);
  assert.ok(html.includes('第一段'), '文本必须保留');
  assert.ok(html.includes('第二段 &amp; &lt;b&gt;不是标签&lt;/b&gt;'), '文本要转义');
  assert.ok(/data-yuedu-ui="/.test(html), '选项 JSON 必须挪到 data-yuedu-ui');
  assert.ok(!/src="[^"]*,{/.test(html), 'src 里不能再带选项 JSON');
  assert.ok(html.includes('&quot;click&quot;'), 'JSON 里的引号必须转义成实体');
  assert.equal(optionImagesHtml('普通正文 <img src="https://x.test/a.png">'), '', '普通图不触发 html');
});

test('#583 content：有选项图 ⇒ 同时下发 paragraphs 与 html（七猫段评气泡不再变 [图]）', async () => {
  const raw = {
    bookSourceUrl: 'https://k.test',
    bookSourceName: '七猫测试',
    searchUrl: 'https://k.test/s?q={{key}}',
    ruleBookInfo: { name: 'h1@text', tocUrl: '{{baseUrl}}' },
    ruleToc: { chapterList: '.ch', chapterName: 'a@text', chapterUrl: 'a@href' },
    ruleContent: { content: '@js:result' },
  };
  const rule = compile(raw);
  const ctx = makeCtx(`正文第一句${OPTION_IMG}\n正文第二句`);
  const d = await new LegadoEngine().detail(
    rule as never,
    { action: 'detail', id: JSON.stringify({ bookUrl: 'https://k.test/book/1' }) },
    ctx,
  );
  const ch = d.chapters?.[0];
  assert.ok(ch, '应有章节');
  const c = await new LegadoEngine().content(rule as never, { action: 'content', id: JSON.stringify(ch!.payload) }, ctx);
  assert.ok(c.paragraphs.length >= 2, '纯文本段落照旧（TTS / 缓存等仍可用）');
  assert.ok(c.html, '必须下发 html');
  assert.ok(c.htmlBaseUrl, 'html 必须带 base');
  assert.ok(c.html!.includes('data-yuedu-ui'), '按钮必须是合法标签');
});

test('#583 evalUiAction：jsLib 函数可跑，java.showBrowser 的面板地址带回前端', async () => {
  const raw = {
    bookSourceUrl: 'https://k.test',
    bookSourceName: '七猫测试',
    searchUrl: 'https://k.test/s?q={{key}}',
    jsLib: [
      'var LAST = "";',
      'function openPanel(bid, ev){',
      '  LAST = String(bid);',
      '  java.showBrowser("https://api-cmnt.wtzw.com/", "<b>" + bid + "</b>", "", "{}");',
      '  return true;',
      '}',
      'function whichEvent(e){ return String(e); }',
    ].join('\n'),
    ruleSearch: { bookList: '.item', name: 'a@text', bookUrl: 'a@href' },
    ruleToc: { chapterList: '.ch', chapterName: 'a@text', chapterUrl: 'a@href' },
    ruleContent: { content: 'x' },
  };
  const rule = compile(raw);
  const ctx = makeCtx('<html><body></body></html>');
  const engine = new LegadoEngine();
  const r = await engine.evalUiAction(rule as never, { code: 'openPanel("203436", event)' }, ctx);
  assert.equal(r.value, 'true');
  assert.ok(r.browserUrl?.startsWith('data:text/html;base64,'), 'showBrowser 的 html 必须转 data URL');
  assert.ok(r.browserUrl!.length > 20);

  // 事件绑定（callBackJs 的分支判据）
  const r2 = await engine.evalUiAction(rule as never, { code: 'whichEvent(event)', event: 'clickCustomButton' }, ctx);
  assert.equal(r2.value, 'clickCustomButton');
});
