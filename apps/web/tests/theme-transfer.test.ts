/**
 * `#206` 主题导入 / 导出的**校验层**单测。
 *
 * ## 为什么这层值得测（而不是测 UI 点击）
 * `theme-transfer.ts` 是**外部输入**的入口：文件可以来自别的机器、被手改、是旧版本残留。
 * 判据按上游 `ThemeConfig`（`F:\legado\...\help\config\ThemeConfig.kt`）设计：
 * · `validateConfig`（`:207-217`）—— ★ **只校验 4 个颜色能否解析**，不合格**整条丢弃**（不修）；
 * · `addConfigs`（`:189-205`）—— 批量导入，按 `themeName` **替换**旧的、没有则追加。
 *
 * ★ 每组断言都成对写「该通过的通过」+「该失败的失败」——
 *   只测 happy path 的话，`normalizeImportedTheme` 直接 `return null` 全拒也能过。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseThemeBundle, serializeThemeBundle, normalizeImportedTheme,
  inspectThemeBundle, mergeThemeList, probeWallpapers,
  THEME_BUNDLE_KIND, themeBundleFileName, MAX_IMPORT_THEMES,
} from '../src/utils/theme-transfer';
import type { UiThemeConfig } from '../src/contract';

const GOOD = {
  themeName: '典雅蓝',
  isNightTheme: false,
  primaryColor: '#795548',
  accentColor: '#E53935',
  backgroundColor: '#F5F5F5',
  bottomBackground: '#EEEEEE',
  transparentNavBar: false,
  backgroundImgPath: null,
  backgroundImgBlur: 0,
} as unknown as UiThemeConfig;

/** 一条只把某个颜色改成脏值的（其余照 GOOD） */
function withColor(key: string, value: unknown): Record<string, unknown> {
  return { ...GOOD, [key]: value };
}

/** 一条主题名合法但**某个颜色是脏值**的条目（用来测批量导入里的「坏条目」） */
function badColorTheme(themeName: string): Record<string, unknown> {
  return { ...GOOD, themeName, accentColor: '坏色' };
}

test('#206 合法主题通过校验（happy path）', () => {
  const n = normalizeImportedTheme(GOOD);
  assert.ok(n, '合法主题应通过');
  assert.equal(n!.themeName, '典雅蓝');
  assert.equal(n!.primaryColor, '#795548');
  assert.equal(n!.backgroundImgPath, null);
});

test('#206 上游 validateConfig：4 个颜色任一不合法即整条丢弃（不"尽力修复"）', () => {
  // ★ 上游只校验这 4 个（ThemeConfig.kt:210-213）。逐个破坏 ⇒ 4 条都该被拒。
  for (const key of ['primaryColor', 'accentColor', 'backgroundColor', 'bottomBackground']) {
    assert.equal(normalizeImportedTheme(withColor(key, '不是颜色')), null, `${key} 脏 ⇒ 应丢弃`);
    assert.equal(normalizeImportedTheme(withColor(key, '')), null, `${key} 空串 ⇒ 应丢弃`);
    assert.equal(normalizeImportedTheme(withColor(key, 123)), null, `${key} 非字符串 ⇒ 应丢弃`);
  }
  // ★ 反向：颜色合法但**不在那 4 个里**的字段坏了，不该影响（上游就不看它）
  assert.ok(normalizeImportedTheme(withColor('backgroundImgBlur', 'NaN')), 'blur 坏了不该导致丢弃（会被回落默认值）');
});

test('#206 颜色格式覆盖：#rgb / #rrggbb / rgba() / 具名（与上游 toColorInt 的宽松度对齐）', () => {
  for (const c of ['#abc', '#AABBCC', '#aabbccdd', 'rgb(1, 2, 3)', 'rgba(1,2,3,0.5)', 'black', 'Transparent']) {
    assert.ok(normalizeImportedTheme(withColor('primaryColor', c)), `应接受 ${c}`);
  }
  for (const c of ['#12345', 'rgb(', 'notacolor', '#']) {
    assert.equal(normalizeImportedTheme(withColor('primaryColor', c)), null, `应拒绝 ${c}`);
  }
});

