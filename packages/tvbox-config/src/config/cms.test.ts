/**
 * CMS 投影用例。
 *
 * 这一层是「最大的一块覆盖率近乎免费」的落点：TVBox 的 type 0/1 站点直接投影成
 * `engine-maccms` 的源形态，不写新解析器。所以**格式必须显式写对**：
 * type 0 的站点很多 api 里没有 `/at/xml/` 后缀，靠自动推断会判成 json，
 * 拿 XML 当 JSON 解析的结果是「列表恒 0 条」——最难查的一类故障。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { toCmsSource } from './cms';
import { triageSite } from './triage';
import type { TvBoxSite } from './model';

function site(partial: Partial<TvBoxSite>): TvBoxSite {
  return {
    key: 'k',
    name: '站点',
    type: 1,
    api: 'https://a.com/api.php/provide/vod/',
    playerType: 1,
    searchable: true,
    quickSearch: true,
    filterable: false,
    hide: false,
    ...partial,
  };
}

test('type 0 → format=xml（即使 api 里没有 /at/xml/）', () => {
  const out = toCmsSource(site({ type: 0, api: 'https://a.com/api.php/provide/vod/' }));
  assert.equal(out?.format, 'xml');
  assert.equal(out?.apiUrl, 'https://a.com/api.php/provide/vod/');
});

test('type 1 → format=json', () => {
  assert.equal(toCmsSource(site({ type: 1 }))?.format, 'json');
});

test('playUrl 与 header 要透传（TVBox 的 playUrl 语义与 maccms 的 playUrl 一致）', () => {
  const out = toCmsSource(
    site({ playUrl: 'https://jx/?url=', header: { Referer: 'https://a.com/' } }),
  );
  assert.equal(out?.playUrl, 'https://jx/?url=');
  assert.equal(out?.header?.['Referer'], 'https://a.com/');
});

test('非 CMS 站点（jar/js/py/local）一律不投影', () => {
  assert.equal(toCmsSource(site({ type: 3, api: 'csp_X' })), undefined);
  assert.equal(toCmsSource(site({ type: 3, api: 'https://a/x.js' })), undefined);
  assert.equal(toCmsSource(site({ type: 3, api: 'https://a/x.py' })), undefined);
  assert.equal(toCmsSource(site({ type: 3, api: 'clan://localhost/x.jar' })), undefined);
});

test('投影只可能发生在分诊为 cms/ready 的站点上（两层判据必须一致）', () => {
  for (const type of [0, 1, 3, 4]) {
    const s = site({ type, api: 'https://a.com/api.php/provide/vod/' });
    const t = triageSite(s);
    const out = toCmsSource(s);
    assert.equal(Boolean(out), t.runtime === 'cms' && t.status === 'ready', `type=${type} 两层判据不一致`);
  }
});
