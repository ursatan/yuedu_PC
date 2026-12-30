/**
 * R17 P0-1：`设置 › 外观 › 颜色` 行在 1024 / 1100 宽不再崩坏的**样式静态锁**。
 *
 * ## 为什么锁在样式文本上
 * 这条 bug 不报错、不崩、控制台干净 —— 只是「标签被压成逐字竖排、开关压成竖条」，
 * jsdom 里量不到布局（`getBoundingClientRect` 恒 0），截图又进不了仓库。
 * 唯一能跨平台、无浏览器依赖地防回归的，是把「必须存在的布局契约」钉在源码上。
 *
 * ## 锁什么（只锁契约，不锁像素值）
 *  · 必须存在 `@media (max-width: 1100px)` 断点（1024/1100 落在它里面才会堆叠）；
 *  · 该断点下 `.setting-row` 上下堆叠（`flex-direction: column`）；
 *  · `.setting-info` 带 `min-width: 0` + `flex: 1 1 auto`（flex 子项能真收缩的前提）；
 *  · 色板降级成 4 列网格（7 个色块 = 4 + 3 两行）。
 *
 * 刻意**不**断言具体像素（色块宽高 / gap）：那是视觉微调，锁死会让正常调样式变红。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const src = readFileSync(fileURLToPath(new URL('../src/views/SettingsView.vue', import.meta.url)), 'utf8');

/** 取 `@media (max-width: 1100px) { ... }` 的块内文本（按花括号配平，避免只匹配到第一层） */
function mediaBlock(css: string, query: RegExp): string | null {
  const m = query.exec(css);
  if (!m) return null;
  const start = css.indexOf('{', m.index);
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(start + 1, i);
    }
  }
  return null;
}

/** 取某条选择器规则的声明体（只取第一条匹配） */
function ruleBody(css: string, selector: string): string | null {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`${esc}\\s*\\{([^}]*)\\}`).exec(css);
  return m ? m[1]! : null;
}

test('R17 P0-1 必须存在 `@media (max-width: 1100px)` 断点', () => {
  assert.ok(mediaBlock(src, /@media\s*\(max-width:\s*1100px\)/), '缺 ≤1100 断点 ⇒ 1024/1100 落在「既不换列也不堆叠」的空档');
});

test('R17 P0-1 ≤1100 时 `.setting-row` 上下堆叠、`.setting-info` 可收缩', () => {
  const block = mediaBlock(src, /@media\s*\(max-width:\s*1100px\)/);
  assert.ok(block, '应有 ≤1100 断点');
  const row = ruleBody(block!, '.setting-row');
  assert.ok(row, '断点内必须重写 `.setting-row`');
  assert.match(row!, /flex-direction:\s*column/, '窄宽度下说明在上、控件在下');
  assert.match(row!, /align-items:\s*stretch/, '堆叠后控件区铺满，不再被挤成一条');
  const info = ruleBody(block!, '.setting-info');
  assert.ok(info, '断点内必须重写 `.setting-info`');
  assert.match(info!, /min-width:\s*0/, '`min-width: 0` 是 flex 子项能收缩的前提');
});

test('R17 P0-1 基础样式：`.setting-info` 带 min-width:0 / flex:1 1 auto，`.setting-row` 可换行', () => {
  const row = ruleBody(src, '.setting-row');
  assert.ok(row, '应有 `.setting-row` 基础规则');
  assert.match(row!, /flex-wrap:\s*wrap/, '控件多的行必须允许换行');
  const info = ruleBody(src, '.setting-info');
  assert.ok(info, '应有 `.setting-info` 基础规则（不能只写在断点里）');
  assert.match(info!, /min-width:\s*0/);
  assert.match(info!, /flex:\s*1 1 auto/);
});

test('R17 P0-1 色板 ≤1100 降级成 4 列网格（7 色块 = 4+3）', () => {
  const block = mediaBlock(src, /@media\s*\(max-width:\s*1100px\)/);
  assert.ok(block, '应有 ≤1100 断点');
  const row = ruleBody(block!, '.color-row');
  assert.ok(row, '断点内必须重写 `.color-row`');
  assert.match(row!, /display:\s*grid/);
  assert.match(row!, /grid-template-columns:\s*repeat\(4,/, '固定 4 列 ⇒ 7 个色块排成 4+3 两行');
  // 「自动」开关不跟色块挤在第 8 格，而是独占一行
  assert.match(block!, /\.color-row \.btn\s*\{[^}]*grid-column:\s*1 \/ -1/, '「自动」应独占一行（或行首），不能压成竖条');
});
