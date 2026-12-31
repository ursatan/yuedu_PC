/**
 * `#1031` 写源向导骨架的**引擎侧**回归锁：骨架不仅要过 lint，还要能被 RSS 引擎装载。
 *
 * 为什么单列一条：lint 只判字段归属/规则写法，判不了「编译后这些键还在不在」——
 * 比如 `loginUi` 写成对象（不是 JSON 字符串）lint 只 warn，编译后引擎拿到的是 `[object Object]`；
 * `sortUrl` 的 `@js:` 段被 trim 掉也只剩空串。生成器改了字段名这类问题，这里会立刻红。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildSourceSkeleton } from '@yuedu/core';
import { compileRssSource, type RssSourceRaw } from './model/rss-source';

function ruleOf(form: 'video-line' | 'video-player' | 'article') {
  const { raw } = buildSourceSkeleton({
    form,
    sourceName: '骨架演示源',
    sourceUrl: 'https://demo-site.test',
    lines: ['https://line-a.test', 'https://line-b.test'],
    siteKey: '演示站',
  });
  return compileRssSource(raw as unknown as RssSourceRaw);
}

test('#1031 骨架编译后 type 与正文输出契约一致（直链型 2 / 播放器与文章 0）', () => {
  assert.equal(ruleOf('video-line').type, 2);
  assert.equal(ruleOf('video-player').type, 0);
  assert.equal(ruleOf('article').type, 0);
});

test('#1031 骨架编译后线路池三件套都在（loginUi / loginUrl / jsLib）', () => {
  const rule = ruleOf('video-line');
  assert.ok(rule.loginUrl && /LINE_pickFastest/.test(rule.loginUrl));
  // loginUi 必须是能 JSON.parse 的字符串（对象形态上游会当空处理）
  assert.ok(rule.loginUi);
  const ui = JSON.parse(String(rule.loginUi)) as Array<{ action?: string }>;
  assert.ok(ui.some((r) => r.action === 'LINE_fetch()'));
  assert.ok(rule.raw['jsLib'] && /LINE_base/.test(String(rule.raw['jsLib'])));
  // sortUrl 是 @js: 动态分类表（不是空串，也不是一条写死地址）
  assert.match(String(rule.sortUrl), /^@js:/);
});

test('#1031 骨架编译后列表/正文规则都不为空（占位选择器也是可求值的）', () => {
  for (const form of ['video-line', 'video-player', 'article'] as const) {
    const rule = ruleOf(form);
    assert.ok(String(rule.ruleArticles ?? '').trim(), `${form} 缺 ruleArticles`);
    assert.ok(String(rule.ruleContent ?? '').trim(), `${form} 缺 ruleContent`);
    assert.ok(String(rule.ruleTitle ?? '').trim(), `${form} 缺 ruleTitle`);
    assert.ok(String(rule.ruleLink ?? '').trim(), `${form} 缺 ruleLink`);
  }
});

test('#1031 骨架编译后 header 是 JSON 对象字符串（引擎按 JSON.parse 读）', () => {
  const rule = ruleOf('video-line');
  const h = JSON.parse(String(rule.header)) as Record<string, string>;
  assert.match(String(h['User-Agent']), /Mozilla|UA/);
});
