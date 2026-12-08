#!/usr/bin/env node
/**
 * 生成「公开快照」的 git tree（不提交、不改工作区、不动本地 main）。
 *
 * 做法：在临时索引里以某个 ref 为底，剔掉只对开发者有用的文档、流水与探针脚本，
 * 再把白名单文件顶回去；根 package.json 里因此悬空的命令会一并删掉。
 * 输出一行 tree hash，交给调用方 `git commit-tree` 使用。
 *
 * 用法：
 *   node scripts/build-public-tree.mjs [ref]     # 默认 HEAD
 *   TREE=$(node scripts/build-public-tree.mjs main)
 *   git branch -f public $(git commit-tree "$TREE" -m "chore: 公开快照")
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** 整体剔除的路径（相对仓库根） */
const EXCLUDE = [
  'docs', // 内部文档整体剔除，随后只补回 docs/README.md
  '.agent-memory.md',
  'PROJECT_STATUS.md',
  'memory',
  'skills',
  'tmp',
  'tools', // 抓源工具
  'scripts', // 只补回下面 KEEP 里列出的几个
  // 用户 2026-12-08：`.public.md` 是**本地源文件**，对外只用 KEEP 里的重命名版本
  'CHANGELOG.public.md',
  'release-body.md', // 发版时生成，不入库、不出仓
];

/** 本地路径 → 公开树路径（docs 对外版 + 构建/出包/文档校验脚本） */
const KEEP = [
  ['docs/README.public.md', 'docs/README.md'],
  // 用户 2026-12-08：与 docs/README.public.md 同一套路 —— 对外一律叫 CHANGELOG.md
  ['CHANGELOG.public.md', 'CHANGELOG.md'],
  ['scripts/docs-size.mjs', 'scripts/docs-size.mjs'],
  ['scripts/check-release-clean.mjs', 'scripts/check-release-clean.mjs'],
  // 用户 2026-12-08：Release 正文生成器（CI 要跑它，必须在公开树里）
  ['scripts/release-notes.mjs', 'scripts/release-notes.mjs'],
];

const ref = process.argv[2] || 'HEAD';
const tmpDir = mkdtempSync(join(tmpdir(), 'yuedu-public-'));
const env = { ...process.env, GIT_INDEX_FILE: join(tmpDir, 'index') };
const git = (...args) =>
  execFileSync('git', args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/**
 * 删掉根 package.json 里引用了已剔除脚本的命令；若某命令删完剩余片段为空则整条移除。
 * 只识别两种写法：`scripts/<file>` 路径、以及 `pnpm <根脚本名>`。
 */
function pruneRootScripts(pkg, present) {
  const scripts = { ...pkg.scripts };
  const bad = new Set();
  const missesFile = (seg) =>
    [...seg.matchAll(/scripts\/([\w./-]+)/g)].some((m) => !present.has(`scripts/${m[1]}`));
  for (const [key, cmd] of Object.entries(scripts)) {
    if (cmd.split(' && ').some(missesFile)) bad.add(key);
  }
  for (let changed = true; changed; ) {
    changed = false;
    for (const [key, cmd] of Object.entries(scripts)) {
      if (bad.has(key)) continue;
      const kept = cmd.split(' && ').filter((seg) => {
        const direct = /^pnpm(?:\s+run)?\s+([\w:.-]+)$/.exec(seg.trim());
        return !(direct && direct[1] !== key && bad.has(direct[1]));
      });
      if (kept.length === 0) {
        bad.add(key);
        changed = true;
      } else if (kept.join(' && ') !== cmd) {
        scripts[key] = kept.join(' && ');
        changed = true;
      }
    }
  }
  for (const key of bad) delete scripts[key];
  return { removed: [...bad], scripts };
}

try {
  git('read-tree', ref);
  git('rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', ...EXCLUDE);
  for (const [from, to] of KEEP) {
    const blob = git('rev-parse', `${ref}:${from}`);
    git('update-index', '--add', '--cacheinfo', `100644,${blob},${to}`);
  }

  let tree = git('write-tree');
  const present = new Set(git('ls-tree', '-r', '--name-only', tree).split('\n').filter(Boolean));
  const pkg = JSON.parse(git('show', `${ref}:package.json`));
  const { removed, scripts } = pruneRootScripts(pkg, present);
  if (removed.length) {
    pkg.scripts = scripts;
    const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], {
      input: `${JSON.stringify(pkg, null, 2)}\n`,
      encoding: 'utf8',
    }).trim();
    git('update-index', '--add', '--cacheinfo', `100644,${blob},package.json`);
    process.stderr.write(`pruned root scripts: ${removed.sort().join(', ')}\n`);
    tree = git('write-tree');
  }
  process.stdout.write(`${tree}\n`);
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}
