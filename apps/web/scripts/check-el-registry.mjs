#!/usr/bin/env node
/**
 * ElementPlus 按需注册表防漂移检查（R30 步 3）。**纯 Node、零依赖**（只用 `node:fs` / `node:path`）。
 *
 * 为什么要有它：步 1/步 2 把「整包注册 + 全量 CSS」换成了「14 个组件深路径注册 + 15 条 style/css」。
 * 这带来一个**静默失败面**——
 *   · 模板里新写一个 `<el-dialog>` 但没注册：Vue 只打一条 warn，页面渲染成空标签，
 *     `vite build` / `vue-tsc` / 挂载测试**全都不会红**；
 *   · 注册了组件但漏了 `style/css`：组件有 DOM 没样式，同样没人报错；
 *   · 在 `theme.css` 里给一个没引样式的组件写 `--el-*` 覆盖：那几行是死代码。
 * 本脚本把这三类漂移在提交前就拦成 `exit 1`。
 *
 * 四项检查（任一不过 ⇒ exit 1）：
 *   ① `src/**\/*.vue` 里出现的 `el-*` 标签 ⊆ `main.ts` 的 `EL_COMPONENTS` 注册集合
 *      **∪ 该 .vue 自己本地导入的组件**（R99 起允许把「只被一个异步页用到」的组件改成
 *      `import { ElSelect } from 'element-plus/es/components/select/index.mjs'` 本地注册，
 *      这样它只进那个异步 chunk、不进首屏）；
 *   ② 注册集合 ⊆ `main.ts` 里引了 `style/css` 的组件集合（保证「有组件必有样式」）；
 *   ③ `src/**` 里的 `--el-*` 覆盖变量 ⊆ 由已引样式组件能定义的变量（用组件名做前缀归属）；
 *   ④ 阴的两类：`'el-'` / `"el-"` / `` `el-${…}` `` 字符串拼接、`<component :is>` 里的 `el-` 字面量。
 *
 * 已有白名单只有一条（button 4 个变量），原因见 `VAR_WHITELIST`；白名单条目一旦不再命中，
 * 脚本会**告警**（不红）—— 避免它变成永久残留。
 *
 * 用法：`node apps/web/scripts/check-el-registry.mjs`（在哪个目录跑都行，路径按本文件解析）
 * 退出码：0 通过 / 1 有漂移（或 main.ts 结构不可解析 —— 宁可红也不静默放过）
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = resolve(SCRIPT_DIR, '..');
const SRC_DIR = join(WEB_ROOT, 'src');
const MAIN_TS = join(SRC_DIR, 'main.ts');

/** 白名单：今天允许「覆盖变量存在、但对应组件没引样式」。键 = 变量名，值 = 为什么允许。 */
const VAR_WHITELIST = new Map([
  [
    '--el-button-bg-color',
    'button 4 个变量是历史死代码：全仓 0 处 <el-button>，且步 1 只引在用的组件样式 ⇒ 这 4 行今天不生效',
  ],
  ['--el-button-border-color', '同上（button 死代码）'],
  ['--el-button-hover-bg-color', '同上（button 死代码）'],
  ['--el-button-hover-border-color', '同上（button 死代码）'],
]);

const problems = [];
const warnings = [];

/** 递归列文件（Node 22 的 readdirSync recursive 在 Windows 也返回相对路径，统一按 `/` 处理） */
function listFiles(dir, ext) {
  const out = [];
  for (const rel of readdirSync(dir, { recursive: true })) {
    const name = String(rel).split(sep).join('/');
    if (!name.endsWith(ext)) continue;
    const abs = join(dir, name);
    if (statSync(abs).isFile()) out.push(abs);
  }
  return out.sort();
}

/** 去掉 HTML 注释：`<!-- … -->` 里写的示例标签/类名不算用法（MainLayout.vue:445 就有一段注释） */
function stripHtmlComments(text) {
  return text.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
}

/** 去掉 JS 注释：`.ts` 里讲历史时会出现 `'el-'` 这种字符串（只用于 ④ 的扫描，避免误报） */
function stripJsComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/[^\n]*/g, (m, p1) => p1 + ' '.repeat(m.length - p1.length));
}