test('#206 缺 themeName / 非对象 一律丢弃（否则 applyUiTheme 定位不到，等于没有）', () => {
  assert.equal(normalizeImportedTheme(withColor('themeName', '')), null);
  assert.equal(normalizeImportedTheme(withColor('themeName', '   ')), null);
  assert.equal(normalizeImportedTheme(withColor('themeName', 42)), null);
  assert.equal(normalizeImportedTheme(null), null);
  assert.equal(normalizeImportedTheme([GOOD]), null, '数组不是对象');
  assert.equal(normalizeImportedTheme('x'), null);
});

test('#206 themeName 被截到长度上限（会出现在下拉里，太长排版坏）', () => {
  const n = normalizeImportedTheme(withColor('themeName', 'x'.repeat(200)));
  assert.equal(n!.themeName.length, 40);
});

test('#206 序列化 → 解析 往返一致（导出再导入必须能还原）', () => {
  const text = serializeThemeBundle([GOOD], new Date('2026-10-03T00:00:00Z'));
  const j = JSON.parse(text) as Record<string, unknown>;
  assert.equal(j['kind'], THEME_BUNDLE_KIND);
  assert.equal(j['v'], 1);
  assert.ok(Array.isArray(j['themes']));
  const back = normalizeImportedTheme((j['themes'] as unknown[])[0]);
  assert.ok(back);
  assert.equal(back!.themeName, GOOD.themeName);
  assert.equal(back!.backgroundColor, GOOD.backgroundColor);
});

test('#206 导出 0 套也合法（"一个主题都没有"是合法状态，不该拦）', () => {
  const { bundle } = parseThemeBundle(serializeThemeBundle([]));
  assert.ok(bundle);
  assert.deepEqual(bundle!.themes, []);
});

test('#206 顶层 kind 不对时明确报错，且能认出"这是备份文件不是主题包"', () => {
  // ★ 本仓已有 yuedu-userdata-*.json 备份，顶层也是对象 ⇒ 必须能区分，
  //   否则用户会看到"导入成功但什么也没变"（最难查的静默失败）。
  const backup = JSON.stringify({ kind: 'yuedu-userdata', books: [], prefs: {} });
  const r1 = parseThemeBundle(backup);
  assert.equal(r1.bundle, undefined);
  assert.match(r1.result.error!, /备份/);
  const r2 = parseThemeBundle(JSON.stringify({ books: [], prefs: {} }));
  assert.match(r2.result.error!, /备份/);
  // ★ 实测 `getSnapshot()` 的返回**没有** kind 字段（user-data.ts:427）⇒ 这条判据不能漏，
  //   第一版只判了「无 kind 且有 books」，漏掉「带 kind 但值是别的」这一半。
  const r2b = parseThemeBundle(JSON.stringify({ bookGroups: [], readRecords: [], bookmarks: [] }));
  assert.match(r2b.result.error!, /备份/, '无 kind 但有备份特征键也要认出是备份');
  const r3 = parseThemeBundle(JSON.stringify({ kind: 'wrong', themes: [] }));
  assert.match(r3.result.error!, /备份/, '带 kind 但值不对时也要说清是备份类文件');
});

test('#206 坏 JSON / 顶层不是对象 / themes 不是数组 都给出可读原因', () => {
  assert.match(parseThemeBundle('{ 坏 json').result.error!, /JSON/);
  assert.match(parseThemeBundle('[]').result.error!, /顶层/);
  assert.match(parseThemeBundle('null').result.error!, /顶层/);
  assert.match(parseThemeBundle(JSON.stringify({ kind: THEME_BUNDLE_KIND, themes: {} })).result.error!, /数组/);
});

test('#206 批量导入：逐条校验，好坏混在一起时只进好的、并逐条报告坏的', () => {
  const text = JSON.stringify({
    kind: THEME_BUNDLE_KIND,
    v: 1,
    themes: [GOOD, badColorTheme('色坏了'), { ...GOOD, themeName: '第二套' }],
  });
  const { valid, rejected } = inspectThemeBundle(text);
  assert.equal(valid.length, 2, '两条合法');
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0]!.index, 1, '报出的下标要对得上原数组');
  assert.match(rejected[0]!.reason, /颜色不合法/, '要说清是哪个字段');
});

