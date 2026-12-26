/**
 * 回归锁：**两处 `el-dropdown` 换原生菜单**（R106 / R100 评审 §5 的判据）。
 *
 * 为什么要换：R100 实验 B 实测摘掉 `el-dropdown` 家族首屏 raw **−34,604 B（−4.9%）**，
 * `vendor-element` 148,319 → 114,109 B —— 这是"首屏字节上限"这条线最大的一块。
 * 两处用法都不需要浮层能力（2 / 4 个固定项、不跟滚动、不做边界翻转）。
 *
 * 本文件锁五件事（都是"改了不会报错、只会悄悄退回旧依赖或丢交互"的那类）：
 *   ① 模板里 `<el-dropdown>` 用量 **0 处**（注释里讲历史不算用量，故先剥 HTML 注释）；
 *   ② `main.ts` 注册表 6 条、样式 7 条，dropdown 家族与 tooltip 都不在（真退场，不是"注册还在没人用"）；
 *   ③ 切换条：**左键仍循环下一态**（`cycleNavMode`）、右键开 4 态菜单、菜单里能直达任一态；
 *   ④ 键盘与焦点：`Esc` 关闭并把焦点还给触发元素、`ArrowDown/Up` 在项间移动、`Tab` 不困住焦点；
 *   ⑤ 服务菜单两项（重启 / 停止）都在，忙时禁用；`SourceManagerView` 的"新建源"也是原生菜单。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LAYOUT = readFileSync(join(ROOT, 'src/layouts/MainLayout.vue'), 'utf8');
const MAIN_TS = readFileSync(join(ROOT, 'src/main.ts'), 'utf8');
/** 剥 JS 注释：`main.ts` 刻意留着"为什么摘掉 dropdown 家族"的说明，那不算注册/导入 */
const MAIN_CODE = MAIN_TS.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
const SOURCE_MANAGER = readFileSync(join(ROOT, 'src/views/SourceManagerView.vue'), 'utf8');

/** 剥掉 HTML 注释：文件里刻意留着"为什么换掉 el-dropdown"的说明，那不算用量 */
function stripHtmlComments(text: string): string {
  return text.replace(/<!--[\s\S]*?-->/g, '');
}

function vueFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...vueFiles(p));
    else if (e.name.endsWith('.vue')) out.push(p);
  }
  return out;
}

test('R106 ① 模板里 `<el-dropdown>` 用量归零（含 dropdown-menu / dropdown-item）', () => {
  const hits: string[] = [];
  for (const file of vueFiles(join(ROOT, 'src'))) {
    const text = stripHtmlComments(readFileSync(file, 'utf8'));
    for (const m of text.matchAll(/<\s*\/?\s*(el-dropdown(?:-[a-z]+)?)\b/g)) {
      hits.push(`${relative(ROOT, file).split('\\').join('/')} <${m[1]}>`);
    }
  }
  assert.deepEqual(hits, [], `还有 el-dropdown 家族标签：${hits.join(', ')}`);
});

