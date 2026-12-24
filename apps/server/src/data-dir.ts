/**
 * `YUEDU_DATA_DIR` 的**唯一解析器**（R21 Task 6）。
 *
 * ## 为什么需要
 * 改前同一个变量有 3 种缺省写法，cwd ≠ 仓库根时指向**不同目录**（实测 `pnpm --filter
 * @yuedu/server start` 的 cwd 是 `apps/server`，core 侧 `jslib-mirror` 会落到
 * `apps/server/data/`，而服务端主进程用的是 `<repo>/data`）：
 *  · `<repo 根>/data`   —— `apps/server/src/app.ts`
 *  · `<cwd>/data`       —— `apps/server/src/remote-browser.ts`、`batch-child.ts`
 *  · 相对 `'data'`      —— `packages/core/src/net/jslib-mirror.ts` 等
 *
 * ## 判据（不改已设值的处理）
 *  · `raw` 非空 ⇒ `path.resolve(raw)`：绝对路径原样、相对路径按 **cwd** 展开
 *    （与 `jslib-mirror.ts` 的 `path.resolve` 同口径）；
 *  · `raw` 未设**或空串** ⇒ `<repo 根>/data`。
 *
 * ⚠️ **唯一允许的语义变化**：改前三处对空串的处理不一致（`??` 认空串、`||` 不认）——
 * 统一成 `raw ? … : …` 之后，「空串 = 未设」。开工前已全仓扫过：没有把
 * `YUEDU_DATA_DIR` 设成空串来指路的脚本 / 工作流 / 桌面主进程用法（扫描命令与输出见
 * R21 的 REPORT）。
 */
import path from 'node:path';

export function resolveDataDir(
  repoRoot: string,
  raw: string | undefined = process.env.YUEDU_DATA_DIR,
): string {
  return raw ? path.resolve(raw) : path.join(repoRoot, 'data');
}
