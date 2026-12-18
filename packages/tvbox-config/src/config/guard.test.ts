/**
 * `#941` wexguard 等价映射用例（10 个类 / 17 条站点）。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  TVBOX_STANDARD_JAR,
  TVBOX_STANDARD_JAR_SHA256,
  guardEquivalentOf,
  isArmGuardApi,
  toStandardGuardSite,
} from './guard';

test('10 个 Guard 类映射到标准 jar 等价类', () => {
  const pairs: Array<[string, string]> = [
    ['csp_NewDouBanGuard', 'csp_Douban'],
    ['csp_BiliGuard', 'csp_Bili'],
    ['csp_AiNewWoggGuard', 'csp_WoggSite'],
    ['csp_AiNewHuaJuanGuard', 'csp_HjZhenCai'],
    ['csp_AiNewJuTouGuard', 'csp_Star2'],
    ['csp_WexAiGuaZiGuard', 'csp_Gz360'],
    ['csp_WexAiJianPianGuard', 'csp_Jianpian'],
    ['csp_WexAiReBoGuard', 'csp_AppRJ'],
    ['csp_MusicAiTangDouGuard', 'csp_AppTd'],
  ];
  for (const [guard, target] of pairs) {
    assert.equal(guardEquivalentOf(guard), target, guard);
  }
});

test('WexAppV7Guard 只映射大师兄那条（AppV7Dsx / 名字）', () => {
  assert.equal(guardEquivalentOf('csp_WexAppV7Guard', { name: '粉猪', ext: '{"config":"AppV7Fz"}' }), undefined);
  assert.equal(guardEquivalentOf('csp_WexAppV7Guard', { name: '师兄', ext: '{"config":"AppV7Dsx"}' }), 'csp_DaShiXiong');
  assert.equal(guardEquivalentOf('csp_WexAppV7Guard', { name: '💥大师兄┃秒播💥' }), 'csp_DaShiXiong');
});

test('未命中/非 Guard 类返回 undefined（调用方负责报「ARM 加固、PC 不支持」）', () => {
  assert.equal(guardEquivalentOf('csp_WexAiBoBoGuard'), undefined);
  assert.equal(guardEquivalentOf('csp_Douban'), undefined);
  assert.equal(guardEquivalentOf('csp_DemoGuard'), undefined);
  assert.equal(isArmGuardApi('csp_DemoGuard'), true);
  assert.equal(isArmGuardApi('csp_Douban'), false);
});

test('改写只动 api/jar，其余字段保留', () => {
  const site = toStandardGuardSite(
    { key: 'k', name: '豆瓣', type: 3, api: 'csp_NewDouBanGuard', ext: 'x', playerType: -1, searchable: false, quickSearch: false, filterable: false, hide: false },
    'csp_Douban',
  );
  assert.equal(site.api, 'csp_Douban');
  assert.equal(site.jar, TVBOX_STANDARD_JAR);
  assert.equal(site.ext, 'x');
  assert.match(TVBOX_STANDARD_JAR_SHA256, /^0db219/);
});
