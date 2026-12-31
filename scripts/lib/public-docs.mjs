/**
 * 公开快照里 **`docs/` 的篇数口径** —— 唯一实现（R121 / F-28）。
 *
 * ## 为什么要有这个文件
 * `developer-guide.md` 里有一句「公开快照的 `docs/` … 共 **N** 篇 `.md`」，由
 * `scripts/check-docs-numbers.mjs` 的 `docs-count` 锚点守住。但那条锚点在**内部工作树**里一直
 * **跳过**（理由：「内部树含 `docs/rounds`，篇数口径只在公开快照成立」）⇒ 本地永远拦不住，
 * 只有公开仓 CI 才红。
 *
 * 实测后果（2026-12-29，R120 日终）：公开仓 `ci` 的 ubuntu 一度因
 * 「文档=16 实测=17」失败 —— `docs/ref/env-inventory.md`（R88 起随快照发布）从来没被写进那句说明里。
 *
 * 现在两边**共用这一份白名单**：
 *  · `build-public-tree.mjs` 用它决定「哪些 `docs/*` 额外进公开树」；
 *  · `check-docs-numbers.mjs` 用它 + `git ls-files docs/guides docs/adr` 算「公开口径篇数」，
 *    在内部树里也能校验（不再 SKIP）。
 * ⇒ 以后新增/移除公开文档，改这里一处即可，手册的数字会被本地门禁立刻拦下。
 */
import { execFileSync } from 'node:child_process';

/**
 * `docs/` 下**按文件**额外进公开树的那几条（`docs/guides/**` 与 `docs/adr/**` 是全量进）。
 * 形如 `[本地路径, 公开树路径]`；`openapi.json` 不是 `.md`，不计入篇数。
 */
export const PUBLIC_DOCS_EXTRA = [
  ['docs/README.public.md', 'docs/README.md'],
  ['docs/ref/entry-chunk-2026-12-19.md', 'docs/ref/entry-chunk-2026-12-19.md'],
  ['docs/ref/env-inventory.md', 'docs/ref/env-inventory.md'],
  ['docs/ref/openapi.json', 'docs/ref/openapi.json'],
  ['docs/ref/visual-baseline-changelog.md', 'docs/ref/visual-baseline-changelog.md'],
];

/**
 * 公开快照里 `docs/**` 的 `.md` 篇数（与 `build-public-tree.mjs` 的搬运范围一致）。
 *
 * 用 `git ls-files` 而不是 `fs.walk`：公开树是**从 git 树**构建的，未跟踪的文件不会进去 ——
 * 两端口径必须同源，否则「本地 18 / 公开 17」这种偏差又会变成一次 CI 红。
 */
export function countPublicDocs(root) {
  const listMd = (dir) => {
    try {
      return execFileSync('git', ['ls-files', '--', dir], { cwd: root, encoding: 'utf8' })
        .split('\n')
        .filter((f) => f.endsWith('.md')).length;
    } catch {
      return 0;
    }
  };
  const extraMd = PUBLIC_DOCS_EXTRA.filter(([, to]) => to.endsWith('.md')).length;
  return listMd('docs/guides') + listMd('docs/adr') + extraMd;
}
