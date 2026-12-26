/**
 * 回归锁：**POST 表单体的默认 Content-Type** 与 **`java.ajaxAll`**（两者都曾造成「L1 能跑、worker 跑不了」）。
 *
 * ① POST 表单体默认头
 *    Legado POST 非 JSON/XML 体走 OkHttp `FormBody` → 自带 `application/x-www-form-urlencoded`。
 *    我们此前只在引擎的 rule-URL 路径补过这个头，**java.ajax/worker 路径没有**：
 *      · L1 走 curl，而 curl 对 `--data-binary` 自带表单头 → 侥幸正常；
 *      · worker 走 undici `fetch`，字符串体默认 `text/plain` → 站点把 body 当非表单。
 *    实测（绿柠小说 exploreUrl）：worker 路径站点回 `{"status":0,"message":"二级聚合id缺失"}`
 *    （响应无 data → 动态子分类静默为空），补头后回 `status:1` + data 数组。
 *    现在默认头放在**共享源码** `net/url-prep.ts` 的 `__yueduOptionRequest`（L1/worker 同一份）。
 *
 * ② `java.ajaxAll(urls)`（Legado `JsExtensions.kt:154-168`）
 *    返回**同序**的 `StrResponse` 数组。此前**只在 worker 里有、L1 缺失** →
 *    L1 路径下落到「未实现的 java.* 返回空串」兜底 → 脚本 `ah[0]` 恒 undefined → 依赖它的分类/列表静默为空。
 *    返回形态用 `String` 包装（`new String(body)` + `.body()`）：`JSON.parse(res)` 与 `res.body()` 两种写法都能用。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createJsEvaluator } from '../selector/js';
import { createVariableStore } from '../store';
import type { SyncHttpRequest, SyncHttpResponse } from '../selector/js';

/** 记录每次同步请求的 method / url / body / headers，并按 url 返回不同 body */
function makeSync(spy: SyncHttpRequest[], bodyFor: (url: string) => string = () => '{"data":[{"id":"7","title":"子分类"}]}') {
  return (req: SyncHttpRequest): SyncHttpResponse => {
    spy.push(req);
    return { status: 200, headers: { 'content-type': 'application/json' }, setCookie: [], body: bodyFor(req.url) };
  };
}

test('POST 表单体（java.ajax）默认带 application/x-www-form-urlencoded', () => {
  const spy: SyncHttpRequest[] = [];
  const ev = createJsEvaluator({ variables: createVariableStore(), syncFetch: makeSync(spy) });
  ev('java.ajax("https://x.test/a.do,{\\"method\\":\\"POST\\",\\"body\\":\\"id=12&page=1\\"}")', {});
  const ct = Object.entries(spy[0]?.headers ?? {}).find(([k]) => k.toLowerCase() === 'content-type');
  assert.ok(ct, `必须补上 Content-Type（否则 worker/fetch 会发 text/plain）：${JSON.stringify(spy[0]?.headers)}`);
  assert.equal(ct?.[1], 'application/x-www-form-urlencoded', `表单体：${ct?.[1]}`);
});

test('POST JSON 体默认带 application/json（对齐 Legado postJson）', () => {
  const spy: SyncHttpRequest[] = [];
  const ev = createJsEvaluator({ variables: createVariableStore(), syncFetch: makeSync(spy) });
  ev('java.ajax("https://x.test/a.do,{\\"method\\":\\"POST\\",\\"body\\":\\"{\\\\\\"a\\\\\\":1}\\"}")', {});
  const ct = Object.entries(spy[0]?.headers ?? {}).find(([k]) => k.toLowerCase() === 'content-type');
  assert.equal(ct?.[1], 'application/json', `JSON 体：${ct?.[1]}`);
});

test('源/选项显式给的 Content-Type 不得被覆盖', () => {
  const spy: SyncHttpRequest[] = [];
  const ev = createJsEvaluator({ variables: createVariableStore(), syncFetch: makeSync(spy) });
  ev('java.ajax("https://x.test/a.do,{\\"method\\":\\"POST\\",\\"body\\":\\"a=1\\",\\"headers\\":{\\"Content-Type\\":\\"application/json\\"}}")', {});
  const ct = Object.entries(spy[0]?.headers ?? {}).find(([k]) => k.toLowerCase() === 'content-type');
  assert.equal(ct?.[1], 'application/json', '显式头优先');
});

test('GET 不带 body 时不补 Content-Type（不得给 GET 加表单头）', () => {
  const spy: SyncHttpRequest[] = [];
  const ev = createJsEvaluator({ variables: createVariableStore(), syncFetch: makeSync(spy) });
  ev('java.ajax("https://x.test/a.do")', {});
  const ct = Object.entries(spy[0]?.headers ?? {}).find(([k]) => k.toLowerCase() === 'content-type');
  assert.equal(ct, undefined, `GET 不该有 Content-Type：${JSON.stringify(spy[0]?.headers)}`);
});