test('R106 ② `main.ts` 注册表 6 条 / 样式 7 条，dropdown 家族与 tooltip 都不在', () => {
  const block = /const\s+EL_COMPONENTS\s*=\s*\[([\s\S]*?)\]/.exec(MAIN_CODE);
  assert.ok(block, '找不到 EL_COMPONENTS 注册表');
  const names = (block?.[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  assert.equal(names.length, 6, `注册表应为 6 条（R100 的"再减 4"= 10 → 6），实际 ${names.length}：${names.join(' / ')}`);
  for (const gone of ['ElDropdown', 'ElDropdownMenu', 'ElDropdownItem', 'ElTooltip']) {
    assert.ok(!names.includes(gone), `${gone} 不该还在注册表里`);
    assert.ok(!new RegExp(`\\b${gone}\\b`).test(MAIN_CODE), `main.ts 里不该还出现 ${gone}（导入/注册/样式三处都要清）`);
  }
  const styles = [...MAIN_CODE.matchAll(/import 'element-plus\/es\/components\/([a-z0-9-]+)\/style\/css';/g)].map((m) => m[1]);
  assert.equal(styles.length, 7, `样式应为 7 条（6 个组件目录 + base），实际 ${styles.join(' / ')}`);
  for (const gone of ['dropdown', 'dropdown-menu', 'dropdown-item', 'tooltip', 'popper']) {
    assert.ok(!styles.includes(gone), `样式里不该还引 ${gone}`);
  }
});

test('R106 ③ 切换条：左键仍「循环下一态」，右键/ArrowDown 开菜单且能直达 4 态任一', () => {
  // 判据原文："三态可用性实证（『左键循环下一态』不能丢）"
  assert.match(LAYOUT, /@click\.stop\.prevent="cycleNavMode"/, '左键循环切换必须保留');
  assert.match(
    LAYOUT,
    /navMode\.value = NAV_MODES\[\(idx \+ 1\) % NAV_MODES\.length\]/,
    '循环语义（下一态 = 数组下一项、末项回到 wide）不许改',
  );
  assert.match(LAYOUT, /@contextmenu\.prevent\.stop="toggleMenu\('nav'\)"/, '右键要能打开选态菜单');
  assert.match(LAYOUT, /@keydown\.down\.prevent="openMenu\('nav'\)"/, '键盘 ArrowDown 也要能开菜单');
  // 菜单里 v-for 四个态 + 一个 onPick 直接把 navMode 设成该值
  assert.match(LAYOUT, /v-for="m in NAV_MODES"[\s\S]{0,600}?@click="pickNavMode\(m\)"/, '菜单必须能直达任一态');
});

test('R106 ④ 键盘与焦点：Esc 关闭并归还焦点、Arrow 在项间移动、Tab 不困住焦点', () => {
  assert.match(LAYOUT, /function closeMenu\(back = false\)[\s\S]{0,220}?trigger\?\.focus\(\)/, 'Esc 关闭后焦点要回到触发元素');
  assert.match(LAYOUT, /if \(e\.key === 'Escape'\)[\s\S]{0,120}?closeMenu\(true\)/, 'Esc 必须 closeMenu(true)');
  assert.match(LAYOUT, /e\.key === 'ArrowDown'/, 'ArrowDown 要在菜单项间移动');
  assert.match(LAYOUT, /e\.key === 'ArrowUp'/, 'ArrowUp 要在菜单项间移动');
  assert.match(LAYOUT, /else if \(e\.key === 'Tab'\) \{[\s\S]{0,160}?closeMenu\(false\)/, 'Tab 只关菜单、不抢焦点');
  // 打开后主动把焦点放进第一项（否则键盘用户开了菜单还在原地）
  assert.match(LAYOUT, /menuKind\.value = kind;\s*\n\s*void nextTick\(\(\) => focusMenuItem\(0\)\)/, 'openMenu 必须把焦点移进菜单');
  // 触发器要报出"有弹出菜单 + 当前开没开"
  assert.match(LAYOUT, /aria-haspopup="menu"/, '触发器要有 aria-haspopup');
  assert.match(LAYOUT, /:aria-expanded="menuKind === 'nav' \? 'true' : 'false'"/, '触发器要有 aria-expanded');
});

test('R106 ⑤ 服务菜单两项都在且忙时禁用；源管理「新建源」也是原生菜单', () => {
  assert.match(LAYOUT, /@click="pickService\('restart'\)"/, '缺少「重启服务」项');
  assert.match(LAYOUT, /@click="pickService\('stop'\)"/, '缺少「停止服务」项');
  assert.match(LAYOUT, /:disabled="restarting \|\| stopping"/, '忙时两项都要禁用（连点是危险动作）');
  // 服务菜单只在有 footer 的三态可达（hidden 态本来就整块不渲染）
  assert.match(LAYOUT, /v-if="navMode !== 'hidden'" class="nav-footer"/, 'hidden 态不该渲染 footer/服务按钮');

  assert.doesNotMatch(stripHtmlComments(SOURCE_MANAGER), /<el-dropdown/, '源管理页的「新建源」也要换掉');
  assert.match(SOURCE_MANAGER, /function startNewSource\(kind: 'legado' \| 'maccms' \| 'rss'\)/, '新建源要有一个明确的分发函数');
  for (const kind of ['legado', 'maccms', 'rss']) {
    assert.ok(SOURCE_MANAGER.includes(`kind: '${kind}'`), `三种引擎入口都要在（缺 ${kind}）`);
  }
  assert.match(SOURCE_MANAGER, /v-for="it in NEW_ITEMS"[\s\S]{0,300}?@click="startNewSource\(it\.kind\)"/, '菜单项要真的触发跳转');
});
