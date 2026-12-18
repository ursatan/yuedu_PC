/**
 * 导入期路径规范化用例。
 *
 * 真实依据：在线语料 51 个 jar 引用里 **28 个是相对路径**（`./lib/spider.jar`），
 * 相对于配置地址解析。这里锁住「该补的补、不该动的绝对不动」。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { absolutizeSite, looksLikeRelativePath } from './paths';
import type { TvBoxSite } from './model';

const site = (p: Partial<TvBoxSite>): TvBoxSite => ({ type: 3, api: 'csp_X', ...p }) as TvBoxSite;
const BASE = 'https://repo.example.com/tvbox/config/api.json';

test('looksLikeRelativePath：类名与绝对地址不能误判', () => {
  assert.equal(looksLikeRelativePath('./lib/a.js'), true);
  assert.equal(looksLikeRelativePath('../x.json'), true);
  assert.equal(looksLikeRelativePath('lib/a.js'), true);
  assert.equal(looksLikeRelativePath('csp_Demo'), false, '类名不能当路径');
  assert.equal(looksLikeRelativePath('https://x/a.js'), false);
  assert.equal(looksLikeRelativePath('clan://TVBox/a.js'), false);
  assert.equal(looksLikeRelativePath(''), false);
});

test('jar 相对路径按配置地址补全（含跨目录）', () => {
  const out = absolutizeSite(site({ jar: './lib/spider.jar' }), BASE);
  assert.equal(out.jar, 'https://repo.example.com/tvbox/config/lib/spider.jar');

  const up = absolutizeSite(site({ jar: '../jar/x.jar' }), BASE);
  assert.equal(up.jar, 'https://repo.example.com/tvbox/jar/x.jar');
});

test('jar 已是绝对地址 → 原样不动', () => {
  const u = 'https://cdn.example.com/a.jar?v=25';
  assert.equal(absolutizeSite(site({ jar: u }), BASE).jar, u);
});

test('jar 是 clan:// → 不动（本地包语义，交给包根解析）', () => {
  const v = 'clan://TVBox/jar/s.jar';
  assert.equal(absolutizeSite(site({ jar: v }), BASE).jar, v);
});

test('ext 相对路径补全（drpy 规则文件 ./js/x.js）', () => {
  const out = absolutizeSite(site({ api: './lib/drpy.min.js', ext: './js/007影视.js' }), BASE);
  assert.equal(out.api, 'https://repo.example.com/tvbox/config/lib/drpy.min.js');
  // `new URL()` 会把中文百分号编码 —— 这是合法 URL，下游 jar-store 取文件名时会解码
  assert.equal(out.ext, 'https://repo.example.com/tvbox/config/js/007%E5%BD%B1%E8%A7%86.js');
});

test('api 是类名 → 不动（关键：不能把 csp_X 拼成 URL）', () => {
  const out = absolutizeSite(site({ api: 'csp_Demo', jar: './s.jar' }), BASE);
  assert.equal(out.api, 'csp_Demo');
  assert.equal(out.jar, 'https://repo.example.com/tvbox/config/s.jar');
});

test('baseUrl 不是 http(s)（比如粘贴导入）→ 全部原样返回', () => {
  const s = site({ jar: './lib/a.jar', ext: './js/b.js' });
  assert.deepEqual(absolutizeSite(s, ''), s);
  assert.deepEqual(absolutizeSite(s, 'file:///x/y.json'), s);
});

test('不改入参（导入流程还要留原始 raw 调试）', () => {
  const s = site({ jar: './lib/a.jar' });
  const out = absolutizeSite(s, BASE);
  assert.equal(s.jar, './lib/a.jar');
  assert.notEqual(out.jar, s.jar);
});
