#!/usr/bin/env node
/**
 * 从 `CHANGELOG.public.md` 生成 **GitHub Release 正文**（用户 2026-12-08 要求口径统一）。
 *
 * ## 为什么要有它
 * 之前 Release 正文只有一段「说明」，**没有本版要点**（12-07 那次就是），而更早的版本有：
 *
 * ```
 * 本版要点（2026-12-05）
 * - 正式版改由 GitHub Releases 分发（只发绿色 zip，免安装）
 * - 发布前后自动校验产物不含任何源（check:release exit 0）
 * …
 * 说明
 * - 版本号规则：1.0.<YYMMDD><两位序号>；本包 1.0.26120502
 * - 不含任何源：源须自行导入；首次启动自动创建空库
 * - Windows x64；解压运行 YueDu.exe（--server-only 为纯服务端形态）
 * ```
 *
 * 现在**单一来源**是 `CHANGELOG.public.md` 里对应版本的小节：
 * 每次发版前先在那里补 `## <版本>（<日期>）` 与要点列表，CI 直接抽出来当正文，
 * 不再有人手写两份（历史上两份必然漂移）。
 *
 * 用法：`node scripts/release-notes.mjs [版本]`（默认取 apps/desktop/package.json 的 version）
 * 输出：仓库根 `release-body.md`（CI 用 `body_path` 引用）
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'apps/desktop/package.json'), 'utf8'));
const version = String(process.argv[2] || pkg.version || '').trim();
if (!version) {
  console.error('[release-notes] 缺版本号');
  process.exit(1);
}

/**
 * 本地是 `CHANGELOG.public.md`；公开树里它被重命名为 `CHANGELOG.md`
 * （见 scripts/build-public-tree.mjs 的 KEEP），CI 在公开树上跑，所以两个都找。
 */
const changelog = ['CHANGELOG.public.md', 'CHANGELOG.md']
  .map((f) => join(ROOT, f))
  .find((p) => existsSync(p));
if (!changelog) {
  console.error('[release-notes] 找不到 CHANGELOG.public.md / CHANGELOG.md');
  process.exit(1);
}
const md = readFileSync(changelog, 'utf8');
const lines = md.split(/\r?\n/);

/** 找到 `## <版本>（<日期>）` 小节（允许全角/半角括号，日期可缺） */
let start = -1;
let date = '';
for (let i = 0; i < lines.length; i += 1) {
  const m = /^##\s+([0-9][^\s(（]*)\s*(?:[（(]\s*([^)）]+)\s*[)）])?/.exec(lines[i] ?? '');
  if (m && m[1] === version) {
    start = i;
    date = String(m[2] ?? '').trim();
    break;
  }
}
if (start < 0) {
  console.error(`[release-notes] ${changelog} 里没有 ${version} 小节，请先补上再发版`);
  process.exit(1);
}

/** 抽小节里的要点：`- ` 开头的行（含续行缩进的连续块） */
const bullets = [];
for (let i = start + 1; i < lines.length; i += 1) {
  const line = lines[i] ?? '';
  if (/^##\s/.test(line)) break;
  if (/^-\s+/.test(line)) {
    bullets.push(line.trim());
    // 续行（缩进 2 空格以上的普通文本）并进来，避免要点被截断
    while (i + 1 < lines.length && /^\s{2,}\S/.test(lines[i + 1] ?? '')) {
      i += 1;
      bullets.push((lines[i] ?? '').trim());
    }
  }
}
if (!bullets.length) {
  console.error(`[release-notes] ${version} 小节里没有要点（- 开头的行）`);
  process.exit(1);
}

const title = date ? `本版要点（${date}）` : '本版要点';
const body = `## ${title}

${bullets.join('\n')}

## 说明

- 版本号规则：\`1.0.<YYMMDD><两位序号>\`；本包 \`${version}\`
- **不含任何源**：源须自行导入，首次启动自动创建空库
- Windows x64 绿色包（免安装）：解压运行 \`YueDu.exe\`；\`YueDu.exe --server-only\` 为纯服务端形态
- 产物由 CI 构建：\`pnpm install\` → \`build-server.mjs\` → \`prepare-dist.mjs\` → \`electron-builder\`
`;

writeFileSync(join(ROOT, 'release-body.md'), body, 'utf8');
console.log(`[release-notes] ${version} · ${bullets.length} 条要点 → release-body.md`);
