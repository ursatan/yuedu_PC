/**
 * `#1029` `searchUrl` 模板推导的回归锁。
 *
 * 这条判据直接决定写进源库的 `searchUrl`：推错一个字，源就是「搜索恒 0 条」，
 * 而人看到的是「站点搜索坏了」。锁四个真实形态：
 *  · 关键词在 query 值里（百分号编码）；
 *  · 关键词在路径里（`/search/三体/2`）；
 *  · 关键词是中文、地址里是 `%XX` 编码；以及 `+` 代空格的 `q=hello+world`；
 *  · 页码参数只**建议**、不自动替换（分类 id 与页码长得一样）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { deriveSearchUrlTemplate } from '../src/utils/search-url-template';

test('#1029 query 里的关键词 → {{key}}（中文按百分号编码识别）', () => {
  const r = deriveSearchUrlTemplate({
    url: 'https://site.com/search?q=%E4%B8%89%E4%BD%93&page=2&sort=new',
    keyword: '三体',
  });
  assert.equal(r.ok, true);
  assert.equal(r.template, 'https://site.com/search?q={{key}}&page=2&sort=new');
  assert.equal(r.hits.length, 1);
  assert.equal(r.hits[0]?.where, 'query');
  assert.equal(r.hits[0]?.name, 'q');
  // 页码建议：参数照保留，换成 {{page}} 的版本一起给出
  assert.equal(r.page?.name, 'page');
  assert.equal(r.page?.url, 'https://site.com/search?q={{key}}&page={{page}}&sort=new');
});

test('#1029 路径里的关键词 → {{key}}，同名参数不受影响', () => {
  const r = deriveSearchUrlTemplate({ url: 'https://site.com/search/%E4%B8%89%E4%BD%93/1.html', keyword: '三体' });
  assert.equal(r.ok, true);
  assert.equal(r.template, 'https://site.com/search/{{key}}/1.html');
  assert.equal(r.hits[0]?.where, 'path');
});

test('#1029 `+` 代空格的写法也认；原文写法也认', () => {
  const a = deriveSearchUrlTemplate({ url: 'https://site.com/s?q=hello+world', keyword: 'hello world' });
  assert.equal(a.ok, true);
  assert.equal(a.template, 'https://site.com/s?q={{key}}');

  const b = deriveSearchUrlTemplate({ url: 'https://site.com/s?kw=三体', keyword: '三体' });
  assert.equal(b.ok, true);
  assert.equal(b.template, 'https://site.com/s?kw={{key}}');
});

test('#1029 页码只建议、不更宽：`p=1` 认，`t=1`/`id=1` 不认（那些常是分类 id）', () => {
  const a = deriveSearchUrlTemplate({ url: 'https://site.com/s?k=abc&p=1', keyword: 'abc' });
  assert.equal(a.page?.name, 'p');
  const b = deriveSearchUrlTemplate({ url: 'https://site.com/s?k=abc&t=1&id=1', keyword: 'abc' });
  assert.equal(b.page, undefined);
});

test('#1029 没命中关键词 ⇒ 不编模板，说清可能是 POST 体', () => {
  const r = deriveSearchUrlTemplate({ url: 'https://site.com/search', keyword: '三体' });
  assert.equal(r.ok, false);
  assert.equal(r.template, 'https://site.com/search');
  assert.match(r.error ?? '', /POST/);
});

test('#1029 输入不完整时不抛错，只给可执行的提示', () => {
  assert.match(deriveSearchUrlTemplate({ url: '', keyword: '三体' }).error ?? '', /搜索结果的地址|结果页/);
  assert.match(deriveSearchUrlTemplate({ url: 'site.com/s?q=x', keyword: 'x' }).error ?? '', /http/);
  assert.match(deriveSearchUrlTemplate({ url: 'https://site.com/s?q=x', keyword: '  ' }).error ?? '', /关键词/);
});

test('#1029 hash 里的关键词也标出来（并提醒 hash 不发到服务端）', () => {
  const r = deriveSearchUrlTemplate({ url: 'https://site.com/#/search?q=%E4%B8%89%E4%BD%93', keyword: '三体' });
  assert.equal(r.ok, true);
  assert.equal(r.template, 'https://site.com/#/search?q={{key}}');
  assert.equal(r.hits[0]?.where, 'hash');
  assert.match(r.notes.join('\n'), /hash/);
});

test('#1029 关键词在 POST 体里 ⇒ 拼出 `,{"method":"POST","body":…}` 尾巴（地址栏看不到的情形）', () => {
  const r = deriveSearchUrlTemplate({
    url: 'https://site.com/search',
    keyword: '三体',
    body: 'kw=%E4%B8%89%E4%BD%93&page=2',
  });
  assert.equal(r.ok, true);
  assert.equal(r.postBody, true);
  assert.equal(r.template, 'https://site.com/search,{"method":"POST","body":"kw={{key}}&page=2"}');
  // 页码建议：body 里的页码也要能换（点第二个按钮才用）
  assert.equal(r.page?.name, 'page');
  assert.equal(r.page?.url, 'https://site.com/search,{"method":"POST","body":"kw={{key}}&page={{page}}"}');
  assert.equal(r.hits[0]?.where, 'body');
});

test('#1029 JSON 请求体：转义后仍是合法 JSON，引擎能切出 body', () => {
  const r = deriveSearchUrlTemplate({ url: 'https://hd6059b.test/api/search', keyword: '三体', body: '{"kw":"三体"}' });
  assert.equal(r.ok, true);
  const opts = JSON.parse(r.template.slice(r.template.indexOf(',') + 1)) as { method: string; body: string };
  assert.equal(opts.method, 'POST');
  assert.equal(opts.body, '{"kw":"{{key}}"}');
});

test('#1029 请求体里也没有关键词 ⇒ 不成功，并提示「确认是那次搜索的 Payload」', () => {
  const r = deriveSearchUrlTemplate({ url: 'https://site.com/search', keyword: '三体', body: 'kw=abc' });
  assert.equal(r.ok, false);
  assert.match(r.notes.join('\n'), /Payload/);
  assert.match(r.error ?? '', /Payload/);
});
