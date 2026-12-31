/**
 * 回归锁：**图标态导航的可访问名**（R100）+ 悬浮名实现的两次转向（R100 保留 → R106 换纯 CSS）。
 *
 * 背景一（R100）：`el-dropdown` 自己 import 了 `ElTooltip`，所以 tooltip 组件"无论用不用都在包里"；
 * 当时把注册表、样式 import 与模板用法一起去掉，首屏只掉 **71 B** ⇒ 结论「不退场」。
 * 同一处顺带查出真缺陷：图标态下 `nav-label` 被 `v-if` 摘掉、SVG 自己 `aria-hidden="true"`
 * ⇒ `<a>` 的可访问名是空的（读屏只会念"链接"）。修法是只在图标态挂 `aria-label`。
 *
 * 背景二（R106）：`el-dropdown` 家族退场（−34,604 B）之后，tooltip 变成 popper +
 * `@floating-ui/dom` + scrollbar 的**唯一**使用者 —— 代价从 71 B 变成整条链，于是同时退场，
 * 图标态悬浮名改成纯 CSS 气泡（`data-label` + `::after`）。本文件锁三件事：
 *   ① 图标态必须挂 `aria-label`，且**只在图标态**挂（wide/narrow 有可见文字，重复标注会撞 WCAG 2.5.3）；
 *   ② 悬浮名由 CSS 提供：模板里**没有** `<el-tooltip>`，只有 `data-label`，且样式里有 `content: attr(data-label)`；
 *   ③ `main.ts` 里 tooltip 的注册与样式都不再存在（退场就是真退场，不能靠"注册还在但没人用"混过去）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LAYOUT = readFileSync(join(ROOT, 'src/layouts/MainLayout.vue'), 'utf8');
const MAIN_TS = readFileSync(join(ROOT, 'src/main.ts'), 'utf8');
/** 剥 JS 注释：`main.ts` 里刻意留着"R106 为什么把 tooltip 也摘了"的说明，那不算注册 */
function stripJsComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
}
const MAIN_CODE = stripJsComments(MAIN_TS);

/** 递归收集 `src/` 下的 `.vue` / `.ts`（不含 `.d.ts`），返回「含给定片段的相对路径」 */
function filesContaining(fragment: string): string[] {
  const hits: string[] = [];
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        walk(p);
        continue;
      }
      if (!/\.(vue|ts)$/.test(e.name) || e.name.endsWith('.d.ts')) continue;
      if (readFileSync(p, 'utf8').includes(fragment)) hits.push(relative(ROOT, p).split('\\').join('/'));
    }
  };
  walk(join(ROOT, 'src'));
  return hits;
}

test('R100 ① 图标态导航项有可访问名，且只在图标态绑定', () => {
  assert.match(
    LAYOUT,
    /:aria-label="navMode === 'icon' \? item\.label : undefined"/,
    '图标态的文字被 v-if 摘掉、SVG 又是 aria-hidden ⇒ 不挂 aria-label 就是一个无名链接',
  );
  // 对偶：不许无条件写死 label —— wide/narrow 态可见文字与 aria-label 不一致会触发 WCAG 2.5.3
  assert.doesNotMatch(LAYOUT, /class="menu-item"\s+aria-label="/, '菜单项不该写死 aria-label');
  // 可见文字那条通路仍在（图标态之外靠它，不靠悬浮气泡）
  assert.match(LAYOUT, /v-if="navMode !== 'icon'"[\s\S]{0,200}nav-label/);
});

test('R106 ② 悬浮名改纯 CSS：模板无 `<el-tooltip>`，图标态只多一个 `data-label`', () => {
  assert.deepEqual(filesContaining('<el-tooltip'), [], 'el-tooltip 已随 dropdown 家族退场（R106）');
  assert.match(
    LAYOUT,
    /:data-label="navMode === 'icon' \? item\.label : undefined"/,
    '图标态的悬浮名必须仍然存在，只是改成 data-label（否则回到 R100 之前"只有图标没有名字"）',
  );
  // 样式侧：气泡内容取自 data-label，且只在仅图标态生效
  assert.match(LAYOUT, /\.nav-menu\.nav-icon \.menu-item\[data-label\]:hover::after/, '缺少图标态气泡样式');
  assert.match(LAYOUT, /content:\s*attr\(data-label\)/, '气泡文字必须来自 data-label（否则要再写一遍标签，早晚不一致）');
  assert.doesNotMatch(LAYOUT, /aria-hidden="false"/, '别用 aria-hidden 反转掩盖图标本身是装饰的事实');
});

test('R106 ③ `main.ts` 里 tooltip 的注册与样式都不再存在', () => {
  assert.doesNotMatch(MAIN_CODE, /ElTooltip/, 'ElTooltip 不该再出现在导入/注册表里');
  assert.ok(
    !MAIN_CODE.includes("import 'element-plus/es/components/tooltip/style/css'"),
    'tooltip 样式 import 必须一起删 —— 留着它 popper/floating-ui 还会进首屏（那正是 R106 要省的）',
  );
});
