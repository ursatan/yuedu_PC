/**
 * 回归锁：**图标态导航的可访问名**（R100）+ 「`el-tooltip` 保留」这条决定的取证。
 *
 * 背景：R99 的收尾把「`el-tooltip` 退场（预估再省 20–40 kB）」排成 R100。实测把这个预估推翻了 ——
 * `el-dropdown` 自己就 `import { ElTooltip } from "../../tooltip/index.mjs"`，所以 tooltip 组件
 * 无论用不用都在包里；把注册表那一条、样式 import 与模板用法一起去掉，首屏只掉 **71 B**
 * （700,712 → 700,641；gzip −27 B）。结论是**不退场**（详见 `docs/ref/R100-tooltip-retire-review.md`）。
 *
 * 但同一处顺带查出真缺陷：图标态下 `nav-label` 被 `v-if` 摘掉、SVG 自己 `aria-hidden="true"`
 * ⇒ `<a>` 的可访问名是空的（读屏只会念「链接」）。本文件锁三件事：
 *   ① 图标态必须挂 `aria-label`，且**只在图标态**挂（wide/narrow 有可见文字，重复标注会撞 WCAG 2.5.3「可见标签须包含在名字里」）；
 *   ② `el-tooltip` 仍是唯一实现（全仓只有这一处用，别扩散 —— 扩散了才值得真做自绘浮层）；
 *   ③ tooltip 的注册与样式仍在 `main.ts`（删了就等于悄悄退场，观感回退而字节几乎不省）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LAYOUT = readFileSync(join(ROOT, 'src/layouts/MainLayout.vue'), 'utf8');
const MAIN_TS = readFileSync(join(ROOT, 'src/main.ts'), 'utf8');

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
  // 可见文字那条通路仍在（图标态之外靠它，不靠 tooltip）
  assert.match(LAYOUT, /v-if="navMode !== 'icon'"[\s\S]{0,200}nav-label/);
});

test('R100 ② `el-tooltip` 退场已否决：仍在使用，且全仓只有这一处', () => {
  assert.match(LAYOUT, /<el-tooltip[\s\S]*?:disabled="navMode !== 'icon'"/, '图标态悬浮名仍是 el-tooltip 提供的');
  assert.deepEqual(filesContaining('<el-tooltip'), ['src/layouts/MainLayout.vue'], '别处又冒出 <el-tooltip> 时，才值得为它做自绘浮层');
});

test('R100 ③ tooltip 的注册与样式仍留在 `main.ts`（退场结论是不退）', () => {
  assert.match(MAIN_TS, /import \{ ElTooltip \} from 'element-plus\/es\/components\/tooltip\/index\.mjs'/, '缺少 ElTooltip 深路径导入');
  assert.match(MAIN_TS, /\bElTooltip\b/, 'EL_COMPONENTS 里要有它，否则图标态没有悬浮提示');
  assert.ok(
    MAIN_TS.includes("import 'element-plus/es/components/tooltip/style/css'"),
    '样式也要留着 —— 它带出 popper，而 popper 本来就在包里（dropdown 依赖）',
  );
});
