/**
 * `#913` catvod 站点兼容补丁：ikanbot 详情 token 修复。
 *
 * 样本全部来自 2026-12-01 的真实站点：
 * - 详情页 `<input id="current_id" value="1032566">` / `<input id="e_token" value="r3me…">`
 * - 页面 `get_tks()` 算出的 token = `e7afe2d1b0bd9d6ad6b15984376cbaa4`（实测接口 200）
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  deriveIkanbotToken,
  harvestIkanbotPage,
  parseIkanbotPage,
  repairCatvodRequest,
  resetIkanbotTokenCache,
} from './compat';

const PAGE_HTML = `
  <input type="hidden" id="current_id" value="1032566"/>
  <input type="hidden" id="e_token" value="r3me7afe2d10dib0bd9d6acd6b15984r376cbaa4"/>
  <input type="hidden" id="mtype" value="1"/>
`;

const SAMPLE_URL =
  'https://www.ikanbot.com/api/getResN?videoId=1032566&mtype=2&token=9109590b194731fde643ce27924fcf6f';

function fakeHttp(body = PAGE_HTML, status = 200) {
  const calls: Array<{ url: string; headers?: Record<string, string> }> = [];
  return {
    calls,
    async request(url: string, opts: { headers?: Record<string, string> } = {}) {
      calls.push({ url, ...(opts.headers ? { headers: opts.headers } : {}) });
      return { status, body };
    },
  };
}

test('deriveIkanbotToken：真实样本 current_id + e_token ⇒ v_tks', () => {
  assert.equal(
    deriveIkanbotToken('1032566', 'r3me7afe2d10dib0bd9d6acd6b15984r376cbaa4'),
    'e7afe2d1b0bd9d6ad6b15984376cbaa4',
  );
  assert.equal(deriveIkanbotToken('', 'abc'), '');
});

test('parseIkanbotPage：缺 e_token / current_id 视为页面不可用', () => {
  assert.deepEqual(parseIkanbotPage(PAGE_HTML), {
    currentId: '1032566',
    eToken: 'r3me7afe2d10dib0bd9d6acd6b15984r376cbaa4',
    mtype: '1',
  });
  assert.equal(parseIkanbotPage('<html>Cloudflare</html>'), undefined);
});

test('repairCatvodRequest：旧 token 的接口请求被换成页面算出的 token', async () => {
  resetIkanbotTokenCache();
  const http = fakeHttp();
  const out = await repairCatvodRequest({ url: SAMPLE_URL, method: 'GET', http });
  const u = new URL(out.url);
  assert.equal(u.searchParams.get('token'), 'e7afe2d1b0bd9d6ad6b15984376cbaa4');
  assert.equal(u.searchParams.get('mtype'), '1');
  // 第一次没有页面缓存 ⇒ 补拉一次详情页（桌面 UA）
  assert.equal(http.calls.length, 1);
  assert.match(http.calls[0]!.url, /ikanbot\.com\/play\/1032566$/);
  assert.match(http.calls[0]!.headers?.['User-Agent'] ?? '', /Windows NT/);
});

test('repairCatvodRequest：脚本已自行请求过详情页时不再补拉（harvest）', async () => {
  resetIkanbotTokenCache();
  harvestIkanbotPage('https://www.ikanbot.com/play/1032566', PAGE_HTML);
  const http = fakeHttp();
  const out = await repairCatvodRequest({ url: SAMPLE_URL, method: 'GET', http });
  assert.equal(new URL(out.url).searchParams.get('token'), 'e7afe2d1b0bd9d6ad6b15984376cbaa4');
  assert.equal(http.calls.length, 0);
});

test('repairCatvodRequest：token 已不是旧常量 ⇒ 不碰（给更新后的脚本让路）', async () => {
  resetIkanbotTokenCache();
  const http = fakeHttp();
  const url = 'https://www.ikanbot.com/api/getResN?videoId=1&mtype=1&token=fresh-token';
  const out = await repairCatvodRequest({ url, method: 'GET', http });
  assert.equal(out.url, url);
  assert.equal(http.calls.length, 0);
});

test('repairCatvodRequest：详情页改用桌面 UA 并去掉首页 Referer（两者实测都会 403）', async () => {
  resetIkanbotTokenCache();
  const out = await repairCatvodRequest({
    url: 'https://www.ikanbot.com/play/1032566',
    method: 'GET',
    headers: {
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X)',
      referer: 'https://www.ikanbot.com',
      'Accept-Language': 'zh-CN',
    },
    http: fakeHttp(),
  });
  assert.match(out.headers?.['User-Agent'] ?? '', /Windows NT/);
  assert.equal(Object.keys(out.headers ?? {}).some((k) => k.toLowerCase() === 'referer'), false);
  assert.equal(out.headers?.['Accept-Language'], 'zh-CN');
});

test('repairCatvodRequest：页面拿不到 token ⇒ 原样透传（如实失败）', async () => {
  resetIkanbotTokenCache();
  const out = await repairCatvodRequest({ url: SAMPLE_URL, method: 'GET', http: fakeHttp('<html>403</html>', 403) });
  assert.equal(out.url, SAMPLE_URL);
});

test('repairCatvodRequest：非 ikanbot 主机一律不动', async () => {
  const url = 'https://example.test/api/getResN?videoId=1&token=9109590b194731fde643ce27924fcf6f';
  const http = fakeHttp();
  const out = await repairCatvodRequest({ url, method: 'GET', http });
  assert.equal(out.url, url);
  assert.equal(http.calls.length, 0);
});
