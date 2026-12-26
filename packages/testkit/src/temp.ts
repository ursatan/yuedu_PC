/**
 * 临时目录工具（从 `apps/server/src/__tests__/helpers/ctx.ts` 迁移而来）。
 *
 * R40 的 `login-window` 那 1 例红暴露了 Windows 的一个脆弱点：`rmSync` 在句柄未释放时会抛
 * `EBUSY/EPERM`，而旧实现让它直接冒到用例上、看起来像断言失败。这里加**重试 3 次**（每次 50ms），
 * 仍失败才抛，并在错误里点名目录 —— 让「删不掉」与「断言错」不再混为一谈。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** 删目录：Windows 句柄未释放时重试 3 次（50ms 间隔），仍失败则抛出带路径的错误 */
export function removeDirWithRetry(dir: string, attempts = 3): void {
  for (let i = 0; i < attempts; i += 1) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch (err) {
      if (i === attempts - 1) {
        const e = err as NodeJS.ErrnoException;
        throw new Error(`testkit: 临时目录删除失败（${e.code ?? 'unknown'}）：${dir}`);
      }
      const until = Date.now() + 50;
      while (Date.now() < until) {
        /* 忙等 50ms：同步 API 里没有更轻的等待手段，且只在失败路径上付出 */
      }
    }
  }
}

/**
 * 在临时目录里跑一段同步测试，跑完（含抛错）删目录。
 *
 * @param prefix `mkdtemp` 前缀（保留调用方的形态，失败时好定位）
 */
export function withTempDir<T>(prefix: string, fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    removeDirWithRetry(dir);
  }
}

/**
 * 把一段假子进程源码写进临时目录，返回入口路径（`apps/server` 的 batch-runner 用例在用）。
 */
export function makeTempScript(dir: string, name: string, source: string): string {
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, name);
  writeFileSync(entry, source, 'utf8');
  return entry;
}
