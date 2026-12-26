/**
 * R109（用户 2026-12-26 报的一批交互缺陷）的静态锁。
 *
 * 四个来源跳工坊的入口 + 阅读键盘，本文件只锁「改了不会报错、只会悄悄回退」的那几行：
 *  ① `ReaderOverlay` / `PlayerOverlay` 的源名称跳转必须**先 await router.push、再关浮层** ——
 *     反过来会让浮层历史层（`overlay-history.ts`）去 `history.back()`（异步），把刚打开的工坊弹掉
 *     （用户原话：「有跳转动作，但是跳转失败，只在规则工坊闪了一下，又回到书架」）；
 *  ② 发现页右栏标题（源名称）必须是**按钮**且跳 `/workshop?id=`；
 *  ③ 阅读键盘：`↑/↓` 小步滚动、`空格` 等同 `PageDown`（不再翻章）、`Home/End` 页首页尾；
 *  ④ 漫画全屏看图器：`↑/↓`、`空格/PageDown`、`Home/End` 都有归属（不能按了没反应）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

const READER = read('src/components/ReaderOverlay.vue');
const PLAYER = read('src/components/PlayerOverlay.vue');
const DISCOVER = read('src/views/DiscoverView.vue');
const KEYS = read('src/composables/useReaderKeyboard.ts');

/** 断言 `a` 在源码里出现在 `b` 之前 */
function before(src: string, a: string, b: string, msg: string): void {
  const ia = src.indexOf(a);
  const ib = src.indexOf(b);
  assert.ok(ia >= 0, `找不到「${a}」`);
  assert.ok(ib >= 0, `找不到「${b}」`);
  assert.ok(ia < ib, msg);
}

test('R109 ① 源名称跳工坊：先 await router.push、再关浮层（阅读器 / 播放器）', () => {
  before(
    READER,
    'await router.push({ name: \'workshop\', query: { id } });',
    'r.close();',
    '阅读器的跳转必须排在 r.close() 之前（否则浮层历史层 back() 会把工坊弹掉）',
  );
  before(
    PLAYER,
    'await router.push({ name: \'workshop\', query: { id } });',
    'p.close();',
    '播放器的跳转必须排在 p.close() 之前',
  );
  // 两个函数都要真 await（不是 void push + 立刻 close）
  assert.match(READER, /async function openSourceWorkshop\(\): Promise<void>/);
  assert.match(PLAYER, /async function openSourceWorkshop\(\): Promise<void>/);
});

test('R112 播放页跳工坊：导航成功后**两层都关**（播放器 + 影视详情），不再停在详情页', () => {
  before(PLAYER, 'await router.push({ name: \'workshop\', query: { id } });', 'p.close();', '仍是先导航再关层（R109 口径）');
  before(PLAYER, 'p.close();', 'vd.closeDetail();', '详情层必须在播放器之后一起关掉，否则人停在详情页（R112 用户实测）');
  assert.match(PLAYER, /import \{ useVodStore \} from '\.\.\/stores\/vod'/, '要真的拿到影视详情 store');
  assert.match(PLAYER, /const vd = useVodStore\(\)/, '要真的实例化（否则 closeDetail 无处可调）');
});

test('R109 ② 发现页右栏标题 = 规则工坊入口（按钮，不是纯文本）', () => {
  assert.match(DISCOVER, /class="rh-src"/, '右栏标题要渲染成按钮（`.rh-src`）');
  assert.match(DISCOVER, /@click="openCurSourceWorkshop\(\)"/, '标题按钮必须接上跳转');
  assert.match(
    DISCOVER,
    /function openCurSourceWorkshop\(\): void \{[\s\S]{0,200}?router\.push\(\{ name: 'workshop', query: \{ id \} \}\)/,
    '跳转目标必须是 `/workshop?id=<该源>`',
  );
});

test('R109 ③ 阅读键盘：↑/↓ 滚动、空格等同 PageDown、Home/End 页首页尾', () => {
  assert.match(KEYS, /case 'ArrowUp':[\s\S]{0,120}?scrollByStep\(-1\)/, '↑ 必须小步上滚（旧实现没有这个分支）');
  assert.match(KEYS, /case 'ArrowDown':[\s\S]{0,120}?scrollByStep\(1\)/, '↓ 必须小步下滚');
  assert.match(KEYS, /case 'Home':[\s\S]{0,120}?scrollToEdge\(-1\)/, 'Home 必须滚到页首');
  assert.match(KEYS, /case 'End':[\s\S]{0,120}?scrollToEdge\(1\)/, 'End 必须滚到页尾');
  assert.match(
    KEYS,
    /case ' ':[\s\S]{0,160}?if \(!scrollByScreen\(1\) && r\.chapterIdx < lastIdx\) r\.chOffset\(1\)/,
    '空格必须与 PageDown 同义（先整屏下滚、到底才翻章）',
  );
  // 旧实现把 `' '` 和 `'ArrowRight'` 合并成「下一章」—— 这是用户反馈的根因，不许回来
  assert.doesNotMatch(KEYS, /case 'ArrowRight':\s*\n\s*case ' ':/, '空格不许再和 → 合并成「下一章」');
  // 分页模式里空格仍是「下一页」（#224 口径不变）
  assert.match(KEYS, /case 'ArrowDown':\s*\n\s*case 'PageDown':\s*\n\s*case ' ':[\s\S]{0,120}?turnPage\(1\)/);
});

test('R109 ④ 漫画全屏看图器：↑/↓、空格/PageDown、Home/End 都有归属', () => {
  assert.match(READER, /function onComicViewerKey\(e: KeyboardEvent\): void/);
  assert.match(READER, /if \(e\.key === 'Home' \|\| e\.key === 'End'\)/, 'Home/End 要能跳首图/末图');
  assert.match(READER, /e\.key === 'PageUp' \|\| e\.key === 'PageDown' \|\| e\.key === ' '/, '空格/PageDown 要能切图');
  assert.match(READER, /e\.key === 'ArrowUp' \|\| e\.key === 'ArrowDown'/, '↑/↓ 要能切图（不能按了没反应）');
});
