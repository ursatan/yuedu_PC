/**
 * 缺陷类BL 回归锁：`/api/proxy` 的 Referer 候选表（`refererChain`）。
 *
 * 背景：上游防盗链的判据**没有统一约定**，语料里两种相反规则都真实存在 ——
 *   · CDN 图床认「源站点」Referer（用资源自身 origin 一定被拒）；
 *   · 🔊书音M 的音频直链认「资源自身」origin（用源站点 origin 被 403）。
 * 所以只能先试源站点、被拒再试资源自身；而**显式指定 / 源 header 规则**必须单次权威。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REFERER_RETRY_STATUS, originOf, refererChain } from '../proxy-referer';

test('origin(): 取 origin + 尾斜杠；不可解析给空串', () => {
  assert.equal(originOf('https://a.b/c/d?e=1'), 'https://a.b/');
  assert.equal(originOf('http://a.b:8080/x'), 'http://a.b:8080/');
  assert.equal(originOf('not a url'), '');
  assert.equal(originOf(undefined), '');
});

test('① 两段阶梯：源站点 origin 在前、资源自身 origin 在后', () => {
  assert.deepEqual(
    refererChain({ srcSite: 'https://m.shuyinfm.com/', assetOrigin: 'https://api.aikeu.com/' }),
    ['https://m.shuyinfm.com/', 'https://api.aikeu.com/'],
  );
});

test('① 两者相同 → 去重，只试一次（不白跑第二趟）', () => {
  assert.deepEqual(refererChain({ srcSite: 'https://a.b/', assetOrigin: 'https://a.b/' }), ['https://a.b/']);
});

test('① 缺失的 origin 不占位（避免发出空 Referer 的第二次请求）', () => {
  assert.deepEqual(refererChain({ srcSite: '', assetOrigin: 'https://a.b/' }), ['https://a.b/']);
  assert.deepEqual(refererChain({ srcSite: 'https://a.b/' }), ['https://a.b/']);
});

test('① 两个都没有 → 返回 [""]（= 不设 Referer，仍发一次请求）', () => {
  assert.deepEqual(refererChain({}), ['']);
});

test('② 显式 ?r= 权威：单次，不降级到资源自身 origin', () => {
  assert.deepEqual(
    refererChain({ explicit: 'https://explicit.test/', srcSite: 'https://s.test/', assetOrigin: 'https://a.test/' }),
    ['https://explicit.test/'],
  );
});

test('② 源 header 规则声明的 Referer 权威：单次', () => {
  assert.deepEqual(
    refererChain({ headerRef: 'https://from-rule.test/', srcSite: 'https://s.test/', assetOrigin: 'https://a.test/' }),
    ['https://from-rule.test/'],
  );
});

test('② 显式 ?r= 非 http(s) 时视为未指定（退回阶梯）', () => {
  assert.deepEqual(refererChain({ explicit: 'javascript:alert(1)', srcSite: 'https://s.test/' }), ['https://s.test/']);
});

test('③ 只在这三个状态码上换 Referer 重试（5xx/超时不属于防盗链）', () => {
  assert.equal(REFERER_RETRY_STATUS.has(401), true);
  assert.equal(REFERER_RETRY_STATUS.has(403), true);
  assert.equal(REFERER_RETRY_STATUS.has(404), true);
  for (const code of [200, 301, 400, 500, 502, 503]) {
    assert.equal(REFERER_RETRY_STATUS.has(code), false, `${code} 不应触发 Referer 重试`);
  }
});
