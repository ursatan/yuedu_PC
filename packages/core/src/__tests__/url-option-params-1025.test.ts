/**
 * `#1025` Legado `UrlOption.params` 的回归锁。
 *
 * 为什么必须有：`params` 此前被**静默丢弃**，症状是「接口返回空 ⇒ 列表 0 条」，
 * 而报错会指向 JS 里后续的某一行（`src.match(...)` / `JSON.parse('')`），
 * 让人以为源写错了。实测源：软件库-岚揍云 `filemoreajax.php`（`{uri,img}` 缺一不可）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { prepareRequest } from '../net/url-prep';

test('#1025 ,{params} 拼进查询串（保留 method/body 语义）', () => {
  const r = prepareRequest(
    'https://site.test/filemoreajax.php,{"method":"POST","params":{"uri":"b0018itn6h","img":""},"body":"a=1&b=2"}',
  );
  assert.equal(r.url, 'https://site.test/filemoreajax.php?uri=b0018itn6h&img=');
  assert.equal(r.method, 'POST');
  assert.equal(r.body, 'a=1&b=2');
});

test('#1025 已有查询串用 & 拼；params 值要做 URL 编码', () => {
  const r = prepareRequest('https://site.test/x.php?t=1,{"params":{"q":"a b&c"}}');
  assert.equal(r.url, 'https://site.test/x.php?t=1&q=a%20b%26c');
});

test('#1025 没有 params 时 URL 一个字都不变（零回归）', () => {
  assert.equal(prepareRequest('https://site.test/a.php,{"method":"POST","body":"x=1"}').url, 'https://site.test/a.php');
  assert.equal(prepareRequest('https://site.test/a.php').url, 'https://site.test/a.php');
});

test('#1025 params 里的 null/undefined 值跳过（源常把可选项留空）', () => {
  const r = prepareRequest('https://site.test/x,{"params":{"a":"1","b":null}}');
  assert.equal(r.url, 'https://site.test/x?a=1');
});