/** `ElDropdownMenu` → `dropdown-menu`（与 `element-plus/es/components/<kebab>` 目录名一致） */
function kebabOf(identifier) {
  return identifier
    .replace(/^El/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase();
}

/** 从 main.ts 解析「注册的组件」与「引了 style/css 的组件目录」 */
function parseMainTs(source) {
  const arrayBlock = source.match(/const\s+EL_COMPONENTS\s*=\s*\[([\s\S]*?)\]/);
  if (!arrayBlock) {
    problems.push('main.ts 里找不到 `const EL_COMPONENTS = [ … ]` 注册表 —— 结构变了就请同步改本脚本');
    return { registered: [], styleDirs: [] };
  }
  const registered = [...arrayBlock[1].matchAll(/\bEl[A-Z][A-Za-z0-9]*/g)]
    .map((m) => m[0])
    .filter((id) => id !== 'ElementPlus');
  const styleDirs = [...source.matchAll(/import\s+'element-plus\/es\/components\/([a-z0-9-]+)\/style\/css';/g)].map(
    (m) => m[1],
  );
  if (!registered.length) problems.push('EL_COMPONENTS 解析出 0 个组件（注册表被清空？）');
  return { registered, styleDirs };
}

/** ① + ④：扫 .vue / .ts 源码 */
function scanSources(files) {
  const tags = new Map(); // tag -> [{file,line}]
  const concat = [];
  const dynamicIs = [];
  /** R99：每个 .vue **本地导入**的组件（kebab）⇒ 该文件里的标签可豁免全局注册表 */
  const localByFile = new Map(); // rel -> Set<kebab>
  for (const file of files) {
    const isVue = file.endsWith('.vue');
    const raw = readFileSync(file, 'utf8');
    const text = isVue ? stripHtmlComments(raw) : stripJsComments(raw);
    const rel = relative(WEB_ROOT, file).split(sep).join('/');
    const lineOf = (index) => text.slice(0, index).split('\n').length;

    if (isVue) {
      for (const m of text.matchAll(/<\s*\/?\s*(el-[a-z0-9]+(?:-[a-z0-9]+)*)\b/g)) {
        const tag = m[1];
        if (!tags.has(tag)) tags.set(tag, []);
        tags.get(tag).push(`${rel}:${lineOf(m.index)}`);
      }
      // 本地注册：`import { ElSelect, ElOption } from 'element-plus/es/components/select/index.mjs'`
      const local = new Set();
      for (const m of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]element-plus\/es\/components\//g)) {
        for (const id of (m[1] ?? '').matchAll(/\bEl[A-Z][A-Za-z0-9]*/g)) local.add(kebabOf(id[0]));
      }
      localByFile.set(rel, local);
    }
    // ④-a 字符串拼接：'el-' / "el-" / `el-${…}`
    for (const m of text.matchAll(/(['"`])el-[a-z0-9-]*\1|`el-\$\{/g)) {
      concat.push(`${rel}:${lineOf(m.index)} ${JSON.stringify(m[0])}`);
    }
    // ④-b 动态组件字面量：<component :is="'el-…'"> / :is="el-…"
    for (const m of text.matchAll(/<component\b[^>]*\bis\s*=\s*["'][^"']*\bel-[^"']*["']/g)) {
      dynamicIs.push(`${rel}:${lineOf(m.index)}`);
    }
    for (const m of text.matchAll(/\bis\s*=\s*["']\s*['"`]el-[^'"`]*['"`]/g)) {
      dynamicIs.push(`${rel}:${lineOf(m.index)}`);
    }
  }
  return { tags, concat, dynamicIs, localByFile };
}

/** ③：`--el-*` 覆盖变量的归属组件 —— 取变量名里**最长**的、命中已引样式目录的前缀 */
function ownerOfVariable(varName, styleDirs) {
  const body = varName.replace(/^--el-/, '');
  const parts = body.split('-');
  for (let n = parts.length - 1; n >= 1; n--) {
    const candidate = parts.slice(0, n).join('-');
    if (styleDirs.has(candidate)) return candidate;
  }
  return null;
}

function main() {
  const mainSource = readFileSync(MAIN_TS, 'utf8');
  const { registered, styleDirs } = parseMainTs(mainSource);
  // ① 里要用 vueFiles，先列出来
  const vueFiles = listFiles(SRC_DIR, '.vue');
  /**
   * R99：**本地导入的组件样式**也要算进「已引样式」集合 —— 否则 theme.css 里对
   * `--el-select-*` 这类变量的覆盖会被 ③ 误判成死代码（组件样式现在跟着异步页走）。
   */
  for (const file of vueFiles) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/import\s+'element-plus\/es\/components\/([a-z0-9-]+)\/style\/css';/g)) {
      if (m[1] && !styleDirs.includes(m[1])) styleDirs.push(m[1]);
    }
  }
  const styleSet = new Set(styleDirs);
  const registeredKebab = new Map(registered.map((id) => [kebabOf(id), id]));

  // ① 模板标签 ⊆ 注册集合 ∪ 该文件本地导入
  const allFiles = [...vueFiles, ...listFiles(SRC_DIR, '.ts')];
  const { tags, concat, dynamicIs, localByFile } = scanSources(allFiles);
  const missing = [...tags.entries()].filter(([tag]) => {
    const kebab = tag.replace(/^el-/, '');
    if (registeredKebab.has(kebab)) return false;
    // 只要**每个**出现该标签的文件都在本地导入过它，就当作已注册
    return !(tags.get(tag) ?? []).every((place) => localByFile.get(place.split(':')[0])?.has(kebab));
  });
  for (const [tag, places] of missing) {
    problems.push(`① 标签 <${tag}> 既没在 main.ts 注册、也没在使用它的 .vue 里本地导入：${places.slice(0, 3).join(', ')}`);
  }
  // ② 注册集合 ⊆ 样式入口集合
  for (const [kebab, id] of registeredKebab) {
    if (!styleSet.has(kebab)) {
      problems.push(`② ${id} 已注册但没引 'element-plus/es/components/${kebab}/style/css'`);
    }
  }
  // ③ 变量覆盖 ⊆ 有样式的组件
  const varFiles = listFiles(SRC_DIR, '.css').concat(
    allFiles.filter((f) => f.endsWith('.vue')),
  );
  const overrides = new Map();
  for (const file of varFiles) {
    const rel = relative(WEB_ROOT, file).split(sep).join('/');
    const raw = readFileSync(file, 'utf8');
    const text = file.endsWith('.vue') ? stripHtmlComments(raw) : raw;
    for (const m of text.matchAll(/(--el-[a-z0-9-]+)\s*:/g)) {
      if (!overrides.has(m[1])) overrides.set(m[1], []);
      overrides.get(m[1]).push(rel);
    }
  }
  for (const [varName, places] of overrides) {
    if (VAR_WHITELIST.has(varName)) continue;
    if (!ownerOfVariable(varName, styleSet)) {
      problems.push(`③ ${varName} 覆盖了 ${places[0]} 的变量，但没有任何已引样式的组件能定义它`);
    }
  }
  for (const varName of VAR_WHITELIST.keys()) {
    if (!overrides.has(varName)) warnings.push(`白名单里的 ${varName} 已不再被覆盖，可以删掉这条白名单了`);
  }
  // ④ 阴的两类
  for (const hit of concat) problems.push(`④ 出现 'el-' 字符串拼接（绕过了标签扫描）：${hit}`);
  for (const hit of dynamicIs) problems.push(`④ <component :is> 里出现 el- 字面量（绕过了标签扫描）：${hit}`);

  const usage = [...tags.values()].reduce((n, places) => n + places.length, 0);
  process.stdout.write(
    `[el-registry] 模板 ${vueFiles.length} 个 .vue / el-* 标签 ${tags.size} 种 ${usage} 处 / ` +
      `注册 ${registeredKebab.size} 个 / style/css ${styleSet.size} 条 / --el-* 覆盖 ${overrides.size} 个\n`,
  );
  for (const w of warnings) process.stderr.write(`[el-registry] 提示：${w}\n`);
  if (problems.length) {
    for (const p of problems) process.stderr.write(`[el-registry] ✗ ${p}\n`);
    process.stderr.write(
      `[el-registry] 共 ${problems.length} 处漂移。修法：main.ts 补注册 + 补 style/css（两处都要），` +
        `或把死代码/白名单写进本脚本的 VAR_WHITELIST 并注明原因\n`,
    );
    process.exit(1);
  }
  process.stdout.write('[el-registry] 通过：模板标签、注册表、样式入口、变量覆盖、动态拼名全部一致\n');
}

main();