test('#206 超过条数上限时截断并留痕（不静默丢）', () => {
  const many = Array.from({ length: MAX_IMPORT_THEMES + 5 }, (_, i) => ({ ...GOOD, themeName: `T${i}` }));
  const { valid, rejected } = inspectThemeBundle(JSON.stringify({ kind: THEME_BUNDLE_KIND, v: 1, themes: many }));
  assert.equal(valid.length, MAX_IMPORT_THEMES);
  assert.ok(rejected.some((r) => /上限/.test(r.reason)));
});

test('#206 并入：同名替换、不同名追加（照抄上游 addConfigs ThemeConfig.kt:189-205）', () => {
  const cur = [GOOD, { ...GOOD, themeName: '黑白' } as UiThemeConfig];
  const inc = [
    { ...GOOD, themeName: '典雅蓝', accentColor: '#0000FF' } as UiThemeConfig, // 同名 ⇒ 替换
    { ...GOOD, themeName: '新的一套' } as UiThemeConfig,                          // 异名 ⇒ 追加
  ];
  const r = mergeThemeList(cur, inc, () => true);
  assert.deepEqual(r.replaced, ['典雅蓝']);
  assert.deepEqual(r.added, ['新的一套']);
  assert.equal(r.list.length, 3);
  // ★ 替换的确实换了内容（只测"长度没变"的话，无脑 push 也能过）
  assert.equal(r.list.find((x) => x.themeName === '典雅蓝')!.accentColor, '#0000FF');
  assert.equal(r.list.find((x) => x.themeName === '黑白')!.accentColor, GOOD.accentColor, '未涉及的条目不该被动');
});

test('#206 keepExisting 模式：已存在则跳过（保守导入）', () => {
  const cur = [GOOD];
  const r = mergeThemeList(cur, [{ ...GOOD, accentColor: '#111111' } as UiThemeConfig], () => true, 'keepExisting');
  assert.equal(r.list.length, 1);
  assert.equal(r.list[0]!.accentColor, GOOD.accentColor, '不该被覆盖');
  assert.deepEqual(r.added, []);
});

test('#206 壁纸：data:image 与 http(s) 保留；本机绝对路径不存在时清掉并报告', () => {
  const themes = [
    { ...GOOD, themeName: 'A', backgroundImgPath: 'data:image/png;base64,AAA' } as UiThemeConfig,
    { ...GOOD, themeName: 'B', backgroundImgPath: 'https://x/y.jpg' } as UiThemeConfig,
    { ...GOOD, themeName: 'C', backgroundImgPath: 'C:\\Users\\me\\wall.jpg' } as UiThemeConfig,
    { ...GOOD, themeName: 'D', backgroundImgPath: null } as UiThemeConfig,
  ];
  // 模拟"C 的文件在这台机上不存在"
  const p = probeWallpapers(themes, () => false);
  assert.ok(p.drop.has('C'), '不存在的本机路径应被清');
  assert.deepEqual(p.keep.sort(), ['A', 'B', 'D']);

  const m = mergeThemeList([], themes, () => false);
  assert.deepEqual(m.wallpaperDropped, ['C'], '要如实报告哪套的壁纸被清了');
  assert.equal(m.list.find((x) => x.themeName === 'C')!.backgroundImgPath, null);

  // ★ 防空转：exists 返回 true 时**不能**清（否则「同机备份再用」会丢壁纸，而断言只测存在的那侧）
  const p2 = probeWallpapers(themes, () => true);
  assert.equal(p2.drop.size, 0);
  const m2 = mergeThemeList([], themes, () => true);
  assert.deepEqual(m2.wallpaperDropped, []);
  assert.equal(m2.list.find((x) => x.themeName === 'C')!.backgroundImgPath, 'C:\\Users\\me\\wall.jpg');
});

test('#206 导出文件名带日期（与既有的 yuedu-userdata-*.json 同一套风格）', () => {
  assert.equal(themeBundleFileName(new Date('2026-10-03T12:00:00Z')), 'yuedu-themes-2026-10-03.json');
});