test('java.ajaxAll：返回同序数组，且 res.body() 与 JSON.parse(res) 两种写法都可用', () => {
  const spy: SyncHttpRequest[] = [];
  const ev = createJsEvaluator({
    variables: createVariableStore(),
    syncFetch: makeSync(spy, (url) => `{"data":[{"id":"${url.slice(-1)}"}]}`),
  });
  const out = String(
    ev(
      [
        'var rs = java.ajaxAll(["https://x.test/1", "https://x.test/2", "https://x.test/3"]);',
        'JSON.stringify({ n: rs.length, order: rs.map(function(r){ return JSON.parse(r).data[0].id; }), viaBody: JSON.parse(rs[0].body()).data[0].id });',
      ].join('\n'),
      {},
    ),
  );
  assert.deepEqual(JSON.parse(out), { n: 3, order: ['1', '2', '3'], viaBody: '1' }, out);
  assert.equal(spy.length, 3, '三个 URL 都要发出去');
});

test('java.ajaxAll：非数组入参按空数组处理（不抛错）', () => {
  const spy: SyncHttpRequest[] = [];
  const ev = createJsEvaluator({ variables: createVariableStore(), syncFetch: makeSync(spy) });
  assert.equal(String(ev('java.ajaxAll("https://x.test/1").length', {})), '0');
  assert.equal(spy.length, 0);
});

/**
 * `#1016` **`StrResponse.callTime()` 必须存在且是数字**（上游 `StrResponse.kt:23/50-54`）。
 *
 * 实测（用户 2026-12-11「J 类视频源的 🧭 一键获取线路」）：源脚本按
 * `parseInt(r.callTime(), 10)` 测速选最快线路，而我们的响应视图**没有 `callTime`**
 * ⇒ 调用抛 TypeError ⇒ 被脚本 try/catch 吞掉 ⇒ 每条线都判成超时 ⇒
 * 「线路已获取（自动测速失败，可点⏱手动测）」。
 */
test('#1016 java.ajax/connect 的响应有 callTime()（数字）与 putCallTime()', () => {
  const spy: SyncHttpRequest[] = [];
  const ev = createJsEvaluator({ variables: createVariableStore(), syncFetch: makeSync(spy) });
  const out = String(
    ev(
      'var r = java.connect("https://x.test/status.html");' +
        'var t = parseInt(r.callTime(), 10);' +
        'r.putCallTime(42);' +
        'JSON.stringify({ ok: typeof t === "number" && t >= 0, after: r.callTime() });',
      {},
    ),
  );
  assert.deepEqual(JSON.parse(out), { ok: true, after: 42 }, out);
});

/**
 * `#1011` **`java.post` 的 header 传 Java Map 时不能丢头**。
 *
 * 源脚本写法（上游接受 `java.util.Map`）：
 * ```js
 * var h = new Packages.java.util.HashMap(); h.put('Referer', '…');
 * java.post(url, body, h);
 * ```
 * 我们的 `JavaHashMap` 没有自有可枚举键 ⇒ 旧实现 `{...headers}` 得到 `{}`，头全丢
 * （实测 芒果短剧：代理对象非真 Map，一个自定义头都没发出去）。
 */
test('#1011 java.post 的 header 传 Java HashMap 时头不丢', () => {
  const spy: SyncHttpRequest[] = [];
  const ev = createJsEvaluator({ variables: createVariableStore(), syncFetch: makeSync(spy) });
  ev(
    [
      'var h = new Packages.java.util.HashMap();',
      "h.put('Referer', 'https://x.test/from-hashmap');",
      "h.put('X-Trace', 'abc');",
      "java.post('https://x.test/api', 'a=1', h);",
    ].join('\n'),
    {},
  );
  const got = Object.fromEntries(Object.entries(spy[0]?.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  assert.equal(got['referer'], 'https://x.test/from-hashmap', `头被丢了：${JSON.stringify(spy[0]?.headers)}`);
  assert.equal(got['x-trace'], 'abc', `头被丢了：${JSON.stringify(spy[0]?.headers)}`);
});

/** `#1012` `java.ajaxAll` 的每一项也必须有 `callTime()`（测速类脚本对整批线路取耗时） */
test('#1012 java.ajaxAll 的每项响应都有 callTime()', () => {
  const spy: SyncHttpRequest[] = [];
  const ev = createJsEvaluator({ variables: createVariableStore(), syncFetch: makeSync(spy) });
  const out = String(
    ev(
      'var rs = java.ajaxAll(["https://x.test/1", "https://x.test/2"]);'
        + 'JSON.stringify(rs.map(function(r){ var t = parseInt(r.callTime(), 10); return typeof t === "number" && t >= 0; }));',
      {},
    ),
  );
  assert.deepEqual(JSON.parse(out), [true, true], out);
});
