#!/usr/bin/env node
/**
 * 版本号一致性（R34 / B0）
 *
 * 口径（`developer-guide.md` §4.3）：版本号规则 `1.0.<YYMMDD><两位序号>`，
 * **三处一致**：`apps/desktop/package.json`（打包与 zip 名）、关于页（构建期 `__APP_VERSION__` 注入）、
 * `CHANGELOG.md` 最新条目。Web 包版本也跟桌面同号（同一发布单元）。
 *
 * 这里把「人肉对三处」变成一条命令：任何一处漂移 exit 1 并逐条列出。
 * 只读仓库、零依赖；不联网、不改文件。
 *
 * 用法：node scripts/check-version-sync.mjs [--json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const pkgVersion = (rel) => JSON.parse(read(rel)).version;

const rows = [];
const add = (source, value, ok, note) => rows.push({ source, value, ok, note });

const web = pkgVersion('apps/web/package.json');
const desktop = pkgVersion('apps/desktop/package.json');
add('apps/web/package.json', web, /^1\.0\.\d{8}$/.test(web), '规则 1.0.<YYMMDD><NN>');
add('apps/desktop/package.json', desktop, web === desktop, '与 Web 包同号');

// 公开树把 `CHANGELOG.public.md` 映射为 `CHANGELOG.md`；内部树只有前者 ⇒ 两套树都要能跑
const changelogPath = fs.existsSync(path.join(ROOT, 'CHANGELOG.md')) ? 'CHANGELOG.md' : 'CHANGELOG.public.md';
const changelog = read(changelogPath).match(/^##\s+(\d+\.\d+\.\d+)/m);
add(`${changelogPath} 最新条目`, changelog?.[1] ?? '（缺失）', changelog?.[1] === desktop, '最新 `##` 标题 = 桌面版本');

const userGuide = read('docs/guides/user-guide.md').match(/适用版本\*\*：`([^`]+)`/);
add('docs/guides/user-guide.md 适用版本', userGuide?.[1] ?? '（缺失）', userGuide?.[1] === web, '手册声明 = Web 包版本');

// 关于页不写常量：必须是构建期注入（`__APP_VERSION__`），源码里出现版本字面量就算漂移
const settings = read('apps/web/src/views/SettingsView.vue');
add('SettingsView.vue 版本来源', settings.includes('APP_VERSION') ? '__APP_VERSION__' : '（缺失）', settings.includes('APP_VERSION') && !new RegExp(`['"\`]${web}['"\`]`).test(settings), '关于页只用构建期注入，不写死');

// 构建期注入链：vite.config.ts 读 desktop/package.json
const vite = read('apps/web/vite.config.ts');
add('apps/web/vite.config.ts 注入链', /__APP_VERSION__/.test(vite) && /desktop\/package\.json/.test(vite) ? 'desktop/package.json → __APP_VERSION__' : '（不匹配）', /__APP_VERSION__/.test(vite) && /desktop\/package\.json/.test(vite), '单一来源');

// zip 名由 electron-builder 用 desktop 版本生成；这里只确认没有第二份手写版本常量
const bad = rows.filter((r) => !r.ok);
if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify({ ok: bad.length === 0, version: desktop, rows }, null, 2)}\n`);
} else {
  console.log('source'.padEnd(42) + 'value'.padEnd(46) + 'mark');
  console.log('-'.repeat(100));
  for (const r of rows) console.log(r.source.padEnd(42) + String(r.value).padEnd(46) + (r.ok ? 'ok' : `✗ ${r.note}`));
  console.log(`\n版本 ${desktop}：一致 ${rows.length - bad.length}/${rows.length}`);
}
process.exit(bad.length ? 1 : 0);
