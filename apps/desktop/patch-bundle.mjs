/**
 * bundle 后置补丁：让 server-bundle.mjs 彻底自包含（零外部文件依赖）。
 *  1. jsdom 的 default-stylesheet.css fs.readFileSync → 内联 css 内容
 *  2. css-tree 的 createRequire("../data/patch.json") → 内联 JSON
 * 每个补丁必须命中，否则抛错（构建失败早暴露）。
 *
 * ★ 匹配 esbuild 重命名后的 `fs2` / `path10` / `require4` 这类名字时用 `\d*`（**不能**用 `\d?`）：
 *   编号是 esbuild 按「bundle 里有几个同名 import」排的，新增任何一个 `import fs from 'node:fs'`
 *   的模块都可能让它从个位涨到两位（实测：加一个 `apps/server/src/local-book-file.ts`
 *   ⇒ `fs.readFileSync` 变 `fs10.readFileSync` ⇒ `\d?` 失配 ⇒ 构建以「命中 2/3」失败）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const bundlePath = path.join(here, 'server-bundle.mjs');
let src = fs.readFileSync(bundlePath, 'utf-8');
let patched = 0;

// 1) default-stylesheet.css 内联
let cssPath = path.resolve(here, '../../node_modules/jsdom/lib/jsdom/browser/default-stylesheet.css');
if (!fs.existsSync(cssPath)) {
  // 兼容 .pnpm 布局
  const alt = path.resolve(here, '../../node_modules/.pnpm/jsdom@30.0.1/node_modules/jsdom/lib/jsdom/browser/default-stylesheet.css');
  if (fs.existsSync(alt)) { cssPath = alt; } else { throw new Error('找不到 jsdom default-stylesheet.css'); }
}
const css = fs.readFileSync(cssPath, 'utf-8');
const cssRe = /fs\d*\.readFileSync\(\s*path\d*\.resolve\(__dirname,\s*"\.\.\/\.\.\/\.\.\/browser\/default-stylesheet\.css"\),\s*\{\s*encoding:\s*"utf-8"\s*\}\s*\)/;
if (cssRe.test(src)) {
  src = src.replace(cssRe, JSON.stringify(css));
  patched++;
}

// 2) css-tree patch.json 内联（require2 为 createRequire(import.meta.url) 的实例）
const patchPath = path.resolve(here, 'data/patch.json');
if (!fs.existsSync(patchPath)) throw new Error('找不到 apps/data/patch.json（先跑 build-server.sh）');
const patchJson = JSON.stringify(JSON.parse(fs.readFileSync(patchPath, 'utf-8')));
const patchRe = /require\d*\("\.\.\/data\/patch\.json"\)/;
if (patchRe.test(src)) {
  src = src.replace(patchRe, patchJson);
  patched++;
}

// 3) css-tree version.js：createRequire 相对定位在 bundle 中错位 → 内联版本号
let cssTreePkg = path.resolve(here, '../../node_modules/css-tree/package.json');
if (!fs.existsSync(cssTreePkg)) {
  const alt = path.resolve(here, '../../node_modules/.pnpm/css-tree@3.2.1/node_modules/css-tree/package.json');
  if (fs.existsSync(alt)) cssTreePkg = alt;
}
const cssTreeVersion = JSON.parse(fs.readFileSync(cssTreePkg, 'utf-8')).version;
const verRe = /\(\{ version \} = require\d*\("\.\.\/package\.json"\)\);/;
if (verRe.test(src)) {
  src = src.replace(verRe, `({ version } = { version: ${JSON.stringify(cssTreeVersion)} });`);
  patched++;
}

if (patched < 3) throw new Error(`补丁未全部命中（命中 ${patched}/3）——esbuild 输出形态可能变化`);
fs.writeFileSync(bundlePath, src);
console.log(`bundle 补丁完成：${patched}/3 处，最终大小 ${(src.length / 1048576).toFixed(1)}MB`);
