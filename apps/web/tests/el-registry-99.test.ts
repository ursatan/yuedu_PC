/**
 * 回归锁：**Element Plus 首屏收口**（R99 / 优化项 O3）。
 *
 * 背景：R30 把「整包注册」改成 14 个组件按需（vendor-element 195,428 B），但这些组件全在
 * `main.ts` 里全局注册 ⇒ entry 静态 import 整块 ⇒ `index.html` 的 modulepreload 必然带上它。
 * R99 查出两类浪费：`el-menu`/`el-menu-item` 是死代码（R37 侧栏换原生 `<nav>` 后 0 处使用）、
 * `el-select`/`el-option` 只有异步的直播页用。
 *
 * 本文件锁四件事（都是「改了不会报错、只会白传字节」的那类）：
 *   ① `main.ts` 注册表不再包含 menu / select 家族；
 *   ② 选择器组件在 `LiveView.vue` **本地导入**（含样式），且 `check-el-registry.mjs` 认这条路；
 *   ③ `vite.config.ts` 的分包规则里，select 组**排在**通用 element 规则之前，且**不包含 scrollbar**
 *      （scrollbar 是 shell 的 `el-dropdown` 共享依赖，划进来就会把整块重新拖回首屏 —— 实测踩过）；
 *   ④ 门禁脚本本身能跑通（exit 0）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MAIN_TS = readFileSync(join(ROOT, 'src/main.ts'), 'utf8');
const LIVE = readFileSync(join(ROOT, 'src/views/LiveView.vue'), 'utf8');
const VITE = readFileSync(join(ROOT, 'vite.config.ts'), 'utf8');

test('R99 ① main.ts 注册表不再包含 menu / select 家族（死代码 + 异步页专用）', () => {
  const block = /const\s+EL_COMPONENTS\s*=\s*\[([\s\S]*?)\]/.exec(MAIN_TS);
  assert.ok(block, '找不到 EL_COMPONENTS 注册表');
  const list = block?.[1] ?? '';
  for (const dead of ['ElMenu', 'ElMenuItem', 'ElSelect', 'ElOption']) {
    assert.ok(!new RegExp(`\\b${dead}\\b`).test(list), `${dead} 不该再出现在全局注册表里`);
  }
  // 也不能再留着它们的 import / style 入口（留着就还会被打进首屏）
  for (const gone of ['components/menu/index.mjs', 'components/select/index.mjs', 'components/menu/style/css', 'components/select/style/css', 'components/option/style/css']) {
    assert.ok(!MAIN_TS.includes(gone), `main.ts 里不该还引 ${gone}`);
  }
});

test('R99 ② 直播页本地导入选择器组件 + 样式（跟着异步 chunk 走）', () => {
  assert.ok(LIVE.includes("from 'element-plus/es/components/select/index.mjs'"), 'LiveView 必须从 select 深路径本地导入');
  assert.match(LIVE, /\bElSelect\b/);
  assert.match(LIVE, /\bElOption\b/);
  assert.ok(LIVE.includes("import 'element-plus/es/components/select/style/css'"), '样式也要本地引（全局那两条已删）');
  assert.ok(LIVE.includes("import 'element-plus/es/components/option/style/css'"));
});

test('R99 ③ 分包规则：select 组在通用 element 规则之前，且不含 scrollbar', () => {
  const rules = [...VITE.matchAll(/\[\/node_modules[^\]]*?\/\s*,\s*'([a-z-]+)'\]/g)].map((m) => ({ re: m[0], name: m[1] }));
  const selectRule = rules.find((r) => r.name === 'vendor-element-select');
  const genericRule = rules.find((r) => r.name === 'vendor-element');
  assert.ok(selectRule, '缺少 vendor-element-select 规则');
  assert.ok(genericRule, '缺少 vendor-element 规则');
  assert.ok(
    VITE.indexOf(selectRule.re) < VITE.indexOf(genericRule.re),
    'select 规则必须排在通用 element 规则之前（先命中先归组）',
  );
  assert.ok(selectRule.re.includes('components\\/(select|option)'), `select 规则要精确到 components/(select|option)：${selectRule.re}`);
  assert.ok(!selectRule.re.includes('scrollbar'), 'scrollbar 归 shell 所有，划进 select 组会把整块拖回首屏');
});

test('R99 ④ 注册表门禁本身可跑通（本地导入要被认可，不是靠放开检查）', () => {
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts/check-el-registry.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, `check-el-registry 必须通过：${r.stderr}`);
  assert.match(r.stdout, /通过/);
});
