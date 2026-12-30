/**
 * 回归锁：`/api/proxy` 回传 HTML 文档时的两道修补（`#435`，91视频「播放器全黑」）。
 *
 * 真机 CDP 实测（`.tmp-432/probe-435-base.mjs`）：
 *   · 经代理原样回传 ⇒ 播放器页 `typeof Hls === "undefined"`、`video.readyState === 0`（黑屏）；
 *   · 加 `<base href=上游URL>` ⇒ `typeof Hls === "function"`（相对 JS 取到了）。
 * 而 `<base>` 只管相对资源：页内 `getQueryVariable("url")` 读的是 `location.search`，
 * 代理后它只剩我们的 `u=…` ⇒ 还要 `history.replaceState` 把 search 还原成上游那份。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
// `#457`「响应体像不像 HTML 文档」的判据（core 唯一实现，服务端路由与 web 取页共用）
import { looksLikeHtmlDocument } from '@yuedu/core';
import { startServerApp, startUpstream } from './helpers/ctx';
import { docPatchHead, injectProxiedDocPatches } from '../proxy-doc';

const UP = 'https://ha2.dd.frcfwb.cn/t2player.html?url=https://ehapp2.dd.frcfwb.cn/cshort/x.m3u8';

test('修补片段：`<base>` 指上游 + `location.search` 还原成上游 search', () => {
  const p = docPatchHead(UP);
  assert.ok(p.startsWith('<base href="https://ha2.dd.frcfwb.cn/t2player.html?url='), `实际：${p}`);
  assert.ok(p.includes('history.replaceState'), '必须还原 location.search（页内脚本靠它取参数）');
  // 只还原 search：路径仍是我们的路由；★ 且必须是**绝对地址**（`<base>` 已在前面把
  // 相对地址的解析基准指到上游 ⇒ 相对写法会跨源、replaceState 抛 SecurityError）
  assert.ok(p.includes('location.origin+location.pathname+'), '必须以绝对地址（origin+pathname）拼 search');
  assert.ok(p.includes('?url='), '上游 search 原样带上');
  assert.ok(p.endsWith('</script>'), `片段应以闭合标签结束，实际：${p}`);
  // ★ 生成的 **JS 体内**不得出现字面闭合标签（否则脚本会被页面解析器提前截断）
  const body = p.slice(p.indexOf('<script>') + '<script>'.length, p.indexOf('</script>'));
  assert.ok(body.length > 0 && !body.includes('</script'), `JS 体内不得有闭合标签，实际：${body}`);
  // 上游 query 里带 `</script>` 时也必须被转义掉
  const evil = docPatchHead('https://a.b/c?x=</script>');
  const evilBody = evil.slice(evil.indexOf('<script>') + '<script>'.length, evil.indexOf('</script>'));
  assert.ok(!evilBody.includes('</script'), `实测恶意 query 也要转义，实际：${evilBody}`);
});

test('注入位置：必须在 `<head>` 之后（排在页面自己的脚本之前）', () => {
  const html = '<!doctype html><html><head><title>t</title><script src="hls7.min.js"></script></head><body></body></html>';
  const out = injectProxiedDocPatches(html, UP);
  assert.ok(out.indexOf('<base href=') > out.indexOf('<head>'), '应插在 head 开标签之后');
  assert.ok(out.indexOf('<base href=') < out.indexOf('<script src="hls7.min.js">'), '★ 必须早于页面自己的脚本');
  assert.ok(out.endsWith('</html>'), '其余内容不动');
});

test('无 `<head>` / 无 `<html>` 也能注入；上游 URL 不可解析 ⇒ 原样返回（不猜）', () => {
  assert.ok(injectProxiedDocPatches('<div>x</div>', UP).startsWith('<base href='), '没有 head/html ⇒ 前置');
  const noHead = injectProxiedDocPatches('<html x><body>y</body></html>', UP);
  assert.ok(noHead.indexOf('<base href=') > noHead.indexOf('<html x>'), '有 html ⇒ 插在 html 之后');

  const raw = '<html><head></head></html>';
  assert.equal(injectProxiedDocPatches(raw, ''), raw);
  assert.equal(injectProxiedDocPatches(raw, 'not a url'), raw);
  assert.equal(docPatchHead('not a url'), '');
});

test('上游无 query ⇒ 只注 `<base>`（不写无意义的 replaceState）', () => {
  const p = docPatchHead('https://a.b/c.html');
  assert.ok(p.startsWith('<base href="https://a.b/c.html">'));
  assert.ok(!p.includes('replaceState'), `实际：${p}`);
});

test('属性值转义：上游 URL 里的引号/& 不破坏 `<base>`', () => {
  const p = docPatchHead('https://a.b/c.html?q="x"&y=<z>');
  assert.ok(p.includes('&quot;') && p.includes('&amp;') && p.includes('&lt;'), `实际：${p}`);
});

/**
 * `#457` ★ 回归锁：**只看 `content-type` 不够，必须看 body 形状**。
 *
 * 用户 2026-10-14 实测（「源仓库导入失败」）：`www.yckceo.com/index/durl/add.html?data=…`
 * 是 `text/html` 却只回 **一行纯文本 URL**（62 字节）⇒ 补丁被注入到纯文本前 ⇒ 站内脚本
 * （经壳层 NET 桥 `fetch` 它）拿到 `<base href=…><script>…</script>https://…` ⇒ 弹层里的
 * "生成地址"被污染 ⇒ 复制到导入框报「请输入 http(s) 开头的地址」。
 */
