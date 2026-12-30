/**
 * `#1033` L131「依赖桥未实现的 `java.*`」的回归锁。
 *
 * 口径（用户 2026-12-12 拍板 A）：**名单从桥导出**（`javaStubMethodNames()`），不手维护。
 * 于是本文件锁三件事：
 *  ① `javaStubMethodNames()` 真的能构造出桥（用手维护名单时，这一条就是防漂移的锁）；
 *  ② L131 在**字段级**报（`ruleContent.content` / `jsLib` / `loginUrl`），且同字段同名只报一次；
 *  ③ 已实现的（含规则桥 `getElements`/`getString`）不误报 —— 误报比漏报更糟。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { lintSource } from '../diag/rule-lint';
import { buildSourceSkeleton } from '../diag/source-skeleton';
import { JAVA_WORKER_METHODS, javaImplementedMethodSet } from '../diag/java-surface';
import { createWorkerSandboxPool } from '../sandbox/worker-pool';
import { JAVA_RULE_BRIDGE_METHODS, javaStubMethodNames } from '../selector/js';

const BASE = { bookSourceUrl: 'https://demo.test', bookSourceName: '演示源' };

test('#1033 javaStubMethodNames 从桥导出：关键方法在、名字唯一、不含臆造方法', () => {
  const names = javaStubMethodNames();
  assert.ok(names.length >= 60, `只拿到 ${names.length} 个方法，桥构造可能失败了`);
  assert.equal(new Set(names).size, names.length, '方法名重复');
  for (const k of ['ajax', 'ajaxAll', 'connect', 'base64Decode', 'timeFormat', 'webView', 'toast']) {
    assert.ok(names.includes(k), `缺 ${k}（桥实现了但名单没有 = 会误报）`);
  }
  assert.ok(!names.includes('openSourceUiTypo'), '不存在的名字不该在名单里');
  // 规则桥的 5 个方法是 `AnalyzeRule.ruleApi()` 挂上去的，不在 base 里
  assert.ok(!names.includes('getElements'));
  assert.deepEqual([...JAVA_RULE_BRIDGE_METHODS].sort(), ['getElement', 'getElements', 'getString', 'getStringList', 'setContent']);
});

test('#1033 L131：未实现的 java.* 在字段级报出来（不是整源一条）', () => {
  const raw = {
    ...BASE,
    ruleContent: { content: '@js: java.someUnknownApi(); java.ajax("https://x")' },
    jsLib: 'function f(){ return java.anotherMissingOne("x"); }',
  };
  const hits = lintSource(raw, 'legado').filter((x) => x.ruleId === 'L131');
  assert.deepEqual(hits.map((h) => `${h.field}|${/java\.(\w+)/.exec(h.message)?.[1]}`).sort(), [
    'jsLib|anotherMissingOne',
    'ruleContent.content|someUnknownApi',
  ]);
  assert.ok(hits.every((h) => h.severity === 'warn'));
  assert.ok(hits.every((h) => /桥里没有实现/.test(h.message)));
});

test('#1033 L131：同一字段里同名出现多次只报一条（不刷屏）', () => {
  const raw = { ...BASE, ruleContent: { content: '@js: java.nope(); java.nope()' } };
  const hits = lintSource(raw, 'legado').filter((x) => x.ruleId === 'L131');
  assert.equal(hits.length, 1);
});

test('#1033 L131：已实现的方法与规则桥不误报', () => {
  const raw = {
    ...BASE,
    ruleContent: {
      content:
        '@js: var a = java.ajax("https://x"); var n = java.timeFormatUTC(Date.now());' +
        'var els = java.getElements(".item"); var s = java.getString("$.data.title"); java.setContent(a);',
    },
    jsLib: 'function g(){ return source.getVariable() + Packages.java.lang.String.valueOf(1); }',
    loginUrl: 'function h(){ java.toast("ok"); return java.base64Decode("eA=="); }',
  };
  assert.deepEqual(lintSource(raw, 'legado').filter((x) => x.ruleId === 'L131'), []);
});

test('#1033 L131：loginUrl 也扫（它不在 LINT_FIELDS 里，但正是 java.* 的主要用法）', () => {
  const raw = { ...BASE, loginUrl: 'function go(){ return java.noSuchLoginApi(); }' };
  const hits = lintSource(raw, 'legado').filter((x) => x.ruleId === 'L131');
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.field, 'loginUrl');
});

test('#1033 L131：`java.lang.String` / `java.util.*` 是包名，不算方法（只认调用）', () => {
  const raw = {
    ...BASE,
    jsLib: 'var s = java.lang.String.valueOf(1); var m = java.util.HashMap; var u = java.net.URL;',
  };
  assert.deepEqual(lintSource(raw, 'legado').filter((x) => x.ruleId === 'L131'), []);
});

test('#1033 L131：`myjava.*` / `javascript.*` 不算（不做子串匹配）', () => {
  const raw = { ...BASE, jsLib: 'var a = myjava.foo(); var b = javascript.foo; /* java. */' };
  assert.deepEqual(lintSource(raw, 'legado').filter((x) => x.ruleId === 'L131'), []);
});

test('#1033 注册表与**真 worker** 的 java 面对拍：worker 有不许漏、表里列的不许不存在', async () => {
  const pool = createWorkerSandboxPool({ size: 1, defaultTimeoutMs: 5000 });
  const keys = String(await pool.eval<string>({ code: 'Object.keys(java).join(",")', bindings: {} }))
    .split(',')
    .filter(Boolean);
  assert.ok(keys.length >= 90, `只拿到 ${keys.length} 个 worker 方法，池子可能没起来`);
  const implemented = javaImplementedMethodSet();
  assert.deepEqual(
    keys.filter((k) => !implemented.has(k)),
    [],
    'worker 实现了但注册表没有 ⇒ L131 会漏报',
  );
  assert.deepEqual(
    JAVA_WORKER_METHODS.filter((k) => !keys.includes(k)),
    [],
    '注册表列的 worker 方法在 worker 里不存在 ⇒ L131 会误报',
  );
});

test('#1033 向导生成的三种骨架都不触发 L131（骨架只用已实现的方法）', () => {
  for (const form of ['video-line', 'video-player', 'article'] as const) {
    const { raw } = buildSourceSkeleton({ form, sourceName: 'x', sourceUrl: 'https://demo.test' });
    const hits = lintSource(raw, 'rss').filter((x) => x.ruleId === 'L131');
    assert.deepEqual(
      hits.map((h) => `${h.field}:${h.message}`),
      [],
      `${form} 用了未实现的方法`,
    );
  }
});
