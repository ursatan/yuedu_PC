/**
 * `#1022` 写源向导（P2-1）的回归锁：选择器稳定性打分 + 列表交集。
 *
 * 为什么锁在纯函数层：这两条判据会直接生成**进源库的 CSS 选择器**。选歪了的代价是
 * 「站点发版 → 全站 0 条 → 用户以为源坏了」，而这类问题静态看不出来。打分口径一旦被
 * 悄悄改动（比如把动态类误判成稳定），必须有一条测试立刻红。
 *
 * 用例里的类名都是真实站点的典型形态：`vod-list`/`vod-item`（语义）、`flex-1`/`items-center`
 * （原子化工具类）、`css-1a2b3c`/`sc-bdVaJa`/`post-9f8a7b6c`（构建哈希）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildSelectorFromTokens,
  cssEscape,
  gradeSelector,
  intersectClassTokens,
  isDynamicClass,
  isUtilityClass,
  pickListItemSelector,
  scoreSelector,
  stableClassTokens,
} from '../src/utils/selector-pick';

test('#1022 isDynamicClass：构建哈希/纯数字算动态，普通英文类名不算', () => {
  assert.equal(isDynamicClass('css-1a2b3c'), true);
  assert.equal(isDynamicClass('sc-bdVaJa'), true);
  assert.equal(isDynamicClass('emotion-3'), true);
  assert.equal(isDynamicClass('makeStyles-root-12'), true);
  assert.equal(isDynamicClass('MuiButton-root'), true);
  assert.equal(isDynamicClass('1234'), true);
  assert.equal(isDynamicClass('post-9f8a7b6c'), true, '哈希后缀');
  assert.equal(isDynamicClass('vod-item'), false);
  assert.equal(isDynamicClass('title'), false);
  assert.equal(isDynamicClass('article'), false, '含 a-f 但不足 8 位，不能误判');
  assert.equal(isDynamicClass(''), false);
});

test('#1022 isUtilityClass：Tailwind 前缀算工具类；语义类不受影响', () => {
  assert.equal(isUtilityClass('flex'), true);
  assert.equal(isUtilityClass('flex-1'), true);
  assert.equal(isUtilityClass('items-center'), true);
  assert.equal(isUtilityClass('w-full'), true);
  assert.equal(isUtilityClass('text-sm'), true);
  assert.equal(isUtilityClass('overflow-hidden'), true);
  assert.equal(isUtilityClass('vod-item'), false);
  assert.equal(isUtilityClass('title'), false);
  assert.equal(isUtilityClass('player'), false, '`p` 前缀不能靠 startsWith 误伤');
});

test('#1022 stableClassTokens：丢动态类、语义类在前、去重', () => {
  assert.deepEqual(stableClassTokens('flex vod-item css-1a2b3c vod-item items-center'), ['vod-item', 'flex', 'items-center']);
  assert.deepEqual(stableClassTokens(['css-x1', 'post-title']), ['post-title']);
  assert.deepEqual(stableClassTokens(null), []);
});

test('#1022 cssEscape / buildSelectorFromTokens：带特殊字符的类名要转义，最多取 2 个类', () => {
  assert.equal(cssEscape('hover:bg-x'), 'hover\\:bg-x');
  assert.equal(
    buildSelectorFromTokens({ tag: 'LI', classes: 'vod-item flex items-center css-1' }),
    'li.vod-item.flex',
    '工具类排在语义类之后，被 slice(2) 截掉；动态类先被丢弃',
  );
  assert.equal(
    buildSelectorFromTokens({ tag: 'a', classes: 'post-title', parentSelector: 'div.module-items' }),
    'div.module-items > a.post-title',
  );
});

test('#1022 intersectClassTokens：取交集且**优先丢掉工具类**', () => {
  assert.deepEqual(intersectClassTokens('vod-item flex', 'vod-item flex items-center'), ['vod-item']);
  assert.deepEqual(intersectClassTokens('a-item css-1', 'a-item css-2'), ['a-item']);
  // 只有工具类公共时保留（否则给不出任何信息），但打分会被扣
  assert.deepEqual(intersectClassTokens('flex text-sm', 'flex w-full'), ['flex']);
  assert.deepEqual(intersectClassTokens('x-item', 'y-item'), []);
});

test('#1022 pickListItemSelector：同类标签取公共类；有父级拼 `父 > 子`', () => {
  assert.equal(
    pickListItemSelector(
      { tag: 'li', classes: 'vod-item flex' },
      { tag: 'LI', classes: 'vod-item items-center' },
    ),
    'li.vod-item',
  );
  assert.equal(
    pickListItemSelector(
      { tag: 'li', classes: 'vod-item', parentSelector: 'ul.vod-list' },
      { tag: 'li', classes: 'vod-item' },
    ),
    'ul.vod-list > li.vod-item',
  );
  assert.equal(pickListItemSelector({ tag: 'li', classes: 'a-item' }, { tag: 'li', classes: 'b-item' }), null, '无公共类又无父级 ⇒ 不给纯标签');
  assert.equal(
    pickListItemSelector({ tag: 'li', classes: 'a-item', parentSelector: 'ul.list' }, { tag: 'li', classes: 'b-item' }),
    'ul.list > li',
    '有父级容器时退回「父 > 标签」，比裸 `li` 窄',
  );
  assert.equal(pickListItemSelector({ tag: 'li', classes: 'x' }, { tag: 'div', classes: 'x' }), null, '标签不同 ⇒ 不是同类列表项');
});

test('#1022 scoreSelector：语义类 > 纯标签 > 动态类；层级越深越扣分', () => {
  const stable = scoreSelector('#main > ul.vod-list > li.vod-item');
  const ok = scoreSelector('ul.vod-list > li.vod-item');
  const utilityOnly = scoreSelector('li.flex-1');
  const tagOnly = scoreSelector('li');
  const dynamic = scoreSelector('li.css-1a2b3c');

  assert.ok(stable > ok, `带 id 的锚定选择器应更高分：${stable} vs ${ok}`);
  assert.ok(ok > utilityOnly, `${ok} vs ${utilityOnly}`);
  assert.ok(utilityOnly > tagOnly, `${utilityOnly} vs ${tagOnly}`);
  assert.ok(tagOnly > dynamic, `${tagOnly} vs ${dynamic}`);

  assert.equal(scoreSelector('#main > ul.vod-list > li.vod-item'), 78);
  assert.equal(scoreSelector('ul.vod-list > li.vod-item'), 71);
  assert.equal(scoreSelector('li.css-1a2b3c'), 20);
  assert.equal(scoreSelector(''), 0);

  assert.equal(gradeSelector(78), 'stable');
  assert.equal(gradeSelector(71), 'ok');
  assert.equal(gradeSelector(20), 'fragile');
});
