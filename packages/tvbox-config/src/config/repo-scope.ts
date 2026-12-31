/**
 * 仓库形态判据（单线路 / 多仓）—— 与配置层一起迁入 `@yuedu/tvbox-config`。
 *
 * ## 为什么单独成文件（R22）
 * `config/repo.ts` 的其余部分（`listRepoEntries` / 本地包寻址 / `node:fs`）**留在**
 * `@yuedu/engine-tvbox`：它是宿主侧的 IO 能力，不是「配置是什么形态」的判据。
 * 而 `detectRepoScope` 是**纯函数**，facade 的 `expandTvBox` 要用它决定
 * 「多仓要联网展开、这里只给提示」——facade 又不得依赖 `engine-tvbox`（ARCH-04）
 * ⇒ 判据必须待在配置层。`repo.ts` 原样 re-export 本条，引擎与宿主的公开 API 不变。
 */

export type RepoScope = 'single' | 'multi';

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

/**
 * 判定一份配置是「单线路」还是「多仓」。
 *
 * `undefined` = 既没有 `sites` 也没有 `urls`（不是配置，或外壳没解开）。
 * 两者都有的（少见）按**多仓**算——多仓必须先展开，否则会漏掉子配置。
 */
export function detectRepoScope(raw: unknown): RepoScope | undefined {
  const o = asRecord(raw);
  if (!o) return undefined;
  if (Array.isArray(o['urls'])) return 'multi';
  if (Array.isArray(o['sites'])) return 'single';
  return undefined;
}