test('#457 判据：纯文本 / JSON / 清单**不算文档**（补丁绝不注入它们）', () => {
  // ↑ 上面那行是**实测原样**的响应体（一行临时地址）
  const plainOneLine = 'https://www.yckceo.com/d/e5d4ecc64b4c21055ad6a3f9f5d65c26\n';
  assert.equal(looksLikeHtmlDocument(plainOneLine), false, '一行纯文本不得当文档（本次回归的根因）');
  assert.equal(looksLikeHtmlDocument('{"a":1}'), false, 'JSON 不是文档');
  assert.equal(looksLikeHtmlDocument('  [1,2,3]'), false, 'JSON 数组不是文档');
  assert.equal(looksLikeHtmlDocument('#EXTM3U\n#EXTINF:10,\nhttps://x/y.ts'), false, 'm3u8 清单不是文档');
  assert.equal(looksLikeHtmlDocument(''), false);
  assert.equal(looksLikeHtmlDocument('   \n  '), false, '空白不是文档');
  // 保守：`<html` 出现在 2KB 之后 ⇒ 不当文档（宁可少注入）
  assert.equal(looksLikeHtmlDocument('x'.repeat(3000) + '<html>'), false);

  // 真文档必须认（否则 `#435` 的播放器修复会被误伤）
  for (const doc of [
    '<!doctype html><html><head><title>t</title></head><body></body></html>',
    '<HTML><HEAD></HEAD></HTML>',
    '<head><script src="hls7.min.js"></script></head>',
    '<html x><body>y</body></html>',
  ]) {
    assert.equal(looksLikeHtmlDocument(doc), true, `应认作文档：${doc.slice(0, 40)}`);
  }
});

test('#457 接线（行为）：`/api/proxy` 只给「真文档」打补丁，JSON/文本一律原样', async () => {
  // R40：原静态锁是 `readFileSync('src/routes/proxy/doc-patch.ts')` + 正则，
  // 换成「起 app → 打真请求 → 看回包字节」：HTML 必须有 `<base>`，JSON 必须一个字节都不动。
  const html = '<!doctype html><html><head><title>播放器</title></head><body><div id="app"></div></body></html>';
  const json = '{"code":0,"data":{"name":"不是文档"}}';
  const up = await startUpstream({
    '/player.html': { headers: { 'content-type': 'text/html; charset=utf-8' }, body: html },
    '/api/list.json': { headers: { 'content-type': 'application/json; charset=utf-8' }, body: json },
  });
  const srv = await startServerApp();
  try {
    const docRes = await srv.app.inject({
      method: 'GET',
      // 查询串只放不带 `://` 的参数：`guardProxyUrl` 会把「一个 URL 里出现两处 `://`」判成源规则拼接错误（400）
      url: `/api/proxy?u=${encodeURIComponent(`${up.origin}/player.html?token=abc`)}`,
    });
    assert.equal(docRes.statusCode, 200);
    assert.match(docRes.body, /<base href="http:\/\/127\.0\.0\.1:\d+\/player\.html\?token=abc"/,
      `HTML 文档必须注 <base href=上游>：${docRes.body.slice(0, 300)}`);
    assert.match(docRes.body, /history\.replaceState/, '页内还原 location.search 的脚本必须一起注入');

    const jsonRes = await srv.app.inject({
      method: 'GET',
      url: `/api/proxy?u=${encodeURIComponent(`${up.origin}/api/list.json`)}`,
    });
    assert.equal(jsonRes.statusCode, 200);
    assert.equal(jsonRes.body.includes('<base'), false, `JSON 不得被当文档打补丁：${jsonRes.body.slice(0, 200)}`);
    assert.equal(jsonRes.body.includes('replaceState'), false, 'JSON 里也不许混进补丁脚本');
    assert.deepEqual(JSON.parse(jsonRes.body), JSON.parse(json), 'JSON 回包必须逐字等价（补丁不能改字节）');
  } finally {
    await srv.stop();
    await up.close();
  }
});