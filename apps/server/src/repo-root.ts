/**
 * 仓库根定位（从 `index.ts` 抽出来，供 `batch-child.ts` 共用）
 *
 * 为什么不能写死 `path.resolve(__dirname, '../../..')`：
 *  - 源码运行时 `__dirname = <repo>/apps/server/src` → 上跳 3 层正好是 repo；
 *  - 桌面 bundle 运行时 `YUEDU_SERVER_DIR=apps/desktop` 是**相对路径**，`path.resolve` 会按 cwd
 *    展开成 `<repo>/apps/desktop`，再上跳 3 层就落到了**盘根**（曾把文件写到 `F://data//`）。
 * 按标志文件向上找是确定性做法。
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export function findRepoRoot(start: string, exists: (p: string) => boolean = existsSync): string {
  let d = resolve(start);
  for (let i = 0; i < 8; i += 1) {
    if (exists(join(d, 'pnpm-workspace.yaml'))) return d;
    const up = dirname(d);
    if (up === d) break;
    d = up;
  }
  return process.cwd();
}
