#!/usr/bin/env node
/**
 * 生成「公开快照」的 git tree（不提交、不改工作区、不动本地 main）。
 *
 * 做法：在临时索引里以某个 ref 为底，剔掉只对开发者有用的文档与流水，
 * 再把对外版 `docs/README.public.md` 顶成公开树的 `docs/README.md`。
 * 输出一行 tree hash，交给调用方 `git commit-tree` 使用。
 *
 * 用法：
 *   node scripts/build-public-tree.mjs [ref]     # 默认 HEAD
 *   git branch -f public $(git commit-tree "$(node scripts/build-public-tree.mjs)" -m "...")
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** 不进公开树的路径（相对仓库根） */
const EXCLUDE = [
  'docs', // 内部文档整体剔除，随后只补回 docs/README.md
  '.agent-memory.md',
  'PROJECT_STATUS.md',
  'memory',
  'skills',
  'tmp',
];

/** 对外版文档：本地路径 → 公开树路径 */
const PUBLIC_DOCS = [['docs/README.public.md', 'docs/README.md']];

const ref = process.argv[2] || 'HEAD';
const tmpDir = mkdtempSync(join(tmpdir(), 'yuedu-public-'));
const env = { ...process.env, GIT_INDEX_FILE: join(tmpDir, 'index') };
const git = (...args) =>
  execFileSync('git', args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

try {
  git('read-tree', ref);
  git('rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', ...EXCLUDE);
  for (const [from, to] of PUBLIC_DOCS) {
    const blob = git('rev-parse', `${ref}:${from}`);
    git('update-index', '--add', '--cacheinfo', `100644,${blob},${to}`);
  }
  process.stdout.write(`${git('write-tree')}\n`);
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}
